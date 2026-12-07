import Link from 'next/link';

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-bg text-[#f8fafc] px-6 py-12">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between pb-6 border-b border-white/10">
          <Link href="/" className="font-extrabold text-lg">⚡ ACIE</Link>
          <div className="flex gap-4 text-xs text-slate-400">
            <Link href="/security" className="hover:text-white">Security</Link>
            <Link href="/legal/terms" className="hover:text-white">Terms</Link>
          </div>
        </div>

        <h1 className="text-3xl font-black">Privacy &amp; Refund Policy</h1>
        <p className="text-xs text-slate-500">Effective Date: December 2026</p>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">1. Data We Collect</h2>
          <p>
            When you sign in via GitHub OAuth, we store your GitHub user ID, username, email, avatar URL, and an OAuth token solely to verify installation ownership. When the GitHub App is installed, we store repository metadata, PR analysis results (file paths, risk scores, recommendations), and optional CI-indexed dependency graph edges.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">2. Source Code Handling</h2>
          <p>
            PR diffs are analyzed transiently in memory during webhook execution and are never persisted to disk or database storage. We do not train machine learning models on your code.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">3. Cookies</h2>
          <p>
            ACIE uses strictly necessary httpOnly session and OAuth CSRF state cookies (<code className="font-mono text-white">acie_session</code>, <code className="font-mono text-white">acie_oauth_state</code>). No third-party advertising cookies are used.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">4. Data Deletion (DPDP Act / GDPR)</h2>
          <p>
            You may delete your account and associated tenant records at any time from Settings or by calling <code className="font-mono text-white">DELETE /api/account</code> while signed in, or by uninstalling the ACIE GitHub App.
          </p>
        </section>

        <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
          <h2 className="text-base font-bold text-white">5. 14-Day Refund Policy</h2>
          <p>
            All paid Hobby, Team, Pro, and Enterprise plans include a 14-day full refund, no questions asked. Contact support or cancel directly via GitHub Marketplace / billing portal within 14 days of any charge for a full refund.
          </p>
        </section>
      </div>
    </div>
  );
}
