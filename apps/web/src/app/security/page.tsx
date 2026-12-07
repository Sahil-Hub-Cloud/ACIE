import Link from 'next/link';
import { ShieldCheck, Lock, Database, Trash2, CheckCircle2 } from 'lucide-react';

export default function SecurityPage() {
  return (
    <div className="min-h-screen bg-bg text-[#f8fafc] px-6 py-12">
      <nav className="max-w-4xl mx-auto flex items-center justify-between pb-10 border-b border-white/5">
        <Link href="/" className="flex items-center gap-2 text-xl font-extrabold tracking-tight">
          <span className="text-accent text-2xl">⚡</span> ACIE
        </Link>
        <div className="flex items-center gap-4 text-xs font-medium text-slate-400">
          <Link href="/pricing" className="hover:text-white">Pricing</Link>
          <Link href="/legal/privacy" className="hover:text-white">Privacy</Link>
          <Link href="/login" className="bg-white text-black font-bold px-4 py-2 rounded-xl">Sign In</Link>
        </div>
      </nav>

      <main className="max-w-4xl mx-auto pt-12 space-y-8">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[11px] font-bold uppercase tracking-wider mb-4">
            <ShieldCheck className="w-3.5 h-3.5" />
            Security &amp; Data Handling
          </div>
          <h1 className="text-3xl md:text-4xl font-black tracking-tight">
            What ACIE Reads, Stores, and Never Touches
          </h1>
          <p className="text-slate-400 text-sm mt-2 leading-relaxed">
            Built for engineering owners evaluating ACIE before installing the GitHub App on production repositories.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="glass p-6 rounded-2xl space-y-2 border border-white/10">
            <div className="flex items-center gap-2 font-bold text-sm text-white">
              <Lock className="w-4 h-4 text-accent" />
              Source Code Is Never Persisted
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              PR diffs and file patches are inspected in-memory during webhook execution and discarded immediately after generating the PR comment and Check Run. Raw source files are never written to our database.
            </p>
          </div>

          <div className="glass p-6 rounded-2xl space-y-2 border border-white/10">
            <div className="flex items-center gap-2 font-bold text-sm text-white">
              <Database className="w-4 h-4 text-cyan" />
              Minimal Stored Metadata
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Turso/libSQL stores only installation IDs, repo names, PR numbers/titles, risk scores, impacted file paths, and optional CI-indexed graph edges (`source_file`, `target_file`, symbol names).
            </p>
          </div>

          <div className="glass p-6 rounded-2xl space-y-2 border border-white/10">
            <div className="flex items-center gap-2 font-bold text-sm text-white">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Strict Tenant &amp; Webhook Isolation
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              GitHub App webhooks fail closed in production on HMAC-SHA256 verification. Installation claims verify caller ownership via <code className="font-mono text-white">GET /user/installations</code>. Sessions use HS256-pinned httpOnly cookies.
            </p>
          </div>

          <div className="glass p-6 rounded-2xl space-y-2 border border-white/10">
            <div className="flex items-center gap-2 font-bold text-sm text-white">
              <Trash2 className="w-4 h-4 text-rose-400" />
              Instant Deletion &amp; Advisory Default
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              GitHub Check Runs default to advisory (<code className="font-mono text-white">neutral</code>/<code className="font-mono text-white">success</code>) so ACIE never blocks merges unless you explicitly enable Gate Mode. You can delete your account and tenant records anytime from <Link href="/settings" className="text-accent underline">Settings</Link> (<code className="font-mono text-white">DELETE /api/account</code>).
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
