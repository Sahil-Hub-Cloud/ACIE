import { Command } from 'commander';
import * as path from 'path';
import chalk from 'chalk';
import Database from 'better-sqlite3';
import { getChangedFilesFromPR, getFilePatch } from '../utils/git';
import { analyzeChangedFiles } from '../core/diff-analyzer';
import { calculateBlastRadius, type BlastRadiusInput, type GraphEdge } from '@acie/engine/graph';
import { getDb, closeDb, AnalysisQueries, EdgeQueries } from '../utils/db';
import { logger, formatRisk, formatScore } from '../utils/logger';

/**
 * Read importer edges from the local SQLite graph starting from changed files,
 * traversing transitively up to maxDepth hops so multi-hop BFS sees full chains.
 */
function getEdgesFromDb(db: Database.Database, changedFiles: string[], maxDepth = 5): GraphEdge[] {
  const edges: GraphEdge[] = [];
  const seenEdges = new Set<string>();
  const visited = new Set<string>(changedFiles);
  let frontier = [...changedFiles];

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const nextFrontier: string[] = [];
    for (const targetFile of frontier) {
      const importers = EdgeQueries.getImportersOf(db, targetFile);
      for (const imp of importers) {
        const edgeKey = `${imp.source_file}->${targetFile}:${imp.source_symbol ?? ''}:${imp.target_symbol ?? ''}:${imp.edge_type ?? ''}`;
        if (!seenEdges.has(edgeKey)) {
          seenEdges.add(edgeKey);
          edges.push({
            sourceFile: imp.source_file,
            targetFile,
            sourceSymbol: imp.source_symbol ?? null,
            targetSymbol: imp.target_symbol ?? null,
            edgeType: (imp.edge_type as GraphEdge['edgeType']) || 'imports',
          });
        }
        if (!visited.has(imp.source_file)) {
          visited.add(imp.source_file);
          nextFrontier.push(imp.source_file);
        }
      }
    }
    frontier = nextFrontier;
  }
  return edges;
}

export const analyzeCommand = new Command('analyze')
  .description('Analyze git changes or a PR blast radius')
  .option('-b, --base <branch>', 'Base branch/SHA to compare against', 'main')
  .option('-h, --head <branch>', 'Head branch/SHA to compare', 'HEAD')
  .option('-d, --db-path <path>', 'Database file path', './data/acie.db')
  .option('--pr <number>', 'Associated PR number', '0')
  .option('--pr-url <url>', 'Associated PR URL', '')
  .option('--repo-id <id>', 'Repository ID in database', '1')
  .option('--fail-on <threshold>', 'Fail CI (exit 1) when risk score >= threshold (gate mode)')
  .action(async (options) => {
    logger.header('ACIE Analyze');

    const cwd = process.cwd();
    const dbPath = path.resolve(options.dbPath);

    logger.info(`Analyzing changes: ${options.base} ... ${options.head}`);
    logger.info(`Database: ${dbPath}`);
    logger.dim('');

    try {
      const db = getDb(dbPath);

      // Hard fail on an empty graph: blast radius over zero nodes always
      // yields "LOW RISK", which would be a fabricated verdict.
      const nodeCount = (
        db.prepare('SELECT COUNT(*) AS count FROM nodes').get() as { count: number }
      ).count;
      if (nodeCount === 0) {
        console.error(chalk.red('\n❌ ACIE Error: Dependency graph is empty.'));
        console.error(chalk.yellow('   → You must run `acie index` first to build the dependency graph.'));
        console.error(chalk.yellow('   → If you already ran it, ensure you are in the correct repository root.\n'));
        closeDb();
        process.exit(1);
      }

      // Get files changed
      const files = await getChangedFilesFromPR(cwd, options.base, options.head);
      if (files.length === 0) {
        logger.success('No source files changed.');
        return;
      }

      logger.info(`Found ${files.length} changed source files. Fetching patches...`);

      // Populate patches for each file
      for (const file of files) {
        file.patch = await getFilePatch(cwd, file.filename, options.base, options.head);
      }

      // Analyze symbols changed
      logger.info('Analyzing diff for changed exports...');
      const changedSymbols = analyzeChangedFiles(files);

      logger.info(`Extracted ${changedSymbols.length} changed exports.`);

      // Compute blast radius using the shared engine (single source of truth)
      logger.info('Calculating blast propagation...');
      const edges = getEdgesFromDb(db, files.map(f => f.filename));
      const input: BlastRadiusInput = {
        changedFiles: files.map(f => f.filename),
        changedSymbols,
        edges,
      };
      const result = calculateBlastRadius(input);

      // Print CLI output
      logger.dim('');
      logger.bold('=== BLAST RADIUS REPORT ===');
      console.log(`Risk Level:           ${formatRisk(result.riskLevel)}`);
      console.log(`Risk Score:           ${formatScore(result.riskScore)}/100`);
      console.log(`Changed Files:        ${files.length}`);
      console.log(`Impacted Files:       ${result.totalImpactedFiles}`);
      console.log(`Impacted Services:    ${result.impactedServices.length}`);
      console.log(`Entry Points Affected: ${result.entryPointsAffected ? 'Yes' : 'No'}`);

      if (result.impactedServices.length > 0) {
        logger.dim('');
        logger.bold('Impacted Services:');
        for (const s of result.impactedServices) {
          console.log(`  - ${s.name} (${s.entryPoints.length} entry points affected)`);
        }
      }

      if (result.dependencyChain.length > 0) {
        logger.dim('');
        logger.bold('Dependency Chain (top 5):');
        for (const node of result.dependencyChain.slice(0, 5)) {
          const via =
            node.proofPath && node.proofPath.length > 0
              ? ` (${node.proofPath.map((p) => p.symbol).filter(Boolean).join(' -> ')})`
              : '';
          console.log(`  ${'  '.repeat(node.depth)}└─ ${node.file}${via}`);
        }
      }

      if (result.testSelection && result.testSelection.length > 0) {
        logger.dim('');
        logger.bold('Suggested Tests:');
        for (const t of result.testSelection.slice(0, 5)) {
          console.log(`  - [${t.confidence}] ${t.testFile} (${t.reason})`);
        }
      }

      if (result.reviewerSuggestions && result.reviewerSuggestions.length > 0) {
        logger.dim('');
        logger.bold('Suggested Reviewers:');
        for (const r of result.reviewerSuggestions) {
          console.log(`  - ${r.file}: ${r.reviewers.join(', ')} (${r.source})`);
        }
      }

      logger.dim('');
      logger.bold('Recommendations:');
      for (const rec of result.recommendations) {
        console.log(`- ${rec}`);
      }

      // Save to database
      logger.dim('');
      logger.info('Saving analysis to database...');
      AnalysisQueries.insert(db, {
        repoId: parseInt(options.repoId, 10),
        prNumber: parseInt(options.pr, 10),
        prUrl: options.prUrl || '#',
        prTitle: `Analysis of ${options.head}`,
        prAuthor: 'CLI',
        riskScore: result.riskScore,
        riskLevel: result.riskLevel,
        changedFiles: files,
        changedSymbols: changedSymbols,
        impactedServices: result.impactedServices.map(s => s.name),
        blastRadius: result,
        recommendations: result.recommendations,
      });

      // Gate mode: fail CI when risk score meets or exceeds the threshold.
      // This is the enforcement layer that turns ACIE from a visibility tool
      // into a merge gate.
      if (options.failOn !== undefined) {
        const failOn = Number(options.failOn);
        if (!Number.isFinite(failOn) || failOn < 0 || failOn > 100) {
          logger.error(`Invalid --fail-on threshold "${options.failOn}": expected a number between 0 and 100.`);
          closeDb();
          process.exit(1);
        }
        if (result.riskScore >= failOn) {
          logger.dim('');
          logger.error(
            `❌ Gate failed: risk score ${result.riskScore}/100 meets or exceeds threshold ${failOn}/100.`
          );
          logger.error(
            `   → Review impacted services and entry points before merging.`
          );
          closeDb();
          process.exit(1);
        }
      }

      logger.success('Analysis completed successfully!');

    } catch (err) {
      logger.error(`Analysis failed: ${(err as Error).message}`);
      process.exit(1);
    } finally {
      closeDb();
    }
  });
