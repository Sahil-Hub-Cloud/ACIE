export type PlanTier = 'free' | 'hobby' | 'team' | 'pro' | 'enterprise';
export type GateVerdict = 'advisory' | 'pass' | 'block';

export interface GatePathRule {
  pattern: string;
  threshold: number;
}

export interface GateEvaluationInput {
  riskScore: number;
  changedFiles: string[];
  planTier?: PlanTier;
  gateEnabled?: boolean;
  gateThreshold?: number;
  pathRules?: GatePathRule[];
}

export interface GateEvaluationResult {
  enforced: boolean;
  passed: boolean;
  verdict: GateVerdict;
  effectiveThreshold: number;
  matchedRule: GatePathRule | null;
  reason: string;
}

function globToRegex(pattern: string): RegExp {
  const anchored = pattern.startsWith('/');
  let normalized = anchored ? pattern.slice(1) : pattern;
  if (normalized.endsWith('/')) normalized += '**';

  const escaped = normalized
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::GLOBSTAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/::GLOBSTAR::/g, '.*');

  const prefix = anchored || normalized.includes('/') ? '^' : '(^|.*/)';
  return new RegExp(`${prefix}${escaped}$`);
}

export function clampThreshold(value: number | undefined, fallback = 75): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(100, Math.round(value)));
}

export function evaluateGate(input: GateEvaluationInput): GateEvaluationResult {
  const planTier: PlanTier = input.planTier ?? 'free';
  const baseThreshold = clampThreshold(input.gateThreshold, 75);
  const rules = Array.isArray(input.pathRules) ? input.pathRules : [];

  let effectiveThreshold = baseThreshold;
  let matchedRule: GatePathRule | null = null;

  for (const rule of rules) {
    if (!rule || typeof rule.pattern !== 'string' || !rule.pattern.trim()) continue;
    const ruleThreshold = clampThreshold(rule.threshold, baseThreshold);
    let regex: RegExp;
    try {
      regex = globToRegex(rule.pattern.trim());
    } catch {
      continue;
    }
    if (input.changedFiles.some(file => regex.test(file))) {
      if (matchedRule === null || ruleThreshold < effectiveThreshold) {
        effectiveThreshold = ruleThreshold;
        matchedRule = { pattern: rule.pattern.trim(), threshold: ruleThreshold };
      }
    }
  }

  const enforced = Boolean(input.gateEnabled && planTier !== 'free');
  if (!enforced) {
    const reason =
      input.gateEnabled && planTier === 'free'
        ? `Advisory mode: merge gating requires Pro or Enterprise plan (threshold ${effectiveThreshold}/100).`
        : `Advisory mode: merge gate is disabled (threshold ${effectiveThreshold}/100).`;
    return {
      enforced: false,
      passed: true,
      verdict: 'advisory',
      effectiveThreshold,
      matchedRule,
      reason,
    };
  }

  const passed = input.riskScore < effectiveThreshold;
  const ruleSuffix = matchedRule ? ` (matched rule \`${matchedRule.pattern}\`)` : '';
  const reason = passed
    ? `Gate passed: risk score ${input.riskScore}/100 is below threshold ${effectiveThreshold}/100${ruleSuffix}.`
    : `Gate blocked: risk score ${input.riskScore}/100 meets or exceeds threshold ${effectiveThreshold}/100${ruleSuffix}.`;

  return {
    enforced: true,
    passed,
    verdict: passed ? 'pass' : 'block',
    effectiveThreshold,
    matchedRule,
    reason,
  };
}
