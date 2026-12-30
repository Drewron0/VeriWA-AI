import { CONFUSABLES_MAP } from "./catalogs.js";
import type { TechnicalFlag } from "./preprocess.types.js";

export interface NormalizedTextResult {
  readonly normalizedText: string;
  readonly skeletonText: string;
  readonly flags: TechnicalFlag[];
  readonly evidence: string[];
}

const FORMAT_CHAR_REGEX = /\p{Cf}/gu;
const SUSPICIOUS_CF_REGEX =
  /[\u200B\u200C\u200D\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00AD\u{E0000}-\u{E007F}]/u;
const PUNYCODE_REGEX = /(?:^|[\s/.@])xn--[a-z0-9-]+/i;
const LATIN_REGEX = /\p{Script=Latin}/u;
const CYRILLIC_REGEX = /\p{Script=Cyrillic}/u;
const GREEK_REGEX = /\p{Script=Greek}/u;

export function toConfusableSkeleton(input: string): string {
  let out = "";
  for (const ch of input) {
    out += CONFUSABLES_MAP[ch] ?? ch;
  }
  return out;
}

export function hasMixedScriptsInToken(token: string): boolean {
  let scriptCount = 0;
  if (LATIN_REGEX.test(token)) scriptCount += 1;
  if (CYRILLIC_REGEX.test(token)) scriptCount += 1;
  if (GREEK_REGEX.test(token)) scriptCount += 1;
  return scriptCount >= 2;
}

export function normalizeText(rawText: string): NormalizedTextResult {
  const flags: TechnicalFlag[] = [];
  const evidence: string[] = [];

  if (SUSPICIOUS_CF_REGEX.test(rawText)) {
    flags.push("text_obfuscated");
    evidence.push("Invisible or BiDi format characters detected in text");
  }

  // Strip all Unicode format chars (\p{Cf}) before NFKC folding.
  const stripped = rawText.replace(FORMAT_CHAR_REGEX, "");
  const normalizedText = stripped.normalize("NFKC");

  if (PUNYCODE_REGEX.test(normalizedText)) {
    flags.push("text_obfuscated");
    evidence.push("Punycode (xn--) label detected in text");
  }

  const tokens = normalizedText.split(/[\s/?&#=,:;()[\]{}<>"']+/);
  for (const token of tokens) {
    if (token.length > 0 && hasMixedScriptsInToken(token)) {
      flags.push("text_obfuscated");
      evidence.push("Mixed-script homoglyph characters detected inside a single token");
      break;
    }
  }

  const skeletonText = toConfusableSkeleton(normalizedText);

  return { normalizedText, skeletonText, flags, evidence };
}
