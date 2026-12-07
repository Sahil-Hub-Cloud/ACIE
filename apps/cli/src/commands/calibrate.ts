import { Command } from 'commander';
import * as path from 'path';
import chalk from 'chalk';
import { calculateBlastRadius } from '@acie/engine/graph';
import { computeCalibrationMetrics, type CalibrationSample, type OutcomeKind } from '@acie/engine/scoring';
import { createGit, getChangedFilesFromPR, getFilePatch } from '../utils/git';
import { analyzeChangedFiles } from '../core/diff-analyzer';
import { getDb, closeDb, EdgeQueries } from '../utils/db';
import { logger } from '../utils/logger';
import * as fs from 'fs';

interface OutcomeRecord {
  sha?: string;
  pr?: number;
  outcome: OutcomeKind;
}

export const calibrateCommand = new Command('calibrate')
  .description('Calibrate ACIE risk thresholds against real git commit history (precision & recall)')
  .option('-n, --limit <count>', 'Number of recent commits to evaluate', '30')
  .option('-t, --threshold <score>', 'Risk score threshold to evaluate (1-100)', '70')
  .option('-d, --db-path <path>', 'Database file path', './data/acie.db')
  .option('--fix-pattern <regex>', 'Commit subject regex used as heuristic failure proxy when --outcomes is omitted', '\\b(revert|hotfix|rollback|fixup)\\b')
  .option('--outcomes <file>', 'Optional JSON file of labeled outcomes [{ sha, outcome }]')
  .option('--json', 'Output machine-readable JSON summary', false)
  .action(async (options) => {
    const cwd = process.cwd();
    const dbPath = path.resolve(options.dbPath);
    const limit = Math.max(2, Math.min(500, parseInt(options.limit, 10) || 30));
    const threshold = Math.max(1, Math.min(100, parseInt(options.threshold, 10) || 70));

    let labeledBySha: Map<string, OutcomeKind> | null = null;
    if (options.outcomes) {
      const raw = JSON.parse(fs.readFileSync(path.resolve(options.outcomes), 'utf-8')) as OutcomeRecord[];
      labeledBySha = new Map();
      for (const item of raw) {
        if (item.sha && item.outcome) labeledBySha.set(item.sha, item.outcome);
      }
    }

    try {
      const db = getDb(dbPath);
      const nodeCount = (
        db.prepare('SELECT COUNT(*) AS count FROM nodes').get() as { count: number }
      ).count;
      if (nodeCount === 0) {
        console.error(chalk.red('\n❌ ACIE Error: Dependency graph is empty. Run `acie index` first.\n'));
        closeDb();
        process.exit(1);
      }

      const rawEdges = EdgeQueries.getAll(db) as Array<{
        source_file: string;
        target_file: string;
        source_symbol: string | null;
        target_symbol: string | null;
        edge_type: 'imports' | 're-exports' | 'calls' | 'extends' | 'implements';
      }>;
      const edges = rawEdges.map(e => ({
        sourceFile: e.source_file,
        targetFile: e.target_file,
        sourceSymbol: e.source_symbol,
        targetSymbol: e.target_symbol,
        edgeType: e.edge_type,
      }));

      const git = createGit(cwd);
      const log = await git.log({ maxCount: limit + 1 });
      const commits = [...log.all]; // newest -> oldest
      const fixRegex = new RegExp(options.fixPattern, 'i');

      const commitFiles = new Map<string, string[]>();
      const samples: CalibrationSample[] = [];

      // First pass: gather files touched by each commit
      for (let i = 0; i < commits.length - 1; i++) {
        const current = commits[i];
        const parent = commits[i + 1];
        try {
          const files = await getChangedFilesFromPR(cwd, parent.hash, current.hash);
          commitFiles.set(current.hash, files.map(f => f.filename));
        } catch {
          commitFiles.set(current.hash, []);
        }
      }

      // Second pass: score each commit and match outcome (explicit or subsequent fix/revert proxy)
      for (let i = 1; i < commits.length - 1; i++) {
        const commit = commits[i];
        const parent = commits[i + 1];
        const filenames = commitFiles.get(commit.hash) ?? [];
        if (filenames.length === 0) continue;

        let changedFiles;
        try {
          changedFiles = await getChangedFilesFromPR(cwd, parent.hash, commit.hash);
          for (const file of changedFiles) {
            file.patch = await getFilePatch(cwd, file.filename, parent.hash, commit.hash);
          }
        } catch {
          continue;
        }

        const changedSymbols = analyzeChangedFiles(changedFiles);
        const result = calculateBlastRadius({
          changedFiles: filenames,
          changedSymbols,
          edges,
        });

        let outcome: OutcomeKind = 'clean';
        if (labeledBySha) {
          const matched = labeledBySha.get(commit.hash) ?? labeledBySha.get(commit.hash.slice(0, 7));
          if (!matched) continue; // only evaluate explicitly labeled commits when --outcomes is supplied
          outcome = matched;
        } else {
          // Look ahead up to 5 newer commits for a revert/hotfix touching overlapping files
          const touched = new Set(filenames);
          for (let j = Math.max(0, i - 5); j < i; j++) {
            const newer = commits[j];
            if (!fixRegex.test(newer.message)) continue;
            const newerFiles = commitFiles.get(newer.hash) ?? [];
            if (newerFiles.some(f => touched.has(f))) {
              outcome = newer.message.toLowerCase().includes('revert') ? 'rollback' : 'hotfix';
              break;
            }
          }
        }

        samples.push({ riskScore: result.riskScore, outcome });
      }

      const metrics = computeCalibrationMetrics(samples, threshold);

      if (options.json) {
        console.log(JSON.stringify({ mode: labeledBySha ? 'labeled' : 'git-fix-proxy', metrics }, null, 2));
        return;
      }

      logger.header('ACIE Calibration Report');
      logger.info(`Mode: ${labeledBySha ? 'Labeled outcomes file' : 'Git revert/hotfix proxy (heuristic)'}`);
      logger.info(`Commits evaluated: ${metrics.sampleSize} (Incidents/Fixes: ${metrics.incidentCount}, Clean: ${metrics.cleanCount})`);
      logger.info(`Threshold tested: >= ${metrics.threshold}/100`);
      logger.dim('');
      console.log(`Precision: ${metrics.precision !== null ? `${(metrics.precision * 100).toFixed(1)}%` : 'N/A (no predicted positives)'}`);
      console.log(`Recall:    ${metrics.recall !== null ? `${(metrics.recall * 100).toFixed(1)}%` : 'N/A (no failure outcomes)'}`);
      console.log(`F1 Score:  ${metrics.f1 !== null ? `${(metrics.f1 * 100).toFixed(1)}%` : 'N/A'}`);
      logger.dim('');
      console.table([
        { Metric: 'True Positives (Flagged & Broke)', Count: metrics.truePositives },
        { Metric: 'False Positives (Flagged & Clean)', Count: metrics.falsePositives },
        { Metric: 'False Negatives (Missed & Broke)', Count: metrics.falseNegatives },
        { Metric: 'True Negatives (Passed & Clean)', Count: metrics.trueNegatives },
      ]);
    } catch (err) {
      logger.error(`Calibration failed: ${(err as Error).message}`);
      process.exit(1);
    } finally {
      closeDb();
    }
  });
