'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Shield, ArrowRight, Github } from 'lucide-react';

type Currency = 'usd' | 'inr';

const TIERS = [
  {
    id: 'free' as const,
    name: 'Free',
    priceUsd: '$0',
    priceInr: '₹0',
    period: 'forever',
    description: 'Visibility for 1 TypeScript/JavaScript repository.',
    cta: 'Install Free',
    features: [
      '1 repository',
      'Factual PR impact reports + proof paths',
      'Test selection & CODEOWNERS hints',
      'Advisory GitHub Check Run (never blocks)',
      'Local CLI (acie index / analyze / calibrate)',
    ],
    highlighted: false,
  },
  {
    id: 'hobby' as const,
    name: 'Hobby',
    priceUsd: '$9',
    priceInr: '₹399',
    period: '/month',
    description: 'For solo founders & 1–3 engineer teams.',
    cta: 'Upgrade to Hobby',
    features: [
      'Up to 3 public or private repositories',
      'Unbranded PR comments',
      'CI Gate Mode (Check Run enforcement)',
      'CI-indexed graph sync (.github/workflows/acie-index.yml)',
      'Email support',
    ],
    highlighted: false,
  },
  {
    id: 'team' as const,
    name: 'Team',
    priceUsd: '$29',
    priceInr: '₹1,499',
    period: '/month',
    description: 'For shipping TS/JS monorepo teams (4–10 engineers).',
    cta: 'Start Team Gate Mode',
    features: [
      'Up to 10 repositories (per-repo pricing, not per-seat)',
      'Blocking GitHub Check Runs (Gate Mode)',
      'Path-glob threshold overrides (e.g. src/auth/** ≥ 60)',
      'Outcome calibration dashboard & confusion matrix',
      'Priority support',
    ],
    highlighted: true,
  },
  {
    id: 'enterprise' as const,
    name: 'Enterprise',
    priceUsd: '$499',
    priceInr: '₹39,999',
    period: '/month per org',
    description: 'Unlimited repos + custom outcome calibration.',
    cta: 'Start Org Pilot',
    features: [
      'Unlimited repositories across your org',
      'Calibration against your incident history',
      'Agency / white-label deployment options',
      'Self-hosted Docker & data residency',
      'Dedicated onboarding & calibration review',
    ],
    highlighted: false,
  },
];

export default function PricingPage() {
  const [currency, setCurrency] = useState<Currency>('usd');
  const [loadingTier, setLoadingTier] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleCheckout = async (tierId: 'free' | 'hobby' | 'team' | 'enterprise') => {
    if (tierId === 'free') {
      window.location.href = '/login';
      return;
    }

    setLoadingTier(tierId);
    setNotice(null);
    try {
      const provider = currency === 'inr' ? 'razorpay' : 'stripe';
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ tier: tierId, provider }),
      });

      if (res.status === 401) {
        window.location.href = '/login?next=/pricing';
        return;
      }

      const data = (await res.json().catch(() => ({}))) as { url?: string; message?: string };
      if (!res.ok || !data.url) {
        setNotice(data.message || 'Checkout is not configured yet.');
        return;
      }
      window.location.href = data.url;
    } catch (err) {
      setNotice((err as Error).message || 'Unable to start checkout.');
    } finally {
      setLoadingTier(null);
    }
  };

  return (
    <div className="min-h-screen bg-bg text-[#f8fafc] px-6 py-12">
      <nav className="max-w-6xl mx-auto flex items-center justify-between pb-10 border-b border-white/5">
        <Link href="/" className="flex items-center gap-2 text-xl font-extrabold tracking-tight">
          <span className="text-accent text-2xl">⚡</span> ACIE
        </Link>
        <div className="flex items-center gap-4 text-xs font-medium text-slate-400">
          <Link href="/security" className="hover:text-white transition-colors">Security</Link>
          <Link href="/login" className="bg-white text-black font-bold px-4 py-2 rounded-xl">
            Sign In
          </Link>
        </div>
      </nav>

      <main className="max-w-6xl mx-auto pt-14 space-y-12">
        <div className="text-center space-y-4">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-accent/30 bg-accent/10 text-accent text-xs font-bold tracking-wider uppercase">
            <Shield className="w-3.5 h-3.5" />
            Per-Repo &amp; Per-Org Pricing — Never Per-Seat
          </div>
          <h1 className="text-4xl md:text-5xl font-black tracking-tight">
            Visibility is Free. <span className="grad-txt">Gate Mode</span> is the Product.
          </h1>
          <p className="text-slate-400 max-w-2xl mx-auto text-sm md:text-base">
            Built for TypeScript &amp; JavaScript monorepos. Start with advisory PR reports, calibrate against your own outcomes, and enforce merge gates when ready.
          </p>

          <div className="inline-flex items-center p-1 rounded-xl bg-white/5 border border-white/10 text-xs font-bold">
            <button
              type="button"
              onClick={() => setCurrency('usd')}
              className={`px-4 py-1.5 rounded-lg transition-all ${currency === 'usd' ? 'bg-white text-black' : 'text-slate-400 hover:text-white'}`}
            >
              Global (USD · Stripe)
            </button>
            <button
              type="button"
              onClick={() => setCurrency('inr')}
              className={`px-4 py-1.5 rounded-lg transition-all ${currency === 'inr' ? 'bg-white text-black' : 'text-slate-400 hover:text-white'}`}
            >
              India (INR · Razorpay)
            </button>
          </div>
        </div>

        {notice && (
          <div className="max-w-2xl mx-auto glass p-4 rounded-2xl border border-amber-500/20 text-amber-300 text-xs text-center font-semibold">
            {notice}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {TIERS.map((tier) => (
            <div
              key={tier.id}
              className={`glass p-7 rounded-3xl flex flex-col justify-between border ${
                tier.highlighted ? 'border-accent/50 shadow-[0_0_40px_rgba(124,58,237,0.15)]' : 'border-white/10'
              }`}
            >
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">{tier.name}</div>
                <div className="mt-3 flex items-baseline gap-1.5">
                  <span className="text-3xl font-black text-white">
                    {currency === 'inr' ? tier.priceInr : tier.priceUsd}
                  </span>
                  <span className="text-xs text-slate-500">{tier.period}</span>
                </div>
                <p className="text-xs text-slate-400 mt-3 leading-relaxed">{tier.description}</p>

                <ul className="mt-6 space-y-2.5 text-xs text-slate-300">
                  {tier.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-8">
                <button
                  type="button"
                  onClick={() => handleCheckout(tier.id)}
                  disabled={loadingTier === tier.id}
                  className={`w-full py-3 rounded-xl text-xs font-black flex items-center justify-center gap-2 uppercase tracking-wider transition-all disabled:opacity-50 ${
                    tier.highlighted
                      ? 'bg-white text-black hover:shadow-[0_0_25px_rgba(255,255,255,0.2)]'
                      : 'glass border-white/10 hover:bg-white/5 text-white'
                  }`}
                >
                  {loadingTier === tier.id ? 'Starting checkout...' : tier.cta}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="glass p-8 rounded-3xl border border-white/10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <h2 className="text-lg font-black text-white">14-Day Full Refund · GitHub Marketplace &amp; Agencies</h2>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Every paid plan carries a 14-day no-questions-asked refund policy. Agencies managing multiple client monorepos can also license ACIE under a partner plan.
            </p>
          </div>
          <a
            href="https://github.com/Sahil-Hub-Cloud/ACIE"
            target="_blank"
            rel="noopener noreferrer"
            className="glass px-5 py-3 rounded-xl text-xs font-bold border-white/10 hover:bg-white/5 shrink-0 flex items-center gap-2"
          >
            <Github className="w-4 h-4" />
            GitHub App
          </a>
        </div>
      </main>
    </div>
  );
}
