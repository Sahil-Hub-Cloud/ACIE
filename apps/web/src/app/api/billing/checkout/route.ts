import { NextResponse } from 'next/server';
import { getSessionUser, unauthorized } from '../../../../lib/authz';
import { getRequestOrigin } from '../../../../lib/origin';
import { normalizePlanTier } from '../../../../lib/entitlements';

export const dynamic = 'force-dynamic';

const STRIPE_PRICES_USD_CENTS: Record<string, { name: string; amount: number }> = {
  hobby: { name: 'ACIE Hobby (3 repos)', amount: 900 },
  team: { name: 'ACIE Team (10 repos)', amount: 2900 },
  pro: { name: 'ACIE Pro (per repo)', amount: 4900 },
  enterprise: { name: 'ACIE Enterprise (org)', amount: 49900 },
};

const RAZORPAY_PRICES_PAISE: Record<string, { name: string; amount: number }> = {
  hobby: { name: 'ACIE Hobby (3 repos)', amount: 39900 },
  team: { name: 'ACIE Team (10 repos)', amount: 149900 },
  pro: { name: 'ACIE Pro (per repo)', amount: 299900 },
  enterprise: { name: 'ACIE Enterprise (org)', amount: 3999900 },
};

/**
 * Create a Stripe Checkout session (USD) or Razorpay Payment Link (INR)
 * using native REST APIs (no external SDK dependency required).
 */
export async function POST(req: Request) {
  const user = getSessionUser(req);
  if (!user) return unauthorized();

  let body: { tier?: string; provider?: 'stripe' | 'razorpay' };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  const tier = normalizePlanTier(body.tier);
  if (tier === 'free') {
    return NextResponse.json({ message: 'Free tier does not require checkout' }, { status: 400 });
  }

  const provider = body.provider === 'razorpay' ? 'razorpay' : 'stripe';
  const origin = getRequestOrigin(req);

  if (provider === 'stripe') {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      return NextResponse.json(
        { message: 'Stripe billing is not configured yet (missing STRIPE_SECRET_KEY).' },
        { status: 503 }
      );
    }

    const plan = STRIPE_PRICES_USD_CENTS[tier];
    const form = new URLSearchParams({
      mode: 'subscription',
      success_url: `${origin}/repos?billing=success&tier=${tier}`,
      cancel_url: `${origin}/pricing?billing=cancelled`,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(plan.amount),
      'line_items[0][price_data][recurring][interval]': 'month',
      'line_items[0][price_data][product_data][name]': plan.name,
      'metadata[user_id]': String(user.userId),
      'metadata[plan_tier]': tier,
    });

    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });

    const data = (await res.json()) as { url?: string; error?: { message?: string } };
    if (!res.ok || !data.url) {
      return NextResponse.json(
        { message: data.error?.message || 'Failed to create Stripe checkout session' },
        { status: 502 }
      );
    }
    return NextResponse.json({ url: data.url, provider: 'stripe', tier });
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    return NextResponse.json(
      { message: 'Razorpay billing is not configured yet (missing RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET).' },
      { status: 503 }
    );
  }

  const plan = RAZORPAY_PRICES_PAISE[tier];
  const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/payment_links', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: plan.amount,
      currency: 'INR',
      description: plan.name,
      callback_url: `${origin}/repos?billing=success&tier=${tier}`,
      callback_method: 'get',
      notes: {
        user_id: String(user.userId),
        plan_tier: tier,
      },
    }),
  });

  const data = (await res.json()) as { short_url?: string; error?: { description?: string } };
  if (!res.ok || !data.short_url) {
    return NextResponse.json(
      { message: data.error?.description || 'Failed to create Razorpay payment link' },
      { status: 502 }
    );
  }
  return NextResponse.json({ url: data.short_url, provider: 'razorpay', tier });
}
