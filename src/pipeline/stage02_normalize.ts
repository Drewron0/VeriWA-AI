import { LIMITS } from "../config/thresholds.js";
import { getCatalogs } from "../data/catalogs.js";
import type { NormalizationResult } from "../types/contracts.js";

function isZeroWidthOrInvisible(cp: number): boolean {
  if (cp >= 0x200b && cp <= 0x200f) return true;
  if (cp >= 0x2060 && cp <= 0x2064) return true;
  if (cp === 0xfeff || cp === 0x00ad || cp === 0x034f || cp === 0x061c) return true;
  if (cp === 0x115f || cp === 0x1160 || cp === 0x17b4 || cp === 0x17b5 || cp === 0x180e) return true;
  return false;
}

function isBidiOverride(cp: number): boolean {
  return (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069);
}

function isUnicodeTag(cp: number): boolean {
  return cp >= 0xe0000 && cp <= 0xe007f;
}

function isEmojiLike(cp: number): boolean {
  return (
    (cp >= 0x1f000 && cp <= 0x1faff) ||
    (cp >= 0x2600 && cp <= 0x27bf) ||
    cp === 0xfe0f ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff)
  );
}

function isLatin(cp: number): boolean {
  return (cp >= 0x0041 && cp <= 0x005a) || (cp >= 0x0061 && cp <= 0x007a);
}

function isCyrillic(cp: number): boolean {
  return (cp >= 0x0400 && cp <= 0x052f) || (cp >= 0x1c80 && cp <= 0x1c8f);
}

function isGreek(cp: number): boolean {
  return (cp >= 0x0370 && cp <= 0x03ff) || (cp >= 0x1f00 && cp <= 0x1fff);
}

// Single-pass UTF-16 safe codepoint reader that replaces lone surrogates instead of throwing.
function stripInvisiblePass(input: string): {
  cleaned: string;
  zeroWidthCount: number;
  bidiOverrideCount: number;
  bidiRloDetected: boolean;
  unicodeTagCount: number;
} {
  const parts: string[] = [];
  let zeroWidthCount = 0;
  let bidiOverrideCount = 0;
  let bidiRloDetected = false;
  let unicodeTagCount = 0;

  let prevCp = -1;
  for (let i = 0; i < input.length; ) {
    const unit = input.charCodeAt(i);
    // Replace unpaired surrogates safely.
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) {
        parts.push("\uFFFD");
        i += 1;
        prevCp = 0xfffd;
        continue;
      }
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      parts.push("\uFFFD");
      i += 1;
      prevCp = 0xfffd;
      continue;
    }

    const cp = input.codePointAt(i);
    if (cp === undefined) break;
    const step = cp > 0xffff ? 2 : 1;

    if (isUnicodeTag(cp)) {
      unicodeTagCount += 1;
      i += step;
      continue;
    }
    if (isBidiOverride(cp)) {
      bidiOverrideCount += 1;
      if (cp === 0x202e) bidiRloDetected = true;
      i += step;
      continue;
    }
    if (isZeroWidthOrInvisible(cp)) {
      // Preserve legitimate ZWJ inside emoji sequences (e.g. family emoji).
      const nextCp = i + step < input.length ? input.codePointAt(i + step) : undefined;
      if (cp === 0x200d && isEmojiLike(prevCp) && nextCp !== undefined && isEmojiLike(nextCp)) {
        parts.push("\u200d");
      } else {
        zeroWidthCount += 1;
      }
      i += step;
      continue;
    }

    parts.push(String.fromCodePoint(cp));
    prevCp = cp;
    i += step;
  }

  return {
    cleaned: parts.join(""),
    zeroWidthCount,
    bidiOverrideCount,
    bidiRloDetected,
    unicodeTagCount
  };
}

function stripCombiningSpam(input: string): string {
  // Collapse excessive combining diacritical marks (Zalgo) while preserving normal accents.
  let out = "";
  let markRun = 0;
  for (let i = 0; i < input.length; ) {
    const cp = input.codePointAt(i);
    if (cp === undefined) break;
    const step = cp > 0xffff ? 2 : 1;
    const isCombining = cp >= 0x0300 && cp <= 0x036f;
    if (isCombining) {
      markRun += 1;
      if (markRun <= 2) {
        out += String.fromCodePoint(cp);
      }
    } else {
      markRun = 0;
      out += String.fromCodePoint(cp);
    }
    i += step;
  }
  return out;
}

export function normalizeFilename(rawFilename: string | undefined): {
  normalized: string | null;
  bidiRlo: boolean;
  zeroWidthCount: number;
} {
  if (!rawFilename) {
    return { normalized: null, bidiRlo: false, zeroWidthCount: 0 };
  }
  const pass1 = stripInvisiblePass(rawFilename.slice(0, 512));
  const nfkc = pass1.cleaned.normalize("NFKC");
  const pass2 = stripInvisiblePass(nfkc);
  // Trim trailing dots/spaces that hide dangerous extensions on Windows/chat previews.
  const trimmed = pass2.cleaned.replace(/[\s.]+$/g, "").trim();
  return {
    normalized: trimmed,
    bidiRlo: pass1.bidiRloDetected || pass2.bidiRloDetected,
    zeroWidthCount: pass1.zeroWidthCount + pass2.zeroWidthCount
  };
}

export function normalizeText(
  rawText: string,
  quotedText: string | null = null,
  rawFilename?: string
): NormalizationResult {
  const { confusablesMap } = getCatalogs();

  const combinedRaw = quotedText ? `${rawText}\n${quotedText}` : rawText;
  const wasTruncated = combinedRaw.length > LIMITS.MAX_NORMALIZE_SCAN_CHARS;
  const boundedInput = combinedRaw.slice(0, LIMITS.MAX_NORMALIZE_SCAN_CHARS);

  // Two-pass invisible stripping catches format chars exposed after NFKC decomposition.
  const pass1 = stripInvisiblePass(boundedInput);
  const nfkcStage = pass1.cleaned.normalize("NFKC");
  const pass2 = stripInvisiblePass(nfkcStage);
  const lineNormalized = pass2.cleaned
    .replace(/\r\n|\r|\u2028|\u2029/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const nfkcText = stripCombiningSpam(lineNormalized);

  // Detect mixed-script tokens (Latin + Cyrillic/Greek inside the same token).
  const mixedScriptTokens: string[] = [];
  const tokens = nfkcText.split(/[\s<>"'()[\]{}]+/);
  for (const token of tokens) {
    if (token.length < 2) continue;
    let hasLat = false;
    let hasCyr = false;
    let hasGrk = false;
    for (let i = 0; i < token.length; ) {
      const cp = token.codePointAt(i);
      if (cp === undefined) break;
      if (isLatin(cp)) hasLat = true;
      else if (isCyrillic(cp)) hasCyr = true;
      else if (isGreek(cp)) hasGrk = true;
      i += cp > 0xffff ? 2 : 1;
    }
    if (hasLat && (hasCyr || hasGrk)) {
      if (mixedScriptTokens.length < 15 && !mixedScriptTokens.includes(token)) {
        mixedScriptTokens.push(token.slice(0, 120));
      }
    }
  }

  // Build UTS #39 skeleton for matching homoglyphs, OTP keywords, and brand spoofing.
  const skeletonParts: string[] = [];
  let confusableHits = 0;
  for (let i = 0; i < nfkcText.length; ) {
    const cp = nfkcText.codePointAt(i);
    if (cp === undefined) break;
    const ch = String.fromCodePoint(cp);
    const mapped = confusablesMap.get(ch);
    if (mapped !== undefined) {
      skeletonParts.push(mapped);
      confusableHits += 1;
    } else {
      skeletonParts.push(ch);
    }
    i += cp > 0xffff ? 2 : 1;
  }
  const skeletonText = skeletonParts.join("").normalize("NFKC");

  const fileInfo = normalizeFilename(rawFilename);

  return {
    rawMaskedForDisplay: nfkcText.slice(0, 2000),
    nfkcText,
    skeletonText,
    filenameNormalized: fileInfo.normalized,
    filenameBidiRlo: fileInfo.bidiRlo,
    detectedAnomalies: {
      zeroWidthCount: pass1.zeroWidthCount + pass2.zeroWidthCount + fileInfo.zeroWidthCount,
      bidiOverrideCount: pass1.bidiOverrideCount + pass2.bidiOverrideCount + (fileInfo.bidiRlo ? 1 : 0),
      bidiRloDetected: pass1.bidiRloDetected || pass2.bidiRloDetected || fileInfo.bidiRlo,
      mixedScriptTokens,
      confusableHits,
      unicodeTagCount: pass1.unicodeTagCount + pass2.unicodeTagCount,
      wasTruncated
    }
  };
}
