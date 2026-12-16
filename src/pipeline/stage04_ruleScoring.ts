import { FLAG_RULES, LIMITS } from "../config/thresholds.js";
import type { FileInspectionResult, RuleScoreResult, TechnicalFlag, UrlAndRegexResult } from "../types/contracts.js";

// Deduplicate flags and enforce hardBlock invariant so repeated phrases never overflow ruleFloor.
export function scoreRules(
  fileResult: FileInspectionResult | null,
  urlResult: UrlAndRegexResult | null
): RuleScoreResult {
  const combined: TechnicalFlag[] = [
    ...(fileResult?.flags ?? []),
    ...(urlResult?.flags ?? [])
  ];

  const occurrenceCounts = new Map<string, number>();
  const dedupedFlags: TechnicalFlag[] = [];
  let sumWeight = 0;
  let hasHardBlockTrigger = false;

  for (const flag of combined) {
    const rule = FLAG_RULES[flag.code];
    const maxOcc = rule?.maxOccurrences ?? 1;
    const seen = occurrenceCounts.get(flag.code) ?? 0;
    if (seen >= maxOcc) continue;

    occurrenceCounts.set(flag.code, seen + 1);
    dedupedFlags.push(flag);
    sumWeight += Math.max(0, flag.weight);
    if (flag.hardBlock) {
      hasHardBlockTrigger = true;
    }
  }

  const rawScore = hasHardBlockTrigger ? Math.max(LIMITS.HARD_BLOCK_FLOOR, sumWeight) : sumWeight;
  const ruleFloor = Math.max(0, Math.min(100, Math.round(rawScore)));

  return {
    technicalFlags: dedupedFlags,
    ruleFloor,
    hasHardBlockTrigger,
    degradedDependencies: Array.from(new Set(urlResult?.degradedDependencies ?? []))
  };
}
