// Targeted invisible/BiDi stripping that preserves \u200D (ZWJ) so compound emojis stay intact.
const INVISIBLE_CHAR_REGEX = /[\u00AD\u200B\u200C\u202A-\u202E\u2060-\u206F\uFEFF]/g;

export function normalizeText(rawText: string): string {
  return rawText
    .replace(INVISIBLE_CHAR_REGEX, "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}
