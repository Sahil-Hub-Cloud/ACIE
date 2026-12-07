#!/usr/bin/env node
/**
 * Demo seed script — populates a local database with realistic analysis data
 * so the dashboard looks alive during development.
 *
 * Usage:
 *   1. Sign in once via GitHub OAuth (so your user row exists in `users`)
 *   2. Run: pnpm dlx tsx scripts/seed-demo.ts
 *      (or pass SEED_GITHUB_USERNAME=your-login to target a specific user)
 */

import { createClient } from '@libsql/client';
import crypto from 'crypto';
import { detectService } from '../packages/engine/src/scoring/service-detection';

const TURSO_DATABASE_URL = process.env.TURSO_DATABASE_URL || 'file:./data/seed.db';
const TURSO_AUTH_TOKEN = process.env.TURSO_AUTH_TOKEN || '';

const db = createClient({ url: TURSO_DATABASE_URL, authToken: TURSO_AUTH_TOKEN });

const SAMPLE_REPOS = [
  { owner: 'acme', name: 'widgets', full_name: 'acme/widgets', lang: 'TypeScript', tool: 'pnpm' },
  { owner: 'acme', name: 'payments', full_name: 'acme/payments', lang: 'TypeScript', tool: 'turbo' },
  { owner: 'beta-corp', name: 'api', full_name: 'beta-corp/api', lang: 'TypeScript', tool: 'nx' },
];

const SAMPLE_ANALYSES = [
  {
    repo: 'acme/widgets',
    pr: 42,
    title: 'Refactor authentication middleware',
    author: 'alice-dev',
    score: 87,
    level: 'critical',
    files: ['src/auth/middleware.ts', 'src/auth/tokens.ts'],
    symbols: ['verifyToken', 'refreshToken', 'AuthContext'],
    services: ['auth', 'api'],
    eps: ['src/auth/middleware.ts'],
  },
  {
    repo: 'acme/widgets',
    pr: 41,
    title: 'Add pagination to user list endpoint',
    author: 'bob-dev',
    score: 23,
    level: 'low',
    files: ['src/api/users/list.ts'],
    symbols: ['listUsers'],
    services: ['api'],
    eps: ['src/api/users/list.ts'],
  },
  {
    repo: 'acme/payments',
    pr: 17,
    title: 'Fix currency conversion rounding',
    author: 'carol-dev',
    score: 64,
    level: 'high',
    files: ['src/services/currency.ts', 'src/services/exchange.ts'],
    symbols: ['convertCurrency', 'fetchRates', 'roundAmount'],
    services: ['payments', 'billing'],
    eps: ['src/api/payments/charge.ts'],
  },
  {
    repo: 'beta-corp/api',
    pr: 88,
    title: 'Migrate to new logging framework',
    author: 'dave-dev',
    score: 45,
    level: 'medium',
    files: ['src/logger/index.ts', 'src/logger/transports.ts'],
    symbols: ['createLogger', 'LogLevel', 'Transport'],
    services: ['core', 'monitoring'],
    eps: [],
  },
];

async function seed() {
  console.log('🌱 Seeding demo data...');

  // Create tables if needed (schema from migrations)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      github_id INTEGER UNIQUE NOT NULL,
      username TEXT NOT NULL,
      email TEXT,
      avatar_url TEXT,
      role TEXT DEFAULT 'developer',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS installations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      installation_id INTEGER UNIQUE NOT NULL,
      account_login TEXT,
      account_type TEXT,
      repository_count INTEGER DEFAULT 0,
      setup_action TEXT,
      setup_user_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS repos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      installation_id INTEGER,
      owner TEXT NOT NULL,
      name TEXT NOT NULL,
      full_name TEXT UNIQUE NOT NULL,
      url TEXT,
      language TEXT DEFAULT 'TypeScript',
      is_monorepo INTEGER DEFAULT 0,
      monorepo_tool TEXT,
      indexed_at DATETIME,
      created_by_user_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS analyses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      repo_id INTEGER,
      repo_full_name TEXT NOT NULL,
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
      pr_updated_at TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Resolve target user so seeded repos/analyses are visible under the
  // tenant-scoped dashboard (VISIBLE_REPO_SQL). Prefer SEED_GITHUB_USERNAME,
  // then the most recent non-demo user, else create/use demo-user.
  const targetUsername = process.env.SEED_GITHUB_USERNAME?.trim();
  let userId: number | undefined;

  if (targetUsername) {
    const found = await db.execute({
      sql: 'SELECT id FROM users WHERE username = ?',
      args: [targetUsername],
    });
    userId = found.rows[0]?.id !== undefined ? Number(found.rows[0].id) : undefined;
    if (!userId) {
      throw new Error(`User "${targetUsername}" not found in users table. Sign in first via /login.`);
    }
  } else {
    const existingReal = await db.execute(
      "SELECT id, username FROM users WHERE username != 'demo-user' ORDER BY id DESC LIMIT 1"
    );
    if (existingReal.rows[0]?.id !== undefined) {
      userId = Number(existingReal.rows[0].id);
      console.log(`👤 Targeting signed-in user: ${existingReal.rows[0].username} (id=${userId})`);
    }
  }

  if (!userId) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO users (github_id, username, email, role) VALUES (999999, 'demo-user', 'demo@acie.local', 'developer')`,
    });
    const demoRow = await db.execute("SELECT id FROM users WHERE username = 'demo-user'");
    userId = Number(demoRow.rows[0]?.id ?? 1);
    console.log(`👤 Demo user ID: ${userId} (sign in first and re-run to attach to your GitHub user)`);
  }

  // Seed installations and repos.
  // installation_id must be numeric (GitHub installation IDs are integers).
  // repos.installation_id references installations.installation_id (not id),
  // matching the VISIBLE_REPO_SQL join used by the dashboard.
  for (const repo of SAMPLE_REPOS) {
    const installationId = 1000000 + SAMPLE_REPOS.indexOf(repo) + 1;

    await db.execute({
      sql: `INSERT INTO installations (installation_id, account_login, account_type, repository_count, setup_action, setup_user_id)
            VALUES (?, ?, 'Organization', 1, 'install', ?)
            ON CONFLICT(installation_id) DO UPDATE SET setup_user_id = excluded.setup_user_id`,
      args: [installationId, repo.owner, userId],
    });

    await db.execute({
      sql: `INSERT INTO repos (installation_id, owner, name, full_name, url, language, is_monorepo, monorepo_tool, created_by_user_id, indexed_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(full_name) DO UPDATE SET
              installation_id = excluded.installation_id,
              created_by_user_id = excluded.created_by_user_id`,
      args: [installationId, repo.owner, repo.name, repo.full_name, `https://github.com/${repo.full_name}`, repo.lang, repo.tool, userId],
    });
    console.log(`📦 Repo: ${repo.full_name} (installation_id=${installationId})`);
  }

  // Seed analyses
  for (const a of SAMPLE_ANALYSES) {
    const repo = await db.execute({
      sql: 'SELECT id FROM repos WHERE full_name = ?',
      args: [a.repo],
    });
    const repoId = repo.rows[0]?.id ?? 1;

    const changedFiles = a.files.map(f => ({
      filename: f,
      status: 'modified',
      additions: Math.floor(Math.random() * 50) + 10,
      deletions: Math.floor(Math.random() * 20) + 5,
    }));

    const changedSymbols = a.symbols.map(s => ({
      filePath: a.files[0],
      symbolName: s,
      changeType: 'modified',
    }));

    const blastRadius = {
      riskScore: a.score,
      riskLevel: a.level,
      impactedServices: a.services.map(name => ({
        name,
        entryPoints: a.eps.filter(ep => detectService(ep) === name),
      })),
      dependencyChain: a.files.map((f, i) => ({
        file: f,
        depth: i + 1,
        symbols: a.symbols,
        proofPath: [{
          file: f,
          depth: i + 1,
          symbol: a.symbols[0],
          viaSymbol: a.symbols[0],
          edgeType: 'imports',
        }],
      })),
      totalImpactedFiles: a.files.length + Math.floor(Math.random() * 5),
      entryPointsAffected: a.eps.length > 0,
      recommendations: [
        a.eps.length > 0 ? '🚨 Entry points in blast radius — run integration tests' : null,
        a.score > 50 ? '👥 Request senior review' : null,
        '🧪 Run affected test suite',
      ].filter(Boolean),
    };

    await db.execute({
      sql: `INSERT INTO analyses (repo_id, repo_full_name, pr_number, pr_url, pr_title, pr_author,
            risk_score, risk_level, changed_files, changed_symbols, impacted_services, blast_radius, recommendations, head_sha, pr_updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      args: [
        repoId,
        a.repo,
        a.pr,
        `https://github.com/${a.repo}/pull/${a.pr}`,
        a.title,
        a.author,
        a.score,
        a.level,
        JSON.stringify(changedFiles),
        JSON.stringify(changedSymbols),
        JSON.stringify(a.services),
        JSON.stringify(blastRadius),
        JSON.stringify(blastRadius.recommendations),
        crypto.randomBytes(20).toString('hex'),
      ],
    });
    console.log(`📊 Analysis: ${a.repo}#${a.pr} — ${a.level} (${a.score}/100)`);
  }

  console.log('✅ Demo data seeded successfully!');
  console.log('');
  console.log('To view in dashboard:');
  console.log('  1. Start dev server: pnpm dev');
  console.log('  2. Sign in with GitHub at http://localhost:3000/login');
  console.log('  3. If you signed in for the first time, re-run: pnpm dlx tsx scripts/seed-demo.ts');
  console.log('  4. Visit http://localhost:3000/repos and http://localhost:3000/analysis');
}

seed().catch(err => {
  console.error('❌ Seed failed:', err);
  process.exit(1);
});