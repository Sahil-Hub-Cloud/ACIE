/**
 * Repo rows as the dashboard consumes them (snake_case, UI-ready).
 *
 * - `github_id`: no longer produced — the old mock returned a random number.
 *   Kept as null for the RepoCard prop type; never rendered.
 * - `language`: null in the DB means unknown; surfaced as "Unknown" rather
 *   than a fabricated default.
 * - `last_indexed_at`: DB column is `indexed_at`.
 */

import type { GatePathRule, PlanTier } from '@acie/engine/scoring';
import { parseJsonColumn } from './analysis-contract';
import { normalizePlanTier } from './entitlements';

export type { GatePathRule, PlanTier };

export interface RepoRow {
  id: number;
  owner: string | null;
  name: string | null;
  full_name: string | null;
  url: string | null;
  language: string | null;
  is_monorepo: number | boolean | null;
  monorepo_tool: string | null;
  indexed_at: string | null;
  installation_id: number | null;
  created_by_user_id?: number | null;
  created_at?: string;
  plan_tier?: string | null;
  gate_enabled?: number | boolean | null;
  gate_threshold?: number | null;
  gate_path_rules?: string | null;
}

export interface RepoDto {
  id: number;
  github_id: number | null;
  owner: string;
  name: string;
  full_name: string;
  url: string;
  language: string;
  is_monorepo: boolean;
  monorepo_tool: string | null;
  last_indexed_at: string | null;
  created_at: string;
  plan_tier: PlanTier;
  gate_enabled: boolean;
  gate_threshold: number;
  gate_path_rules: GatePathRule[];
}

export function normalizeGatePathRules(raw: unknown): GatePathRule[] {
  const parsed = parseJsonColumn<unknown[]>(raw, []);
  if (!Array.isArray(parsed)) return [];
  const rules: GatePathRule[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const pattern = typeof rec.pattern === 'string' ? rec.pattern.trim() : '';
    const threshold = Number(rec.threshold);
    if (!pattern || !Number.isFinite(threshold)) continue;
    rules.push({
      pattern,
      threshold: Math.max(1, Math.min(100, Math.round(threshold))),
    });
  }
  return rules;
}

export function mapRepo(row: RepoRow): RepoDto {
  const owner = row.owner ?? '';
  const name = row.name ?? '';
  const rawThreshold = Number(row.gate_threshold);
  const gate_threshold =
    Number.isFinite(rawThreshold) && rawThreshold >= 1 && rawThreshold <= 100
      ? Math.round(rawThreshold)
      : 75;
  return {
    id: Number(row.id),
    github_id: null,
    owner,
    name,
    full_name: row.full_name ?? `${owner}/${name}`,
    url: row.url ?? '',
    language: row.language ?? 'Unknown',
    is_monorepo: Boolean(row.is_monorepo),
    monorepo_tool: row.monorepo_tool ?? null,
    last_indexed_at: row.indexed_at ?? null,
    created_at: row.created_at ?? '',
    plan_tier: normalizePlanTier(row.plan_tier),
    gate_enabled: Boolean(row.gate_enabled),
    gate_threshold,
    gate_path_rules: normalizeGatePathRules(row.gate_path_rules),
  };
}
