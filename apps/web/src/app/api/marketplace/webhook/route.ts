import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { run } from '../../../../lib/db';
import { getEntitlements, mapMarketplacePlanToTier } from '../../../../lib/entitlements';

export const dynamic = 'force-dynamic';

function verifySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * GitHub Marketplace webhook handler (`marketplace_purchase` events).
 * Handles: `purchased`, `changed`, `cancelled`, `pending_change`.
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  const secret =
    process.env.GITHUB_MARKETPLACE_WEBHOOK_SECRET || process.env.GITHUB_WEBHOOK_SECRET;

  if (secret) {
    const signature = req.headers.get('x-hub-signature-256');
    if (!verifySignature(rawBody, signature, secret)) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }
  } else if (process.env.NODE_ENV === 'production') {
    return NextResponse.json(
      { error: 'Marketplace webhook secret not configured' },
      { status: 503 }
    );
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  const event = req.headers.get('x-github-event') ?? 'marketplace_purchase';
  if (event === 'ping') {
    return NextResponse.json({ ok: true, event, zen: payload.zen ?? null });
  }

  const action = String(payload?.action ?? '');
  const purchase = payload?.marketplace_purchase;
  const accountLogin: string | null = purchase?.account?.login ?? null;
  const accountId: string | null = purchase?.account?.id ? String(purchase.account.id) : null;
  const planName: string | undefined = purchase?.plan?.name;

  if (!purchase || !accountLogin) {
    return NextResponse.json({ ok: true, ignored: true, action });
  }

  const cancelled = action === 'cancelled';
  const tier = cancelled ? 'free' : mapMarketplacePlanToTier(planName ?? purchase?.plan?.id);
  const entitlements = getEntitlements(tier);
  const status = cancelled ? 'canceled' : 'active';
  const externalSubId = `ghm:${accountId ?? accountLogin}`;

  await run(
    `INSERT INTO subscriptions (
       account_login, provider, external_customer_id, external_subscription_id,
       plan_tier, status, repo_limit, current_period_end
     ) VALUES (?, 'github_marketplace', ?, ?, ?, ?, ?, ?)
     ON CONFLICT(external_subscription_id) DO UPDATE SET
       plan_tier = excluded.plan_tier,
       status = excluded.status,
       repo_limit = excluded.repo_limit,
       current_period_end = excluded.current_period_end,
       updated_at = CURRENT_TIMESTAMP`,
    [
      accountLogin,
      accountId,
      externalSubId,
      tier,
      status,
      entitlements.repoLimit ?? 9999,
      purchase?.next_billing_date ?? null,
    ]
  );

  // Sync plan_tier onto repositories belonging to this GitHub account.
  await run(
    `UPDATE repos
        SET plan_tier = ?
      WHERE owner = ?
         OR installation_id IN (SELECT installation_id FROM installations WHERE account_login = ?)`,
    [tier, accountLogin, accountLogin]
  );

  return NextResponse.json({
    ok: true,
    action,
    account: accountLogin,
    plan_tier: tier,
    status,
  });
}
