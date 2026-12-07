import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';

const dbState = vi.hoisted(() => ({
  rows: {
    repo: null as Record<string, unknown> | null,
    outcomes: [] as Array<Record<string, unknown>>,
    runs: [] as Array<Record<string, unknown>>,
    analysis: null as Record<string, unknown> | null,
  },
  executed: [] as Array<{ sql: string; args: unknown[] }>,
  reset() {
    this.rows.repo = null;
    this.rows.outcomes = [];
    this.rows.runs = [];
    this.rows.analysis = null;
    this.executed = [];
  },
}));

vi.mock('../lib/db', () => ({
  all: vi.fn(async (sql: string) => {
    if (sql.includes('FROM outcomes')) return dbState.rows.outcomes;
    if (sql.includes('FROM calibration_runs')) return dbState.rows.runs;
    return [];
  }),
  get: vi.fn(async (sql: string) => {
    // Check analyses first: its tenant-scoped query embeds a repos subquery.
    if (sql.includes('FROM analyses')) return dbState.rows.analysis;
    if (sql.includes('FROM repos')) return dbState.rows.repo;
    return undefined;
  }),
  run: vi.fn(async (sql: string, args: unknown[] = []) => {
    dbState.executed.push({ sql, args });
    return { rows: [], rowsAffected: 1, lastInsertRowid: 11 };
  }),
  getDb: vi.fn(() => null),
}));

import { PATCH as updateRepo } from '../app/api/repos/[id]/route';
import { GET as getCalibration, POST as recordOutcome } from '../app/api/calibration/route';
import { POST as webhookPost } from '../app/api/webhooks/analyze/route';

const SECRET = 'gate-calibration-secret';
const WEBHOOK_SECRET = 'webhook-gate-secret';

const authCookie = () => {
  const token = jwt.sign({ userId: 1, username: 'alice', role: 'developer' }, SECRET);
  return { cookie: `acie_session=${token}` };
};

const baseRepo = {
  id: 3,
  installation_id: 42,
  owner: 'acme',
  name: 'monorepo',
  full_name: 'acme/monorepo',
  url: 'https://github.com/acme/monorepo',
  language: 'TypeScript',
  is_monorepo: 1,
  monorepo_tool: 'turbo',
  indexed_at: null,
  plan_tier: 'free',
  gate_enabled: 0,
  gate_threshold: 75,
  gate_path_rules: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  dbState.reset();
  process.env.JWT_SECRET = SECRET;
  process.env.GITHUB_WEBHOOK_SECRET = WEBHOOK_SECRET;
  process.env.GITHUB_TOKEN = 'test-pat';
});

afterEach(() => {
  delete process.env.JWT_SECRET;
  delete process.env.GITHUB_WEBHOOK_SECRET;
  delete process.env.GITHUB_TOKEN;
});

describe('PATCH /api/repos/[id] gate policy', () => {
  it('rejects unauthenticated requests', async () => {
    const res = await updateRepo(
      new Request('http://localhost/api/repos/3', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gate_enabled: true }),
      }),
      { params: { id: '3' } }
    );
    expect(res.status).toBe(401);
  });

  it('validates gate_threshold and plan_tier', async () => {
    dbState.rows.repo = baseRepo;
    const badThreshold = await updateRepo(
      new Request('http://localhost/api/repos/3', {
        method: 'PATCH',
        headers: { ...authCookie(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ gate_threshold: 150 }),
      }),
      { params: { id: '3' } }
    );
    expect(badThreshold.status).toBe(400);

    const badTier = await updateRepo(
      new Request('http://localhost/api/repos/3', {
        method: 'PATCH',
        headers: { ...authCookie(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan_tier: 'platinum' }),
      }),
      { params: { id: '3' } }
    );
    expect(badTier.status).toBe(400);
  });

  it('updates gate policy and path rules for a visible repo', async () => {
    dbState.rows.repo = baseRepo;
    const res = await updateRepo(
      new Request('http://localhost/api/repos/3', {
        method: 'PATCH',
        headers: { ...authCookie(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan_tier: 'pro',
          gate_enabled: true,
          gate_threshold: 70,
          gate_path_rules: [{ pattern: 'src/auth/**', threshold: 55 }],
        }),
      }),
      { params: { id: '3' } }
    );
    expect(res.status).toBe(200);
    const updateCall = dbState.executed.find((e) => e.sql.includes('UPDATE repos'));
    expect(updateCall).toBeDefined();
    expect(updateCall!.args.slice(0, 4)).toEqual([
      'pro',
      1,
      70,
      JSON.stringify([{ pattern: 'src/auth/**', threshold: 55 }]),
    ]);
  });
});

describe('GET/POST /api/calibration', () => {
  it('computes precision, recall, and confusion matrix from stored outcomes', async () => {
    dbState.rows.outcomes = [
      { id: 1, repo_full_name: 'acme/monorepo', pr_number: 1, kind: 'incident', risk_score: 82, notes: null, created_at: '' },
      { id: 2, repo_full_name: 'acme/monorepo', pr_number: 2, kind: 'clean', risk_score: 75, notes: null, created_at: '' },
      { id: 3, repo_full_name: 'acme/monorepo', pr_number: 3, kind: 'clean', risk_score: 20, notes: null, created_at: '' },
    ];

    const res = await getCalibration(
      new Request('http://localhost/api/calibration?threshold=70', { headers: authCookie() })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.metrics.sampleSize).toBe(3);
    expect(body.metrics.truePositives).toBe(1);
    expect(body.metrics.falsePositives).toBe(1);
    expect(body.metrics.trueNegatives).toBe(1);
    expect(body.metrics.precision).toBe(0.5);
    expect(body.metrics.recall).toBe(1);
  });

  it('records an outcome bound to a tenant-visible analysis', async () => {
    dbState.rows.analysis = {
      id: 9,
      repo_id: 3,
      repo_full_name: 'acme/monorepo',
      pr_number: 14,
      risk_score: 77,
      head_sha: 'deadbeef',
    };

    const res = await recordOutcome(
      new Request('http://localhost/api/calibration', {
        method: 'POST',
        headers: { ...authCookie(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ analysis_id: 9, kind: 'rollback', notes: 'Reverted after deploy' }),
      })
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.repo_full_name).toBe('acme/monorepo');
    expect(body.risk_score).toBe(77);
  });
});

describe('webhook gate enforcement via GitHub Check Runs', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function makeSignedPrRequest() {
    const payload = {
      action: 'opened',
      installation: { id: 42 },
      repository: { full_name: 'acme/monorepo' },
      pull_request: {
        number: 12,
        title: 'Change auth helper',
        html_url: 'https://github.com/acme/monorepo/pull/12',
        user: { login: 'alice' },
        head: { sha: 'abc123456' },
      },
    };
    const body = JSON.stringify(payload);
    const sig = 'sha256=' + crypto.createHmac('sha256', WEBHOOK_SECRET).update(body, 'utf8').digest('hex');
    return new Request('https://acie.test/api/webhooks/analyze', {
      method: 'POST',
      headers: {
        'X-GitHub-Event': 'pull_request',
        'X-Hub-Signature-256': sig,
        'Content-Type': 'application/json',
      },
      body,
    });
  }

  it('posts conclusion=failure when pro gate_enabled threshold is breached', async () => {
    dbState.rows.repo = {
      ...baseRepo,
      plan_tier: 'pro',
      gate_enabled: 1,
      gate_threshold: 40,
    };

    const checkRunBodies: Array<{ conclusion?: string }> = [];
    globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
      const url = typeof input === 'string' ? input : String(input?.url ?? input);
      const method = String(init.method ?? 'GET').toUpperCase();
      if (url.includes('/pulls/12/files')) {
        return new Response(
          JSON.stringify([
            {
              filename: 'apps/web/src/lib/auth.ts',
              patch: '@@ -1,2 +1,2 @@\n-export function verify() {}\n+function verify() {}',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/search/code')) {
        return new Response(
          JSON.stringify({ items: [{ path: 'apps/api/src/routes/login.route.ts' }] }),
          { status: 200 }
        );
      }
      if (url.includes('/contents/')) return new Response('{}', { status: 404 });
      if (url.includes('/check-runs') && method === 'POST') {
        checkRunBodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ id: 1 }), { status: 201 });
      }
      if (url.includes('/issues/12/comments') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/issues/12/comments') && method === 'POST') {
        return new Response(JSON.stringify({ id: 99 }), { status: 201 });
      }
      throw new Error(`Unexpected fetch ${method} ${url}`);
    }) as unknown as typeof globalThis.fetch;

    const res = await webhookPost(makeSignedPrRequest());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.gate.enforced).toBe(true);
    expect(body.gate.passed).toBe(false);
    expect(body.gate.verdict).toBe('block');
    expect(checkRunBodies[0]?.conclusion).toBe('failure');
  });
});
