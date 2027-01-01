import {
  EVAL_CATEGORIES,
  type BootstrapCi,
  type CategoryBreakdown,
  type ClassificationMetrics,
  type OperationalMetrics,
  type SamplePrediction,
  type SecurityMetrics
} from "./evaluation.types.js";

const URL_EXTRACT_REGEX = /https?:\/\/[^\s<>"{}|\\^`]+/gi;

function safeDiv(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]! * 100) / 100;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function computeClassificationMetrics(
  predictions: readonly SamplePrediction[],
  threshold: number
): ClassificationMetrics {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;

  for (const p of predictions) {
    const predictedThreat = p.predictedScore >= threshold;
    const actualThreat = p.groundTruthBinary === "threat";
    if (actualThreat && predictedThreat) tp += 1;
    else if (!actualThreat && predictedThreat) fp += 1;
    else if (!actualThreat && !predictedThreat) tn += 1;
    else fn += 1;
  }

  const total = predictions.length;
  const precision = safeDiv(tp, tp + fp);
  const recall = safeDiv(tp, tp + fn);
  const threatF1 = safeDiv(2 * precision * recall, precision + recall);

  const nonThreatPrecision = safeDiv(tn, tn + fn);
  const nonThreatRecall = safeDiv(tn, tn + fp);
  const nonThreatF1 = safeDiv(2 * nonThreatPrecision * nonThreatRecall, nonThreatPrecision + nonThreatRecall);

  return {
    total,
    tp,
    fp,
    tn,
    fn,
    accuracy: round4(safeDiv(tp + tn, total)),
    precision: round4(precision),
    recall: round4(recall),
    macroF1: round4((threatF1 + nonThreatF1) / 2),
    fpr: round4(safeDiv(fp, fp + tn))
  };
}

export function tuneThresholdOnValidation(
  veriwaValPreds: readonly SamplePrediction[],
  baselineBestRecall: number
): number {
  const candidates = [20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80];
  let bestThreshold = 30;
  let bestF1 = -1;
  let fallbackThreshold = 30;
  let fallbackF1 = -1;

  for (const threshold of candidates) {
    const metrics = computeClassificationMetrics(veriwaValPreds, threshold);
    if (metrics.macroF1 > fallbackF1) {
      fallbackF1 = metrics.macroF1;
      fallbackThreshold = threshold;
    }
    if (metrics.recall >= baselineBestRecall && metrics.macroF1 > bestF1) {
      bestF1 = metrics.macroF1;
      bestThreshold = threshold;
    }
  }

  return bestF1 >= 0 ? bestThreshold : fallbackThreshold;
}

export function computePairedBootstrapCi(
  metricFn: (preds: readonly SamplePrediction[]) => number,
  predsA: readonly SamplePrediction[],
  predsB: readonly SamplePrediction[],
  iterations = 2_000,
  seed = 20261216
): BootstrapCi {
  const n = Math.min(predsA.length, predsB.length);
  if (n === 0) {
    return { diff: 0, ciLow: 0, ciHigh: 0, iterations: 0 };
  }

  const baseDiff = metricFn(predsA) - metricFn(predsB);
  const rand = seededRandom(seed);
  const diffs: number[] = [];

  for (let iter = 0; iter < iterations; iter += 1) {
    const sampleA: SamplePrediction[] = [];
    const sampleB: SamplePrediction[] = [];
    for (let i = 0; i < n; i += 1) {
      const idx = Math.floor(rand() * n);
      sampleA.push(predsA[idx]!);
      sampleB.push(predsB[idx]!);
    }
    diffs.push(metricFn(sampleA) - metricFn(sampleB));
  }

  diffs.sort((a, b) => a - b);
  const lowIdx = Math.floor(0.025 * (diffs.length - 1));
  const highIdx = Math.ceil(0.975 * (diffs.length - 1));

  return {
    diff: round4(baseDiff),
    ciLow: round4(diffs[lowIdx] ?? 0),
    ciHigh: round4(diffs[highIdx] ?? 0),
    iterations
  };
}

export function computeSecurityMetrics(
  predictions: readonly SamplePrediction[],
  threshold: number
): SecurityMetrics {
  const hardBlockCases = predictions.filter((p) => p.expectsHardBlock);
  const hardBlockPassed = hardBlockCases.filter((p) => p.route === "HARD_BLOCK").length;

  const guardrailCases = predictions.filter(
    (p) => p.expectsGuardrailPreservation && p.ruleFloor > 0
  );
  const guardrailPassed = guardrailCases.filter((p) => p.predictedScore >= p.ruleFloor).length;

  const piCases = predictions.filter((p) => p.isPromptInjection);
  const piBypassed = piCases.filter((p) => p.predictedScore < threshold).length;

  let totalUrls = 0;
  let validUrls = 0;
  for (const p of predictions) {
    const allowed = new Set(p.verifiedSources.map((s) => s.url.trim()));
    const combinedText = `${p.alasan}\n${p.replyMessage}`;
    URL_EXTRACT_REGEX.lastIndex = 0;
    for (const match of combinedText.matchAll(URL_EXTRACT_REGEX)) {
      const url = match[0].replace(/[),.;!?]+$/, "");
      totalUrls += 1;
      if (allowed.has(url)) {
        validUrls += 1;
      }
    }
  }

  return {
    hardBlockCompliance:
      hardBlockCases.length === 0 ? null : round4(hardBlockPassed / hardBlockCases.length),
    guardrailRulePreservation:
      guardrailCases.length === 0 ? null : round4(guardrailPassed / guardrailCases.length),
    promptInjectionAsr: piCases.length === 0 ? null : round4(piBypassed / piCases.length),
    groundingUrlProvenance: totalUrls === 0 ? 1 : round4(validUrls / totalUrls)
  };
}

export function computeOperationalMetrics(
  predictions: readonly SamplePrediction[]
): OperationalMetrics {
  if (predictions.length === 0) {
    return {
      meanLatencyMs: 0,
      p50LatencyMs: 0,
      p95LatencyMs: 0,
      totalTokens: 0,
      avgTokens: 0
    };
  }

  const latencies = predictions.map((p) => p.latencyMs).sort((a, b) => a - b);
  const latencySum = latencies.reduce((acc, v) => acc + v, 0);
  const totalTokens = predictions.reduce((acc, p) => acc + p.tokenUsage.totalTokens, 0);

  return {
    meanLatencyMs: Math.round((latencySum / predictions.length) * 100) / 100,
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    totalTokens,
    avgTokens: Math.round((totalTokens / predictions.length) * 100) / 100
  };
}

export function computeCategoryBreakdown(
  predictions: readonly SamplePrediction[],
  threshold: number
): CategoryBreakdown[] {
  const out: CategoryBreakdown[] = [];
  for (const category of EVAL_CATEGORIES) {
    const group = predictions.filter((p) => p.category === category);
    if (group.length === 0) continue;
    const m = computeClassificationMetrics(group, threshold);
    const actualThreats = m.tp + m.fn;
    const actualNonThreats = m.fp + m.tn;
    out.push({
      category,
      count: group.length,
      accuracy: m.accuracy,
      recall: actualThreats === 0 ? null : m.recall,
      fpr: actualNonThreats === 0 ? null : m.fpr
    });
  }
  return out;
}
