'use client';

import { useEffect, useState, useCallback } from 'react';
import { ApiClient } from '../../../lib/api';
import { Target, CheckCircle2, AlertTriangle, Loader2, Terminal, Plus } from 'lucide-react';

interface CalibrationMetrics {
  threshold: number;
  sampleSize: number;
  incidentCount: number;
  cleanCount: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

interface OutcomeItem {
  id: number;
  repo_full_name: string;
  pr_number: number | null;
  kind: string;
  risk_score: number | null;
  notes: string | null;
  created_at: string;
}

export default function CalibrationPage() {
  const [threshold, setThreshold] = useState(70);
  const [metrics, setMetrics] = useState<CalibrationMetrics | null>(null);
  const [outcomes, setOutcomes] = useState<OutcomeItem[]>([]);
  const [analyses, setAnalyses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedAnalysisId, setSelectedAnalysisId] = useState('');
  const [kind, setKind] = useState<'clean' | 'incident' | 'rollback' | 'ci_failed' | 'hotfix'>('incident');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async (t: number) => {
    setLoading(true);
    setError(null);
    try {
      const [cal, list] = await Promise.all([
        ApiClient.getCalibration(t),
        ApiClient.getAnalyses(),
      ]);
      setMetrics(cal.metrics);
      setOutcomes(cal.outcomes ?? []);
      setAnalyses(Array.isArray(list) ? list : []);
      if (Array.isArray(list) && list.length > 0 && !selectedAnalysisId) {
        setSelectedAnalysisId(String(list[0].id));
      }
    } catch (err) {
      setError((err as Error).message || 'Failed to load calibration data');
    } finally {
      setLoading(false);
    }
  }, [selectedAnalysisId]);

  useEffect(() => {
    loadData(threshold);
  }, [threshold, loadData]);

  const handleRecordOutcome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAnalysisId) return;
    setSubmitting(true);
    setError(null);
    try {
      await ApiClient.recordOutcome({
        analysis_id: Number(selectedAnalysisId),
        kind,
        notes: notes.trim() || undefined,
      });
      setNotes('');
      await loadData(threshold);
    } catch (err) {
      setError((err as Error).message || 'Failed to record outcome');
    } finally {
      setSubmitting(false);
    }
  };

  const fmtPct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);

  return (
    <div className="space-y-8 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black tracking-tight text-white mb-1">
            Score Calibration & Outcomes
          </h2>
          <p className="text-slate-500 text-xs font-semibold">
            Measure real precision & recall against your own merge outcomes before enabling blocking gates.
          </p>
        </div>

        <div className="glass px-4 py-3 rounded-xl border border-white/10 flex items-center gap-3">
          <span className="text-xs text-slate-400 font-bold">Threshold</span>
          <input
            type="range"
            min={10}
            max={95}
            step={5}
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
            className="w-28 accent-accent"
          />
          <span className="text-xs font-mono font-bold text-accent">≥ {threshold}</span>
        </div>
      </div>

      {error && (
        <div className="glass p-4 rounded-2xl border border-rose-500/20 text-rose-400 text-xs font-semibold">
          {error}
        </div>
      )}

      {loading && !metrics ? (
        <div className="py-16 flex flex-col items-center gap-3">
          <Loader2 className="w-7 h-7 text-accent animate-spin" />
          <span className="text-xs text-slate-500 font-mono">Computing calibration metrics...</span>
        </div>
      ) : (
        <>
          {/* Metrics summary */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="glass p-5 rounded-2xl">
              <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Precision</div>
              <div className="text-2xl font-black text-white mt-1">{fmtPct(metrics?.precision ?? null)}</div>
              <div className="text-[10px] text-slate-500 mt-1">Flagged PRs that broke</div>
            </div>
            <div className="glass p-5 rounded-2xl">
              <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Recall</div>
              <div className="text-2xl font-black text-white mt-1">{fmtPct(metrics?.recall ?? null)}</div>
              <div className="text-[10px] text-slate-500 mt-1">Breakages caught ≥ {threshold}</div>
            </div>
            <div className="glass p-5 rounded-2xl">
              <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">F1 Score</div>
              <div className="text-2xl font-black text-white mt-1">{fmtPct(metrics?.f1 ?? null)}</div>
              <div className="text-[10px] text-slate-500 mt-1">Harmonic balance</div>
            </div>
            <div className="glass p-5 rounded-2xl">
              <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Labeled Samples</div>
              <div className="text-2xl font-black text-accent mt-1">{metrics?.sampleSize ?? 0}</div>
              <div className="text-[10px] text-slate-500 mt-1">
                {metrics?.incidentCount ?? 0} incidents · {metrics?.cleanCount ?? 0} clean
              </div>
            </div>
          </div>

          {metrics && metrics.sampleSize === 0 && (
            <div className="glass p-6 rounded-2xl border border-amber-500/20 text-xs text-amber-300 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">No labeled PR outcomes recorded yet.</div>
                <p className="text-slate-400 mt-1">
                  ACIE never fabricates calibration numbers. Log outcomes below after merges, or benchmark historical git commits locally with{' '}
                  <code className="font-mono text-white">acie calibrate --limit 100 --threshold 70</code>.
                </p>
              </div>
            </div>
          )}

          {/* Confusion Matrix + Record Outcome */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="glass p-6 rounded-2xl space-y-4">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <Target className="w-4 h-4 text-accent" />
                Confusion Matrix (Threshold ≥ {threshold})
              </h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                  <div className="text-slate-400">True Positives</div>
                  <div className="text-2xl font-black text-emerald-400 mt-1">{metrics?.truePositives ?? 0}</div>
                  <div className="text-[10px] text-slate-500">Flagged & caused breakage</div>
                </div>
                <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20">
                  <div className="text-slate-400">False Positives</div>
                  <div className="text-2xl font-black text-amber-400 mt-1">{metrics?.falsePositives ?? 0}</div>
                  <div className="text-[10px] text-slate-500">Flagged & merged clean</div>
                </div>
                <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20">
                  <div className="text-slate-400">False Negatives</div>
                  <div className="text-2xl font-black text-rose-400 mt-1">{metrics?.falseNegatives ?? 0}</div>
                  <div className="text-[10px] text-slate-500">Missed breakage (&lt; {threshold})</div>
                </div>
                <div className="p-4 rounded-xl bg-white/5 border border-white/10">
                  <div className="text-slate-400">True Negatives</div>
                  <div className="text-2xl font-black text-white mt-1">{metrics?.trueNegatives ?? 0}</div>
                  <div className="text-[10px] text-slate-500">Passed & merged clean</div>
                </div>
              </div>
            </div>

            <form onSubmit={handleRecordOutcome} className="glass p-6 rounded-2xl space-y-4">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-400" />
                Log Real Merge Outcome
              </h3>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Analyzed PR</label>
                  <select
                    value={selectedAnalysisId}
                    onChange={(e) => setSelectedAnalysisId(e.target.value)}
                    className="w-full bg-slate-950 border border-white/10 text-white rounded-xl px-3 py-2.5"
                    disabled={analyses.length === 0}
                  >
                    {analyses.length === 0 ? (
                      <option value="">No PR analyses found yet</option>
                    ) : (
                      analyses.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.repo_name} #{a.pr_number} — score {a.risk_score} ({a.pr_title || 'PR'})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Outcome</label>
                  <select
                    value={kind}
                    onChange={(e) => setKind(e.target.value as any)}
                    className="w-full bg-slate-950 border border-white/10 text-white rounded-xl px-3 py-2.5"
                  >
                    <option value="clean">Clean (no incident / regression)</option>
                    <option value="ci_failed">Post-merge main CI failed</option>
                    <option value="rollback">Rollback / PR reverted</option>
                    <option value="hotfix">Required hotfix follow-up</option>
                    <option value="incident">Production incident</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Notes (optional)</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. INC-142: broke checkout currency rounding"
                    className="w-full bg-white/5 border border-white/10 text-white rounded-xl px-3 py-2.5"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting || analyses.length === 0}
                  className="w-full bg-white text-black font-black py-2.5 rounded-xl text-xs uppercase tracking-wider disabled:opacity-40"
                >
                  {submitting ? 'Recording...' : 'Record Outcome'}
                </button>
              </div>
            </form>
          </div>

          {/* CLI Benchmark box */}
          <div className="glass p-6 rounded-2xl space-y-3">
            <h3 className="font-bold text-sm flex items-center gap-2">
              <Terminal className="w-4 h-4 text-cyan" />
              Offline Monorepo Calibration (CLI)
            </h3>
            <p className="text-xs text-slate-400">
              Benchmark ACIE against historical commits in any TypeScript/JavaScript monorepo before enabling Merge Gates:
            </p>
            <div className="p-4 rounded-xl bg-slate-950/60 border border-white/5 font-mono text-xs text-slate-300 space-y-1">
              <div>acie index .</div>
              <div>acie calibrate --limit 100 --threshold 70</div>
            </div>
          </div>

          {/* Recorded outcomes */}
          {outcomes.length > 0 && (
            <div className="glass p-6 rounded-2xl space-y-3">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                Recent Recorded Outcomes ({outcomes.length})
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/5 text-slate-500 uppercase">
                      <th className="py-2">Repo</th>
                      <th className="py-2">PR</th>
                      <th className="py-2">Score</th>
                      <th className="py-2">Outcome</th>
                      <th className="py-2">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {outcomes.map((o) => (
                      <tr key={o.id}>
                        <td className="py-2.5 font-mono text-slate-300">{o.repo_full_name}</td>
                        <td className="py-2.5 text-white">{o.pr_number ? `#${o.pr_number}` : '—'}</td>
                        <td className="py-2.5 font-mono text-slate-300">{o.risk_score ?? '—'}</td>
                        <td className="py-2.5">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            o.kind === 'clean'
                              ? 'bg-emerald-500/10 text-emerald-400'
                              : 'bg-rose-500/10 text-rose-400'
                          }`}>
                            {o.kind}
                          </span>
                        </td>
                        <td className="py-2.5 text-slate-400">{o.notes || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
