import type { EvalSample } from "../types/contracts.js";
import type { SystemPrediction } from "./baselines.js";
import { computeBinaryMetrics } from "./metrics.js";

export interface BootstrapInterval {
  meanDiff: number;
  ciLow: number;
  ciHigh: number;
  iterations: number;
  seed: number;
}

export interface PairedBootstrapComparison {
  macroF1Diff: BootstrapInterval;
  recallDiff: BootstrapInterval;
  fprDiff: BootstrapInterval;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10000) / 10000;
}

function summarize(diffs: number[], iterations: number, seed: number): BootstrapInterval {
  if (diffs.length === 0) {
    return { meanDiff: 0, ciLow: 0, ciHigh: 0, iterations, seed };
  }
  const sorted = [...diffs].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const loIdx = Math.max(0, Math.floor(sorted.length * 0.025));
  const hiIdx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.975));
  return {
    meanDiff: round4(sum / sorted.length),
    ciLow: round4(sorted[loIdx] ?? 0),
    ciHigh: round4(sorted[hiIdx] ?? 0),
    iterations,
    seed
  };
}

// Deterministic paired bootstrap over identical sample indices (VeriWA - Baseline).
export function computePairedBootstrap(
  samples: readonly EvalSample[],
  veriwaPreds: readonly SystemPrediction[],
  baselinePreds: readonly SystemPrediction[],
  options?: { iterations?: number; seed?: number; clusterByTemplate?: boolean }
): PairedBootstrapComparison {
  const iterations = options?.iterations ?? 10_000;
  const seed = options?.seed ?? 20261216;
  const rng = mulberry32(seed);
  const indexGroups = new Map<string, number[]>();
  samples.forEach((s, i) => {
    const key = options?.clusterByTemplate ? s.templateGroupId : String(i);
    if (!indexGroups.has(key)) indexGroups.set(key, []);
    indexGroups.get(key)!.push(i);
  });
  const groups = Array.from(indexGroups.values());

  const macroDiffs: number[] = [];
  const recallDiffs: number[] = [];
  const fprDiffs: number[] = [];

  for (let b = 0; b < iterations; b += 1) {
    const resSamples: EvalSample[] = [];
    const resVeriwa: SystemPrediction[] = [];
    const resBase: SystemPrediction[] = [];

    for (let i = 0; i < groups.length; i++) {
      const draw = groups[Math.floor(rng() * groups.length)]!;
      for (const idx of draw) {
        resSamples.push(samples[idx]!);
        resVeriwa.push(veriwaPreds[idx]!);
        resBase.push(baselinePreds[idx]!);
      }
    }

    const mv = computeBinaryMetrics(resSamples, resVeriwa);
    const mb = computeBinaryMetrics(resSamples, resBase);
    macroDiffs.push(mv.macroF1 - mb.macroF1);
    recallDiffs.push(mv.recall - mb.recall);
    fprDiffs.push(mv.fpr - mb.fpr);
  }

  return {
    macroF1Diff: summarize(macroDiffs, iterations, seed),
    recallDiff: summarize(recallDiffs, iterations, seed),
    fprDiff: summarize(fprDiffs, iterations, seed)
  };
}
