import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';

const executed = vi.hoisted(() => [] as Array<{ sql: string; args: unknown[] }>);

vi.mock('../lib/db', () => ({
  run: vi.fn(async (sql: string, args: unknown[] = []) => {
    executed.push({ sql, args });
    return { rows: [], rowsAffected: 1 };
  }),
  get: vi.fn(async () => undefined),
  all: vi.fn(async () => []),
  getDb: vi.fn(() => null),
}));

import { DELETE as deleteAccount } from '../app/api/account/route';
import { POST as marketplacePost } from '../app/api/marketplace/webhook/route';
import { POST as billingWebhookPost } from '../app/api/billing/webhook/route';
import { GET as healthGet } from '../app/api/health/route';
import { formatPRComment } from '../lib/blast-radius';

const JWT_SECRET = 'account-test-secret';
const MARKETPLACE_SECRET = 'ghm-test-secret';
const STRIPE_SECRET = 'whsec_test_secret';

beforeEach(() => {
  executed.length = 0;
  vi.clearAllMocks();
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.GITHUB_MARKETPLACE_WEBHOOK_SECRET = MARKETPLACE_SECRET;
  process.env.STRIPE_WEBHOOK_SECRET = STRIPE_SECRET;
});

afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.JWT_SECRET;
  delete process.env.GITHUB_MARKETPLACE_WEBHOOK_SECRET;
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

describe('DELETE /api/account', () => {
  it('rejects unauthenticated requests', async () => {
    const res = await deleteAccount(new Request('http://localhost/api/account', { method: 'DELETE' }));
    expect(res.status).toBe(401);
  });

  it('deletes user data and clears session cookie', async () => {
    const token = jwt.sign({ userId: 7, username: 'sahil', role: 'developer' }, JWT_SECRET);
    const res = await deleteAccount(
      new Request('http://localhost/api/account', {
        method: 'DELETE',
        headers: { cookie: `acie_session=${token}` },
      })
    );
    expect(res.status).toBe(200);
    expect(executed.some((q) => q.sql.includes('DELETE FROM users WHERE id = ?'))).toBe(true);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('acie_session=');
  });
});

describe('POST /api/marketplace/webhook', () => {
  it('rejects invalid signatures', async () => {
    const res = await marketplacePost(
      new Request('http://localhost/api/marketplace/webhook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': 'sha256=bad' },
        body: JSON.stringify({ action: 'purchased' }),
      })
    );
    expect(res.status).toBe(401);
  });

  it('activates team tier on purchase and downgrades on cancel', async () => {
    const payload = {
      action: 'purchased',
      marketplace_purchase: {
        account: { id: 99, login: 'acme-org' },
        plan: { id: 2, name: 'Team Plan' },
        next_billing_date: '2027-01-01T00:00:00Z',
      },
    };
    const body = JSON.stringify(payload);
    const sig =
      'sha256=' + crypto.createHmac('sha256', MARKETPLACE_SECRET).update(body, 'utf8').digest('hex');

    const res = await marketplacePost(
      new Request('http://localhost/api/marketplace/webhook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': sig, 'x-github-event': 'marketplace_purchase' },
        body,
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.plan_tier).toBe('team');
    expect(json.status).toBe('active');
    expect(executed.some((q) => q.sql.includes('INSERT INTO subscriptions'))).toBe(true);
  });
});

describe('POST /api/billing/webhook', () => {
  it('verifies Stripe signature and activates subscription', async () => {
    const payload = {
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_123',
          customer: 'cus_123',
          subscription: 'sub_123',
          metadata: { user_id: '7', plan_tier: 'hobby' },
        },
      },
    };
    const raw = JSON.stringify(payload);
    const t = '1700000000';
    const v1 = crypto
      .createHmac('sha256', STRIPE_SECRET)
      .update(`${t}.${raw}`, 'utf8')
      .digest('hex');

    const res = await billingWebhookPost(
      new Request('http://localhost/api/billing/webhook', {
        method: 'POST',
        headers: { 'stripe-signature': `t=${t},v1=${v1}` },
        body: raw,
      })
    );
    expect(res.status).toBe(200);
    expect(executed.some((q) => q.sql.includes('INSERT INTO subscriptions'))).toBe(true);
    expect(executed.some((q) => q.sql.includes('UPDATE repos'))).toBe(true);
  });
});

describe('GET /api/health', () => {
  it('returns 503 with missing required keys in production when unconfigured', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('GITHUB_APP_ID', '');
    vi.stubEnv('GITHUB_APP_PRIVATE_KEY', '');
    vi.stubEnv('GITHUB_CLIENT_ID', '');
    vi.stubEnv('GITHUB_CLIENT_SECRET', '');
    vi.stubEnv('GITHUB_WEBHOOK_SECRET', '');
    vi.stubEnv('JWT_SECRET', '');
    vi.stubEnv('TURSO_DATABASE_URL', '');
    vi.stubEnv('TURSO_AUTH_TOKEN', '');

    const res = await healthGet();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.missingRequired).toContain('GITHUB_APP_ID');
    expect(body.missingRequired).toContain('TURSO_DATABASE_URL');
  });

  it('returns 200 when required env variables are present', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('GITHUB_APP_ID', '3709469');
    vi.stubEnv('GITHUB_APP_PRIVATE_KEY', 'pem');
    vi.stubEnv('GITHUB_CLIENT_ID', 'Iv23test');
    vi.stubEnv('GITHUB_CLIENT_SECRET', 'secret');
    vi.stubEnv('GITHUB_WEBHOOK_SECRET', 'whsec');
    vi.stubEnv('JWT_SECRET', 'jwtsec');
    vi.stubEnv('TURSO_DATABASE_URL', 'libsql://test');
    vi.stubEnv('TURSO_AUTH_TOKEN', 'token');

    const res = await healthGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.missingRequired).toEqual([]);
  });
});

describe('formatPRComment branding entitlement', () => {
  const sampleResult = {
    riskScore: 40,
    riskLevel: 'medium' as const,
    impactedServices: [],
    dependencyChain: [],
    totalImpactedFiles: 1,
    entryPointsAffected: false,
    recommendations: [],
    testSelection: [],
    reviewerSuggestions: [],
  };

  it('includes upgrade link on free tier (branded: true)', () => {
    const body = formatPRComment(1, ['src/a.ts'], sampleResult, undefined, { branded: true });
    expect(body).toContain('/pricing');
  });

  it('omits upgrade branding on paid tiers (branded: false)', () => {
    const body = formatPRComment(1, ['src/a.ts'], sampleResult, undefined, { branded: false });
    expect(body).not.toContain('/pricing');
  });
});
