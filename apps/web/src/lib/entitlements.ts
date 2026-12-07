import type { PlanTier } from '@acie/engine/scoring';

export interface PlanEntitlements {
  tier: PlanTier;
  repoLimit: number | null; // null = unlimited
  gateModeAllowed: boolean;
  customThresholdsAllowed: boolean;
  brandedComment: boolean;
}

const VALID_TIERS = new Set<PlanTier>(['free', 'hobby', 'team', 'pro', 'enterprise']);

export function normalizePlanTier(raw: unknown): PlanTier {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (VALID_TIERS.has(val as PlanTier)) return val as PlanTier;
  return 'free';
}

export function getEntitlements(tier: PlanTier): PlanEntitlements {
  switch (tier) {
    case 'hobby':
      return {
        tier: 'hobby',
        repoLimit: 3,
        gateModeAllowed: true,
        customThresholdsAllowed: false,
        brandedComment: false,
      };
    case 'team':
    case 'pro':
      return {
        tier,
        repoLimit: 10,
        gateModeAllowed: true,
        customThresholdsAllowed: true,
        brandedComment: false,
      };
    case 'enterprise':
      return {
        tier: 'enterprise',
        repoLimit: null,
        gateModeAllowed: true,
        customThresholdsAllowed: true,
        brandedComment: false,
      };
    case 'free':
    default:
      return {
        tier: 'free',
        repoLimit: 1,
        gateModeAllowed: false,
        customThresholdsAllowed: false,
        brandedComment: true,
      };
  }
}

export function mapMarketplacePlanToTier(planNameOrId: string | number | undefined): PlanTier {
  const s = String(planNameOrId ?? '').toLowerCase();
  if (s.includes('enterprise')) return 'enterprise';
  if (s.includes('team')) return 'team';
  if (s.includes('pro')) return 'pro';
  if (s.includes('hobby') || s.includes('starter')) return 'hobby';
  return 'free';
}
