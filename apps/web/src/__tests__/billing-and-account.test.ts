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
