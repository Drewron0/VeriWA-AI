import type { TechnicalFlag } from "./preprocess.types.js";

const FLAG_TIER_SCORES: Readonly<Record<TechnicalFlag, number>> = Object.freeze({
  malwarebazaar_match: 85,
  double_extension_exec: 85,
  magic_bytes_mismatch: 85,
  safe_browsing_match: 85,
  plain_executable: 50,
  typosquat_domain: 50,
  text_obfuscated: 0,
  suspicious_tld: 0,
  shortlink_resolved: 0,
  otp_pin_mention: 0
});

export interface RuleScoreResult {
  readonly technicalFlags: TechnicalFlag[];
  readonly ruleFloor: number;
  readonly hardBlock: boolean;
}

export function scoreRules(rawFlags: readonly TechnicalFlag[]): RuleScoreResult {
  const deduped = Array.from(new Set(rawFlags));
  let ruleFloor = 0;

  for (const flag of deduped) {
    const tierScore = FLAG_TIER_SCORES[flag];
    if (tierScore > ruleFloor) {
      ruleFloor = tierScore;
    }
  }

  return {
    technicalFlags: deduped,
    ruleFloor,
    hardBlock: ruleFloor >= 85
  };
}
