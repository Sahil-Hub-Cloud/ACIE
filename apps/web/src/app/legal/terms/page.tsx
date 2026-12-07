import Link from 'next/link';

export default function TermsOfServicePage() {
  return (
    <div className="min-h-screen bg-bg text-[#f8fafc] px-6 py-12">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between pb-6 border-b border-white/10">
          <Link href="/" className="font-extrabold text-lg">⚡ ACIE</Link>
          <div className="flex gap-4 text-xs text-slate-400">
            <Link href="/security" className="hover:text-white">Security</Link>
            <Link href="/legal/privacy" className="hover:text-white">Privacy</Link>
          </div>
        </div>

        <h1 className="text-3xl font-black">Terms of Service</h1>
        <p className="text-xs text-slate-500">Effective Date: December 2026</p>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">1. Service Scope</h2>
          <p>
            ACIE provides structural dependency graph analysis, PR blast-radius reporting, test selection heuristics, and configurable CI merge gates for software repositories.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">2. Customer Responsibility</h2>
          <p>
            You retain full ownership of your repositories and source code. Risk scores and blast-radius analyses are static structural indicators and should be calibrated alongside your automated test suites and engineering review processes.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">3. Billing &amp; Cancellation</h2>
          <p>
            Paid plans renew monthly unless cancelled prior to the next billing cycle via Stripe, Razorpay, or GitHub Marketplace. Refunds are governed by our 14-day full refund policy.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">4. Liability</h2>
          <p>
            The service is provided &ldquo;as is&rdquo; without warranties of uninterrupted availability. Total liability for any claim is limited to fees paid by you in the preceding 3 months.
          </p>
        </section>
      </div>
    </div>
  );
}
