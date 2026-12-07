import type { Client } from '@libsql/client/web';

interface Migration {
  id: string;
  up: (db: Client) => Promise<void>;
}

const exec = (db: Client, sql: string, args: unknown[] = []) =>
  db.execute({ sql, args: args as any[] });

async function addColumnIfMissing(
  db: Client,
  table: string,
  column: string,
  definition: string
): Promise<void> {
  const info = await db.execute(`PRAGMA table_info(${table})`);
  const exists = info.rows.some(
    (row) => (row as unknown as { name?: string }).name === column
  );
  if (!exists) {
    await exec(db, `ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

const MIGRATIONS: Migration[] = [
  {
    id: '0001_init',
    async up(db) {
      await exec(
        db,
        `CREATE TABLE IF NOT EXISTS users (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           github_id INTEGER NOT NULL UNIQUE,
           username TEXT NOT NULL,
           email TEXT,
           avatar_url TEXT,
           role TEXT NOT NULL DEFAULT 'developer',
           created_at DATETIME DEFAULT CURRENT_TIMESTAMP
         )`
      );

      await exec(
        db,
        `CREATE TABLE IF NOT EXISTS repos (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           installation_id INTEGER,
           owner TEXT,
           name TEXT,
           full_name TEXT UNIQUE,
           url TEXT,
           default_branch TEXT,
           index_status TEXT NOT NULL DEFAULT 'pending',
           indexed_at DATETIME,
           created_at DATETIME DEFAULT CURRENT_TIMESTAMP
         )`
      );

      await exec(
        db,
        `CREATE TABLE IF NOT EXISTS installations (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           installation_id INTEGER NOT NULL UNIQUE,
           account_login TEXT,
           account_type TEXT,
           repository_count INTEGER DEFAULT 0,
           setup_action TEXT,
           created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
           updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
         )`
      );

      // Legacy deployments created `analyses` without head_sha via inline DDL;
      // CREATE TABLE IF NOT EXISTS is skipped there, so add the column after.
      await exec(
        db,
        `CREATE TABLE IF NOT EXISTS analyses (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           repo_id INTEGER,
           repo_full_name TEXT,
           pr_number INTEGER NOT NULL,
           pr_url TEXT NOT NULL,
           pr_title TEXT,
           pr_author TEXT,
           risk_score INTEGER NOT NULL,
           risk_level TEXT NOT NULL,
           changed_files TEXT,
           changed_symbols TEXT,
           impacted_services TEXT,
           blast_radius TEXT,
           recommendations TEXT,
           head_sha TEXT,
           created_at DATETIME DEFAULT CURRENT_TIMESTAMP
         )`
      );
      await addColumnIfMissing(db, 'analyses', 'head_sha', 'TEXT');
      await exec(
        db,
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_analyses_repo_pr_head
           ON analyses(repo_full_name, pr_number, head_sha)`
      );

      await exec(
        db,
        `CREATE TABLE IF NOT EXISTS webhook_deliveries (
           delivery_id TEXT PRIMARY KEY,
           event TEXT,
           status TEXT NOT NULL DEFAULT 'processing',
           attempts INTEGER NOT NULL DEFAULT 1,
           last_error TEXT,
           received_at DATETIME DEFAULT CURRENT_TIMESTAMP,
           completed_at DATETIME
         )`
      );
    },
  },
  {
    id: '0002_tenancy_and_repo_fields',
    async up(db) {
      // Which authenticated user claimed this installation (setup binding).
      await addColumnIfMissing(db, 'installations', 'setup_user_id', 'INTEGER');
      // Repo fields the dashboard renders. `language` is nullable: webhook rows
      // have no honest language until someone states one (UI shows "Unknown").
      await addColumnIfMissing(db, 'repos', 'language', 'TEXT');
      await addColumnIfMissing(db, 'repos', 'is_monorepo', `INTEGER NOT NULL DEFAULT 0`);
      await addColumnIfMissing(db, 'repos', 'monorepo_tool', 'TEXT');
      // Manually registered repos are scoped to the user who created them.
      await addColumnIfMissing(db, 'repos', 'created_by_user_id', 'INTEGER');
      // PR updated_at guards against out-of-order deliveries overwriting
      // results for a newer head.
      await addColumnIfMissing(db, 'analyses', 'pr_updated_at', 'TEXT');
    },
  },
  {
    id: '0003_user_github_token',
    async up(db) {
      // The GitHub OAuth access token issued at sign-in. Stored so the setup
      // callback can prove the *user* (not just the app) can reach an
      // installation via GET /user/installations — closing the tenancy hijack
      // where any logged-in user could claim another org's installation.
      await addColumnIfMissing(db, 'users', 'access_token', 'TEXT');
    },
  },
  {
    id: '0004_repo_graphs',
    async up(db) {
      // Stored dependency graphs indexed by CI. The webhook queries this
      // instead of GitHub code search, eliminating API limits, garbage edges
      // on monorepos, and the 60s timeout cliff.
      await exec(
        db,
        `CREATE TABLE IF NOT EXISTS repo_graphs (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           repo_id INTEGER NOT NULL,
           repo_full_name TEXT NOT NULL,
           sha TEXT NOT NULL,
           nodes TEXT NOT NULL,
           edges TEXT NOT NULL,
           indexed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
           UNIQUE(repo_full_name, sha)
         )`
      );
      await exec(
        db,
        `CREATE INDEX IF NOT EXISTS idx_repo_graphs_repo_sha
           ON repo_graphs(repo_full_name, sha)`
      );
    },
  },
  {
    id: '0005_gate_mode_and_calibration',
    async up(db) {
      // Per-repo gate policy and plan tier (monetization wedge: Free = advisory,
      // Pro/Enterprise = blocking Check Run above threshold / path rule).
      await addColumnIfMissing(db, 'repos', 'plan_tier', "TEXT NOT NULL DEFAULT 'free'");
      await addColumnIfMissing(db, 'repos', 'gate_enabled', 'INTEGER NOT NULL DEFAULT 0');
      await addColumnIfMissing(db, 'repos', 'gate_threshold', 'INTEGER NOT NULL DEFAULT 75');
      await addColumnIfMissing(db, 'repos', 'gate_path_rules', 'TEXT');

      // Real-world PR/merge outcomes for calibration (precision / recall).
      await exec(
        db,
        `CREATE TABLE IF NOT EXISTS outcomes (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           repo_id INTEGER,
           repo_full_name TEXT NOT NULL,
           analysis_id INTEGER,
           pr_number INTEGER,
           commit_sha TEXT,
           kind TEXT NOT NULL,
           source TEXT NOT NULL DEFAULT 'manual',
           risk_score INTEGER,
           notes TEXT,
           created_by_user_id INTEGER,
           created_at DATETIME DEFAULT CURRENT_TIMESTAMP
         )`
      );
      await exec(
        db,
        `CREATE INDEX IF NOT EXISTS idx_outcomes_repo ON outcomes(repo_full_name, pr_number)`
      );

      await exec(
        db,
        `CREATE TABLE IF NOT EXISTS calibration_runs (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           repo_full_name TEXT NOT NULL,
           sample_size INTEGER NOT NULL,
           threshold INTEGER NOT NULL,
           true_positives INTEGER NOT NULL,
           false_positives INTEGER NOT NULL,
           false_negatives INTEGER NOT NULL,
           true_negatives INTEGER NOT NULL,
           precision REAL,
           recall REAL,
           created_by_user_id INTEGER,
           created_at DATETIME DEFAULT CURRENT_TIMESTAMP
         )`
      );
    },
  },
  {
    id: '0006_billing_and_entitlements',
    async up(db) {
      await exec(
        db,
        `CREATE TABLE IF NOT EXISTS subscriptions (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           user_id INTEGER,
           installation_id INTEGER,
           account_login TEXT,
           provider TEXT NOT NULL,
           external_customer_id TEXT,
           external_subscription_id TEXT UNIQUE,
           plan_tier TEXT NOT NULL DEFAULT 'free',
           status TEXT NOT NULL DEFAULT 'active',
           repo_limit INTEGER NOT NULL DEFAULT 1,
           current_period_end TEXT,
           created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
           updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
         )`
      );
      await exec(
        db,
        `CREATE INDEX IF NOT EXISTS idx_subscriptions_installation
           ON subscriptions(installation_id, status)`
      );

      await exec(
        db,
        `CREATE TABLE IF NOT EXISTS usage_events (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           repo_full_name TEXT NOT NULL,
           event_type TEXT NOT NULL,
           created_at DATETIME DEFAULT CURRENT_TIMESTAMP
         )`
      );
      await exec(
        db,
        `CREATE INDEX IF NOT EXISTS idx_usage_events_repo
           ON usage_events(repo_full_name, created_at)`
      );
    },
  },
];

export async function applyMigrations(db: Client): Promise<void> {
  await exec(
    db,
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       id TEXT PRIMARY KEY,
       applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
     )`
  );

  const applied = await db.execute('SELECT id FROM schema_migrations');
  const done = new Set(
    applied.rows.map((row) => String((row as unknown as { id: string }).id))
  );

  for (const migration of MIGRATIONS) {
    if (done.has(migration.id)) continue;
    await migration.up(db);
    // OR IGNORE: a concurrent cold start may have recorded it first.
    await exec(db, 'INSERT OR IGNORE INTO schema_migrations (id) VALUES (?)', [migration.id]);
  }
}
