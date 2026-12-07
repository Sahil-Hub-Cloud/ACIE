export type OutcomeKind = 'clean' | 'ci_failed' | 'rollback' | 'incident' | 'hotfix';

export interface CalibrationSample {
  riskScore: number;
  outcome: OutcomeKind;
}

export interface CalibrationMetrics {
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

export function isFailureOutcome(kind: OutcomeKind): boolean {
  return kind !== 'clean';
}

export function computeCalibrationMetrics(
  samples: CalibrationSample[],
  threshold = 70
): CalibrationMetrics {
  const safeThreshold = Math.max(1, Math.min(100, Math.round(threshold)));
  let truePositives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;
  let trueNegatives = 0;
  let incidentCount = 0;
  let cleanCount = 0;

  for (const sample of samples) {
    const predictedRisky = sample.riskScore >= safeThreshold;
    const actualFailure = isFailureOutcome(sample.outcome);
    if (actualFailure) incidentCount++;
    else cleanCount++;

    if (predictedRisky && actualFailure) truePositives++;
    else if (predictedRisky && !actualFailure) falsePositives++;
    else if (!predictedRisky && actualFailure) falseNegatives++;
    else trueNegatives++;
  }

  const precision =
    truePositives + falsePositives > 0
      ? Number((truePositives / (truePositives + falsePositives)).toFixed(4))
      : null;
  const recall =
    truePositives + falseNegatives > 0
      ? Number((truePositives / (truePositives + falseNegatives)).toFixed(4))
      : null;
  const f1 =
    precision !== null && recall !== null && precision + recall > 0
      ? Number(((2 * precision * recall) / (precision + recall)).toFixed(4))
      : null;

  return {
    threshold: safeThreshold,
    sampleSize: samples.length,
    incidentCount,
    cleanCount,
    truePositives,
    falsePositives,
    falseNegatives,
    trueNegatives,
    precision,
    recall,
    f1,
  };
}
