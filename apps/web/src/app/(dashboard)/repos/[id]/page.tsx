'use client';

import { useEffect, useState } from 'react';
import { useRepos } from '../../../../hooks/use-repos';
import DependencyGraph from '../../../../components/graph/dependency-graph';
import { Loader2, AlertCircle, Calendar, ShieldCheck, Cpu, ShieldAlert, Plus, Trash2 } from 'lucide-react';

export default function RepoDetailPage({ params }: { params: { id: string } }) {
  const repoId = parseInt(params.id, 10);
  const { activeRepo, graph, loading, error, fetchRepo, fetchGraph, updateRepoGate } = useRepos();

  const [planTier, setPlanTier] = useState<'free' | 'hobby' | 'team' | 'pro' | 'enterprise'>('free');
  const [gateEnabled, setGateEnabled] = useState(false);
  const [gateThreshold, setGateThreshold] = useState(75);
  const [pathRules, setPathRules] = useState<Array<{ pattern: string; threshold: number }>>([]);
  const [newPattern, setNewPattern] = useState('');
  const [newRuleThreshold, setNewRuleThreshold] = useState(60);
  const [savingGate, setSavingGate] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  useEffect(() => {
    fetchRepo(repoId);
    fetchGraph(repoId);
  }, [repoId, fetchRepo, fetchGraph]);

  useEffect(() => {
    if (!activeRepo) return;
    setPlanTier(activeRepo.plan_tier ?? 'free');
    setGateEnabled(Boolean(activeRepo.gate_enabled));
    setGateThreshold(activeRepo.gate_threshold ?? 75);
    setPathRules(Array.isArray(activeRepo.gate_path_rules) ? activeRepo.gate_path_rules : []);
  }, [activeRepo]);

  const handleAddRule = () => {
    const trimmed = newPattern.trim();
    if (!trimmed) return;
    const threshold = Math.max(1, Math.min(100, Math.round(Number(newRuleThreshold) || 60)));
    setPathRules(prev => [...prev, { pattern: trimmed, threshold }]);
    setNewPattern('');
  };

  const handleSaveGate = async () => {
    setSavingGate(true);
    setSaveMessage(null);
    try {
      await updateRepoGate(repoId, {
        plan_tier: planTier,
        gate_enabled: gateEnabled,
        gate_threshold: Math.max(1, Math.min(100, Math.round(Number(gateThreshold) || 75))),
        gate_path_rules: pathRules,
      });
      setSaveMessage('Gate policy saved.');
    } catch (err) {
      setSaveMessage((err as Error).message || 'Failed to save gate policy.');
    } finally {
      setSavingGate(false);
    }
  };

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-4 text-center">
        <Loader2 className="w-8 h-8 text-accent animate-spin" />
        <span className="text-xs text-slate-500 font-mono tracking-wider">Loading codebase schema...</span>
      </div>
    );
  }

  if (error || !activeRepo) {
    return (
      <div className="glass p-6 rounded-2xl border border-rose-500/20 text-rose-400 text-sm font-semibold flex items-center gap-3">
        <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
        <span>Failed to load codebase details: {error || 'Codebase not found'}</span>
      </div>
    );
  }

  const formattedDate = activeRepo.last_indexed_at
    ? new Date(activeRepo.last_indexed_at).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Never Indexed';

  return (
    <div className="space-y-6">
      {/* Header Info Banner */}
      <div className="glass p-6 rounded-2xl border-t-white/10 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
        <div>
          <h2 className="text-2xl font-black text-white mb-1.5 truncate">
            {activeRepo.owner} / {activeRepo.name}
          </h2>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
            <span className="px-2 py-0.5 rounded bg-white/5 border border-white/5 text-white font-mono">
              {activeRepo.language}
            </span>
            {activeRepo.is_monorepo && (
              <span className="px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/20 text-[10px] font-extrabold text-indigo-300 uppercase">
                {activeRepo.monorepo_tool || 'Turbo'}
              </span>
            )}
            <span className="flex items-center gap-1.5 text-slate-500">
              <Calendar className="w-4 h-4" />
              Last sync: {formattedDate}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-6">
          <div className="text-right">
            <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Indexed Symbols</div>
            <div className="text-2xl font-black text-white flex items-center justify-end gap-1.5">
              <Cpu className="w-5 h-5 text-indigo-400" />
              {graph?.nodes?.length ?? 0}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Import Connections</div>
            <div className="text-2xl font-black text-white flex items-center justify-end gap-1.5">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              {graph?.edges?.length ?? 0}
            </div>
          </div>
        </div>
      </div>

      {/* Merge Gate Configuration */}
      <div className="glass p-6 rounded-2xl border border-white/10 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-bold text-sm text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-accent" />
              Merge Gate Policy (Check Run Enforcement)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Free tier posts advisory PR reports. Pro & Enterprise enforce Check Run failure above your threshold.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={planTier}
              onChange={(e) => setPlanTier(e.target.value as 'free' | 'hobby' | 'team' | 'pro' | 'enterprise')}
              className="bg-slate-950 border border-white/10 text-white rounded-xl px-3 py-2 text-xs"
            >
              <option value="free">Free ($0 — Advisory)</option>
              <option value="hobby">Hobby ($9/₹399 — Gate Mode)</option>
              <option value="team">Team ($29/₹1,499 — Gate Mode)</option>
              <option value="pro">Pro ($49/mo — Gate Mode)</option>
              <option value="enterprise">Enterprise ($499/mo — Org)</option>
            </select>
            <button
              type="button"
              onClick={handleSaveGate}
              disabled={savingGate}
              className="bg-white text-black font-black px-4 py-2 rounded-xl text-xs uppercase tracking-wider disabled:opacity-50"
            >
              {savingGate ? 'Saving...' : 'Save Gate'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="glass-inner p-4 rounded-xl border border-white/5 flex items-center justify-between cursor-pointer">
            <div>
              <div className="text-xs font-bold text-white">Enable Blocking Gate</div>
              <div className="text-[11px] text-slate-500">
                {planTier === 'free'
                  ? 'Upgrade to Pro/Enterprise to enforce Check Run failures'
                  : 'Fail GitHub Check Run when PR score meets threshold'}
              </div>
            </div>
            <input
              type="checkbox"
              checked={gateEnabled}
              onChange={(e) => setGateEnabled(e.target.checked)}
              className="w-4 h-4 accent-accent"
            />
          </label>

          <div className="glass-inner p-4 rounded-xl border border-white/5 space-y-2">
            <div className="flex justify-between text-xs">
              <span className="font-bold text-white">Global Risk Threshold</span>
              <span className="font-mono text-accent font-bold">≥ {gateThreshold}/100</span>
            </div>
            <input
              type="range"
              min={1}
              max={100}
              value={gateThreshold}
              onChange={(e) => setGateThreshold(Number(e.target.value))}
              className="w-full accent-accent"
            />
          </div>
        </div>

        {/* Path-specific threshold rules */}
        <div className="space-y-2">
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Path-Specific Threshold Overrides (e.g., src/auth/** ≥ 60)
          </div>
          {pathRules.length > 0 && (
            <div className="space-y-2">
              {pathRules.map((rule, idx) => (
                <div key={idx} className="flex items-center justify-between p-2.5 rounded-xl bg-white/5 text-xs">
                  <span className="font-mono text-white">{rule.pattern}</span>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-amber-400">≥ {rule.threshold}/100</span>
                    <button
                      type="button"
                      onClick={() => setPathRules(prev => prev.filter((_, i) => i !== idx))}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newPattern}
              onChange={(e) => setNewPattern(e.target.value)}
              placeholder="src/auth/**"
              className="flex-1 bg-white/5 border border-white/10 text-white rounded-xl px-3 py-2 text-xs font-mono"
            />
            <input
              type="number"
              min={1}
              max={100}
              value={newRuleThreshold}
              onChange={(e) => setNewRuleThreshold(Number(e.target.value))}
              className="w-24 bg-white/5 border border-white/10 text-white rounded-xl px-3 py-2 text-xs font-mono"
            />
            <button
              type="button"
              onClick={handleAddRule}
              className="glass px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1 border-white/10 hover:bg-white/5"
            >
              <Plus className="w-3.5 h-3.5" /> Add Rule
            </button>
          </div>
        </div>

        {saveMessage && (
          <div className="text-xs text-emerald-400 font-semibold">{saveMessage}</div>
        )}
      </div>

      {/* Dependency Graph Canvas */}
      <div className="space-y-2">
        <h3 className="font-bold text-sm">Interactive Codebase Dependency Graph</h3>
        {graph?.note && (
          <div className="glass p-4 rounded-xl border border-white/10 text-xs text-slate-400">
            {graph.note}
          </div>
        )}
        <p className="text-xs text-slate-500">Nodes represent unique source files, edges display import declarations.</p>
        <div className="h-[600px] w-full">
          <DependencyGraph graphData={graph} />
        </div>
      </div>
    </div>
  );
}
