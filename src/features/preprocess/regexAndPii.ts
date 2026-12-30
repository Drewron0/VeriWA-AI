const URL_SPAN_REGEX = /https?:\/\/[^\s<>"{}|\\^`]+/gi;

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


// hide sensitive personal data such as email, phone number, OTP, NIK
export function maskPii(normalizedText: string): string {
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

  return sanitizedText;
}
