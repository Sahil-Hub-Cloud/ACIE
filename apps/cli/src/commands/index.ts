import { Command } from 'commander';
import * as path from 'path';
import { buildGraph } from '../core/graph-builder';
import { getDb, closeDb } from '../utils/db';
import { logger } from '../utils/logger';

export const indexCommand = new Command('index')
  .description('Build or rebuild the dependency graph for the current repository')
  .argument('[root]', 'Root directory to index', '.')
  .option('-d, --db-path <path>', 'Database file path', './data/acie.db')
  .option('--stats', 'Show graph statistics after indexing')
  .option('--api-url <url>', 'Backend API URL to post the indexed graph to')
  .option('--api-token <token>', 'Bearer token for the backend API')
  .option('--repo <owner/name>', 'Repository full name for backend ingestion (defaults to GITHUB_REPOSITORY)')
  .action(async (root: string, options) => {
    logger.header('ACIE Index');

    const rootPath = path.resolve(root);
    const dbPath = path.resolve(options.dbPath);

    logger.info(`Root: ${rootPath}`);
    logger.info(`Database: ${dbPath}`);
    logger.dim('');

    const start = Date.now();

    try {
      await buildGraph(rootPath, dbPath);

      const elapsed = ((Date.now() - start) / 1000).toFixed(1);
      logger.success(`Graph built in ${elapsed}s`);

      if (options.stats) {
        const db = getDb(dbPath);
        const nodeCount = (db.prepare('SELECT COUNT(*) as c FROM nodes').get() as { c: number }).c;
        const edgeCount = (db.prepare('SELECT COUNT(*) as c FROM edges').get() as { c: number }).c;
        const fileCount = (db.prepare('SELECT COUNT(DISTINCT file_path) as c FROM nodes').get() as { c: number }).c;
        const exportedCount = (db.prepare('SELECT COUNT(*) as c FROM nodes WHERE is_exported = 1').get() as { c: number }).c;

        logger.dim('');
        logger.header('Graph Statistics');
        console.table([
          { Metric: 'Source Files', Value: fileCount },
          { Metric: 'Total Symbols', Value: nodeCount },
          { Metric: 'Exported Symbols', Value: exportedCount },
          { Metric: 'Import Edges', Value: edgeCount },
        ]);
        closeDb();
      }

      // Post graph to backend API if configured
      if (options.apiUrl) {
        const repoFullName: string | undefined =
          options.repo ?? process.env.GITHUB_REPOSITORY ?? undefined;
        if (!repoFullName) {
          logger.error(
            'Cannot post graph: pass --repo <owner/name> or set GITHUB_REPOSITORY.'
          );
          process.exitCode = 1;
          return;
        }

        const db = getDb(dbPath);
        const nodes = db.prepare('SELECT * FROM nodes').all();
        const edges = db.prepare('SELECT * FROM edges').all();
        closeDb();

        const res = await fetch(`${options.apiUrl.replace(/\/$/, '')}/api/repos/graph`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(options.apiToken ? { Authorization: `Bearer ${options.apiToken}` } : {}),
          },
          body: JSON.stringify({
            repo: repoFullName,
            sha: process.env.GITHUB_SHA ?? 'local',
            nodes,
            edges,
          }),
        });

        if (!res.ok) {
          logger.error(`Failed to post graph to backend: ${res.status}`);
          process.exitCode = 1;
        } else {
          logger.success('Graph posted to backend');
        }
      }
    } catch (err) {
      logger.error(`Graph build failed: ${(err as Error).message}`);
      process.exit(1);
    } finally {
      closeDb();
    }
  });
