import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { run } from '../../../../lib/db';
import { getEntitlements, normalizePlanTier } from '../../../../lib/entitlements';

export const dynamic = 'force-dynamic';

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'utf8');
  const b = Buffer.from(bHex, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyStripeSignature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(
    header.split(',').map((kv) => {
      const idx = kv.indexOf('=');
      return idx === -1 ? [kv, ''] : [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()];
    })
  );
  const timestamp = parts.t;
  const sig = parts.v1;
  if (!timestamp || !sig) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return timingSafeHexEqual(sig, expected);
}

function verifyRazorpaySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return timingSafeHexEqual(signature, expected);
}

async function applySubscription(params: {
  userId: number | null;
  provider: 'stripe' | 'razorpay';
  externalCustomerId: string | null;
  externalSubscriptionId: string;
  planTierRaw: string | undefined;
  status: 'active' | 'canceled' | 'past_due';
}) {
  const tier = params.status === 'canceled' ? 'free' : normalizePlanTier(params.planTierRaw);
  const entitlements = getEntitlements(tier);

  await run(
    `INSERT INTO subscriptions (
       user_id, provider, external_customer_id, external_subscription_id,
       plan_tier, status, repo_limit
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(external_subscription_id) DO UPDATE SET
       plan_tier = excluded.plan_tier,
       status = excluded.status,
       repo_limit = excluded.repo_limit,
       updated_at = CURRENT_TIMESTAMP`,
    [
      params.userId,
      params.provider,
      params.externalCustomerId,
      params.externalSubscriptionId,
      tier,
      params.status,
      entitlements.repoLimit ?? 9999,
    ]
  );

  if (params.userId) {
    await run(
      `UPDATE repos
          SET plan_tier = ?
        WHERE created_by_user_id = ?
           OR installation_id IN (SELECT installation_id FROM installations WHERE setup_user_id = ?)`,
      [tier, params.userId, params.userId]
    );
  }
}

export async function POST(req: Request) {
  const rawBody = await req.text();
  const stripeSig = req.headers.get('stripe-signature');
  const razorpaySig = req.headers.get('x-razorpay-signature');

  const stripeSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const razorpaySecret = process.env.RAZORPAY_WEBHOOK_SECRET;

  let provider: 'stripe' | 'razorpay';
  if (stripeSig !== null) {
    provider = 'stripe';
    if (!stripeSecret) {
      if (process.env.NODE_ENV === 'production') {
        return NextResponse.json({ error: 'Stripe webhook secret not configured' }, { status: 503 });
      }
    } else if (!verifyStripeSignature(rawBody, stripeSig, stripeSecret)) {
      return NextResponse.json({ error: 'Invalid Stripe signature' }, { status: 401 });
    }
  } else if (razorpaySig !== null) {
    provider = 'razorpay';
    if (!razorpaySecret) {
      if (process.env.NODE_ENV === 'production') {
        return NextResponse.json({ error: 'Razorpay webhook secret not configured' }, { status: 503 });
      }
    } else if (!verifyRazorpaySignature(rawBody, razorpaySig, razorpaySecret)) {
      return NextResponse.json({ error: 'Invalid Razorpay signature' }, { status: 401 });
    }
  } else {
    return NextResponse.json({ error: 'Missing billing signature header' }, { status: 401 });
  }

  let event: any;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  if (provider === 'stripe') {
    const type = String(event?.type ?? '');
    const obj = event?.data?.object ?? {};
    const userId = obj?.metadata?.user_id ? Number(obj.metadata.user_id) : null;
    const tier = obj?.metadata?.plan_tier;
    const subId = String(obj?.subscription ?? obj?.id ?? '');
    if (type === 'checkout.session.completed' || type === 'customer.subscription.updated') {
      if (subId) {
        await applySubscription({
          userId: Number.isFinite(userId) ? userId : null,
          provider: 'stripe',
          externalCustomerId: obj?.customer ? String(obj.customer) : null,
          externalSubscriptionId: subId,
          planTierRaw: tier,
          status: 'active',
        });
      }
    } else if (type === 'customer.subscription.deleted') {
      if (subId) {
        await applySubscription({
          userId: Number.isFinite(userId) ? userId : null,
          provider: 'stripe',
          externalCustomerId: obj?.customer ? String(obj.customer) : null,
          externalSubscriptionId: subId,
          planTierRaw: 'free',
          status: 'canceled',
        });
      }
    }
    return NextResponse.json({ ok: true, provider, type });
  }

  // Razorpay event
  const rzpEvent = String(event?.event ?? '');
  const entity = event?.payload?.payment_link?.entity ?? event?.payload?.subscription?.entity ?? {};
  const userId = entity?.notes?.user_id ? Number(entity.notes.user_id) : null;
  const tier = entity?.notes?.plan_tier;
  const subId = String(entity?.id ?? '');

  if (rzpEvent === 'payment_link.paid' || rzpEvent === 'subscription.activated') {
    if (subId) {
      await applySubscription({
        userId: Number.isFinite(userId) ? userId : null,
        provider: 'razorpay',
        externalCustomerId: entity?.customer_id ? String(entity.customer_id) : null,
        externalSubscriptionId: subId,
        planTierRaw: tier,
        status: 'active',
      });
    }
  } else if (rzpEvent === 'subscription.cancelled' || rzpEvent === 'subscription.halted') {
    if (subId) {
      await applySubscription({
        userId: Number.isFinite(userId) ? userId : null,
        provider: 'razorpay',
        externalCustomerId: entity?.customer_id ? String(entity.customer_id) : null,
        externalSubscriptionId: subId,
        planTierRaw: 'free',
        status: 'canceled',
      });
    }
  }

  return NextResponse.json({ ok: true, provider, event: rzpEvent });
}
