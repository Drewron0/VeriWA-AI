// Targeted invisible/BiDi stripping that preserves \u200D (ZWJ) so compound emojis stay intact.
const INVISIBLE_CHAR_REGEX = /[\u00AD\u200B\u200C\u202A-\u202E\u2060-\u206F\uFEFF]/g;

export function normalizeText(rawText: string): string {
  return rawText
  .replace(INVISIBLE_CHAR_REGEX, "")  // Remove hidden obfuscation characters (e.g., zero-width spaces, soft hyphens, bidi overrides)
  .normalize("NFKC")  // Convert styled, ligature, and fullwidth Unicode variants (e.g., "ｈｔｔｐｓ", "𝐎𝐓𝐏") into canonical plain characters
  .replace(/\s+/g, " ")  // Collapse consecutive whitespace (spaces, tabs, and line breaks) into a single space
  .trim();
}
