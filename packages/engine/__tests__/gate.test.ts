import { describe, it, expect } from 'vitest';
import { evaluateGate, computeCalibrationMetrics } from '../src/scoring';

describe('evaluateGate', () => {
  it('stays advisory on the free tier even when gateEnabled is true', () => {
    const result = evaluateGate({
      riskScore: 92,
      changedFiles: ['src/auth/session.ts'],
      planTier: 'free',
      gateEnabled: true,
      gateThreshold: 75,
    });

    expect(result.enforced).toBe(false);
    expect(result.passed).toBe(true);
    expect(result.verdict).toBe('advisory');
  });

  it('blocks on pro tier when score meets or exceeds threshold', () => {
    const blocked = evaluateGate({
      riskScore: 75,
      changedFiles: ['src/utils/date.ts'],
      planTier: 'pro',
      gateEnabled: true,
      gateThreshold: 75,
    });

    expect(blocked.enforced).toBe(true);
    expect(blocked.passed).toBe(false);
    expect(blocked.verdict).toBe('block');

    const passed = evaluateGate({
      riskScore: 74,
      changedFiles: ['src/utils/date.ts'],
      planTier: 'pro',
      gateEnabled: true,
      gateThreshold: 75,
    });

    expect(passed.enforced).toBe(true);
    expect(passed.passed).toBe(true);
    expect(passed.verdict).toBe('pass');
  });

  it('applies strictest matching path rule threshold', () => {
    const result = evaluateGate({
      riskScore: 62,
      changedFiles: ['src/auth/tokens.ts', 'src/ui/button.tsx'],
      planTier: 'pro',
      gateEnabled: true,
      gateThreshold: 75,
      pathRules: [
        { pattern: 'src/ui/**', threshold: 80 },
        { pattern: 'src/auth/**', threshold: 60 },
      ],
    });

    expect(result.effectiveThreshold).toBe(60);
    expect(result.matchedRule).toEqual({ pattern: 'src/auth/**', threshold: 60 });
    expect(result.passed).toBe(false);
    expect(result.verdict).toBe('block');
  });
});

describe('computeCalibrationMetrics', () => {
  it('returns null precision/recall for an empty sample set (never fabricates numbers)', () => {
    const metrics = computeCalibrationMetrics([], 70);
    expect(metrics.sampleSize).toBe(0);
    expect(metrics.precision).toBeNull();
    expect(metrics.recall).toBeNull();
    expect(metrics.f1).toBeNull();
  });

  it('computes confusion matrix, precision, recall, and f1 accurately', () => {
    const metrics = computeCalibrationMetrics(
      [
        { riskScore: 85, outcome: 'incident' },   // TP
        { riskScore: 72, outcome: 'rollback' },   // TP
        { riskScore: 78, outcome: 'clean' },      // FP
        { riskScore: 40, outcome: 'hotfix' },     // FN
        { riskScore: 20, outcome: 'clean' },      // TN
      ],
      70
    );

    expect(metrics.sampleSize).toBe(5);
    expect(metrics.truePositives).toBe(2);
    expect(metrics.falsePositives).toBe(1);
    expect(metrics.falseNegatives).toBe(1);
    expect(metrics.trueNegatives).toBe(1);
    expect(metrics.precision).toBeCloseTo(2 / 3, 3);
    expect(metrics.recall).toBeCloseTo(2 / 3, 3);
    expect(metrics.f1).toBeCloseTo(2 / 3, 3);
  });
});
