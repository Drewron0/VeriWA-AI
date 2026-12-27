import type { EvalSample, VerdictStatus } from "../types/contracts.js";
import type { SystemPrediction } from "./baselines.js";
import { computeBinaryMetrics } from "./metrics.js";
import { DEFAULT_THRESHOLDS } from "../config/thresholds.js";

const safe = "Tidak ditemukan indikasi";

export function classify(p: SystemPrediction, low: number, high: number): VerdictStatus {
  if (p.predictedScore < low || (p.localFloor !== undefined && p.localFloor < low)) return safe;
  return p.predictedScore >= high ? "Berbahaya" : "Mencurigakan";
}

export function threeClassF1(samples: EvalSample[], labels: VerdictStatus[]) {
  return [safe, "Mencurigakan", "Berbahaya"].reduce((sum, label) => {
    let hits = 0, count = 0;
    samples.forEach((s, i) => {
      if (s.groundTruthLabel === label) count++;
      if (labels[i] === label) count++;
      if (s.groundTruthLabel === label && labels[i] === label) hits++;
    });
    return sum + (count ? 2 * hits / count : 0);
  }, 0) / 3;
}

// Rank binary detection first. The three-way metric distinguishes warning from danger.
export function calibrate(samples: EvalSample[], preds: SystemPrediction[], minRecall = 0, maxDanger = 100, maxWarning = 99) {
  if (preds.length !== samples.length || samples.some((s, i) => preds[i]?.sampleId !== s.id)) {
    throw new Error("Validation predictions do not match samples");
  }
  let best: { low: number; high: number; macroF1: number; recall: number; fpr: number; macroF1Three: number; distance: number } | undefined;
  for (let low = 1; low < maxDanger && low <= maxWarning; low++) {
    const binary = preds.map(p => ({ ...p, predictedBinary: classify(p, low, 100) === safe ? "non_threat" as const : "threat" as const }));
    const { macroF1, recall, fpr } = computeBinaryMetrics(samples, binary);
    if (recall < minRecall) continue;
    for (let high = low + 1; high <= maxDanger; high++) {
      const macroF1Three = threeClassF1(samples, preds.map(p => classify(p, low, high)));
      const distance = Math.abs(low - DEFAULT_THRESHOLDS.suspiciousThreshold) + Math.abs(high - DEFAULT_THRESHOLDS.dangerousThreshold);
      const delta = !best ? 1 : macroF1 - best.macroF1 || recall - best.recall || best.fpr - fpr ||
        macroF1Three - best.macroF1Three || best.distance - distance;
      if (delta > 0) best = { low, high, macroF1, recall, fpr, macroF1Three, distance };
    }
  }
  if (!best) throw new Error("No validation threshold meets minimum recall " + minRecall);
  return best;
}
