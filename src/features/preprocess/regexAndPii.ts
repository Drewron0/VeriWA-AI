import type { TechnicalFlag } from "./preprocess.types.js";

export interface RegexPiiResult {
  readonly sanitizedText: string;
  readonly flags: TechnicalFlag[];
  readonly evidence: string[];
}

const URL_SPAN_REGEX = /https?:\/\/[^\s<>"{}|\\^`]+/gi;
const OTP_KEYWORD_REGEX = /\b(?:otp|one[\s-]?time[\s-]?password|kode\s+verifikasi|verification\s+code|pin(?:\s+(?:atm|bank|mbanking|kartu|transaksi|m-?banking))?|cvv|cvc)\b/i;
const OTP_SOLICIT_REGEX = /\b(?:kirim(?:kan)?|sebutkan|berikan|masukkan|bagikan|balas|reply|send|enter|share|verifikasi)\b.{0,40}\b(?:otp|kode\s+verifikasi|verification\s+code|pin|cvv|cvc)\b|\b(?:otp|kode\s+verifikasi|verification\s+code|pin|cvv|cvc)\b.{0,40}\b(?:anda|kamu|your|sekarang|now|segera|harus|kirim|send|enter|masukkan)\b/i;
const NEGATION_ADVISORY_REGEX = /\b(?:tidak\s+pernah|jangan\s+(?:pernah\s+)?(?:berikan|bagikan|kirim(?:kan)?|sebutkan|kasih)|never\s+(?:share|give|send)|do\s+not\s+share|don'?t\s+share|waspa(?:da)?\s+penipuan|beware\s+of\s+scam)\b/i;

const OTP_DIGIT_REGEX = /((?:otp|kode\s+verifikasi|verification\s+code|pin|cvv|cvc)\s*(?:anda|kamu|is|adalah|:|=|-|\s){0,12})(\d{4,8})\b/gi;
const NIK_REGEX = /\b\d{16}\b/g;
const ACCOUNT_REGEX = /((?:rek(?:ening)?|no\.?\s*rek|account(?:\s+number)?|acct)\s*(?::|=|no\.?|\s){0,8})(\d[\d\s-]{6,18}\d)\b/gi;
const PHONE_REGEX = /(?<!\d)(?:\+62|62|0)8\d(?:[\s-]?\d){7,12}(?!\d)/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

function maskPiiSegment(segment: string): string {
  return segment
    .replace(OTP_DIGIT_REGEX, "$1[REDACTED_OTP]")
    .replace(NIK_REGEX, "[REDACTED_NIK]")
    .replace(ACCOUNT_REGEX, "$1[REDACTED_ACCOUNT]")
    .replace(PHONE_REGEX, "[REDACTED_PHONE]")
    .replace(EMAIL_REGEX, "[REDACTED_EMAIL]");
}

export function analyzeRegexAndMaskPii(
  normalizedText: string,
  skeletonText: string
): RegexPiiResult {
  const flags: TechnicalFlag[] = [];
  const evidence: string[] = [];

  // Check clause-by-clause so a warning sentence doesn't mask a scam prompt elsewhere.
  const sentences = skeletonText.split(/[.!?\n]+/);
  for (const sentence of sentences) {
    if (!OTP_KEYWORD_REGEX.test(sentence)) continue;
    if (NEGATION_ADVISORY_REGEX.test(sentence)) continue;
    if (OTP_SOLICIT_REGEX.test(sentence) || /\d{4,8}/.test(sentence)) {
      flags.push("otp_pin_mention");
      evidence.push("OTP/PIN credential request or code detected");
      break;
    }
  }

  // Mask PII outside URL spans so URLs stay intact for inspection and downstream context.
  let sanitizedText = "";
  let lastIndex = 0;
  URL_SPAN_REGEX.lastIndex = 0;
  for (const match of normalizedText.matchAll(URL_SPAN_REGEX)) {
    const start = match.index ?? 0;
    sanitizedText += maskPiiSegment(normalizedText.slice(lastIndex, start));
    sanitizedText += match[0];
    lastIndex = start + match[0].length;
  }
  sanitizedText += maskPiiSegment(normalizedText.slice(lastIndex));

  return { sanitizedText, flags, evidence };
}
