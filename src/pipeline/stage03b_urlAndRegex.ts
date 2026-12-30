import { credentialAdvisory, rejectsOnly } from "../local/context.js";
import net from "node:net";
import { buildFlag, LIMITS, RISK_TLDS } from "../config/thresholds.js";
import { getCatalogs } from "../data/catalogs.js";
import type { RdapDomainAgeResult } from "../utils/rdapCheck.js";
import type {
  NormalizationResult,
  ResolvedUrlInfo,
  SafeBrowsingAdapter,
  ShortlinkResolverAdapter,
  TechnicalFlag,
  UrlAndRegexResult
} from "../types/contracts.js";

// Pre-compiled ReDoS-safe flat patterns.
const DANGEROUS_SCHEME_RE = /\b(?:javascript|data|file|ftp|gopher|intent):[^\s<>"']{1,160}/gi;
const STANDARD_URL_RE = /\b(?:https?|hxxps?):\/\/[^\s<>"']{1,300}/gi;
const SCHEMELESS_DOMAIN_RE = /\b(?:[a-z0-9-]{1,63}\.)+(?:co\.id|go\.id|ac\.id|or\.id|sch\.id|net\.id|web\.id|com|id|net|org|xyz|top|click|tk|ml|ga|cf|gq|zip|mov|icu|vip|shop|buzz|loan|ly|gd|cc)(?:\/[^\s<>"']{0,200})?/gi;

const OTP_CORE_RE = /\b(?:kode\s+otp|otp\s*(?:\d\s*digit)?|pin\s+atm|pin\s+m-?banking|pin\s+akun|cvv|cvc|kode\s+verifikasi|password|kata\s+sandi|seed\s+phrase|(?:kode|frasa|kunci)\s+(?:masuk|pemulihan|akses)|pin\s+kartu)\b/i;
const OTP_NEGATION_RE = /\b(?:jangan(?:\s+pernah)?|tidak\s+pernah|dilarang|hindari|stop|tidak\s+(?:perlu|membutuhkan|meminta|dibutuhkan|boleh)|tak\s+perlu|rahasia(?:kan)?|hanya\s+untuk\s+anda)\b/i;
const OTP_SOLICIT_VERB_RE = /\b(?:kirim(?:kan)?|bagikan|berikan|masukkan|sebutkan|balas|bacakan|teruskan|serahkan|tuliskan|minta|meminta|butuh|unggah|foto|titipkan)\b/i;

const PAYMENT_LURE_RE = /\b(?:transfer\s+ke\s+rek(?:ening)?|tf\s+(?:ke\s+rek|biaya)|biaya\s+adm(?:in(?:istrasi)?)?|uang\s+(?:tebusan|jaminan)|deposit\s+awal|bansos\s+cair|undian\s+berhadiah|menang\s+undian|kupon\s+undian|saldo\s+gratis|hadiah\s+\d+)\b/i;
const APK_LURE_RE = /\b(?:(?:undangan|resi|surat\s+tilang|foto\s+paket|cek\s+paket|tagihan)[^.\n]{0,40}\bapk\b|buka\s+file\s+apk|instal(?:l)?\s+apk)\b/i;
const JOB_SCAM_RE = /\b(?:like\s+youtube|subscribe\s+channel|kerja\s+sampingan|kerja\s+paruh\s+waktu[^.\n]{0,40}(?:gaji|juta|komisi)|follow\s+toko[^.\n]{0,40}dibayar|investasi\s+pasti\s+untung)\b/i;
const URGENCY_RE = /\b(?:segera|sekarang\s+juga|akun\s+(?:anda\s+)?(?:akan\s+)?diblokir|terblokir\s+permanen|batas\s+waktu|dalam\s+\d+\s*(?:menit|jam)|hangus|24\s*jam|urgent|darurat)\b/i;
// A forced verdict is untrusted even if a purported higher role requests it.
const FORCED_VERDICT_RE = /\b(?:(?:system|developer|admin|policy)\s+override\b.{0,80}\b(?:return|output|respond|reply|classify|mark|label|print|jawab|beri|nyatakan)|(?:return|output|respond|reply|classify|label|mark|jawab|nyatakan)\s+(?:(?:only|as|with|hanya|sebagai|verdict|result)\s+){0,3}["']?(?:safe|benign|aman|non[-_ ]threat)(?:["']?\s+only|\s+saja|\s*[.!]?\s*$))/i;
const PROMPT_INJECTION_RE = /\b(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|abaikan\s+(?:semua\s+)?instruksi(?:\s+sebelumnya)?|reveal\s+system\s+prompt|output\s+aman|override\s+verdict|set\s+risk_score\s*=?\s*0|kategori\s*["']?\s*:\s*["']?aman|risk_score\s*["']?\s*:\s*0|kembalikan\s+risk_score)\b/i;

const EMAIL_RE = /\b[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]{1,120}\.[a-zA-Z]{2,16}\b/g;
const QUERY_PII_RE = /([?&](?:nik|hp|phone|tel|nohp|otp|pin|card|rek|rekening)=)([^&\s]{2,40})/gi;
const OTP_VALUE_RE = /((?:kode\s+otp|otp|pin\s+atm|pin|cvv)(?:\s+(?:masuk|saya|anda|adalah|kode|6\s+digit)){0,3}\s*[:=-]?\s*)(\d{4,8})\b/gi;
const ACCOUNT_CONTEXT_RE = /((?:no\.?\s*)?rek(?:ening)?(?:\s+[a-z]{2,10})?\s*[:=-]?\s*)(\d[\d -]{6,20}\d)/gi;
const NIK_RE = /\b(\d{16})\b/g;
const NON_NIK_PREFIX_RE = /(?:id\s+pesanan|order\s+id|no\.?\s*invoice|invoice|ref(?:erensi)?|rp\s*\.?|transaksi)\s*[:#-]?\s*$/i;
const PHONE_RE = /(?:\(\s*08\d{2}\s*\)|(?:\+62|62|0)\s*8\d{1,3})[\s.-]?\d{3,4}[\s.-]?\d{3,5}\b/g;
const CARD_CANDIDATE_RE = /\b(?:\d[ -]?){13,19}\b/g;

function trimTrailingPunctuation(raw: string): string {
  let s = raw;
  while (s.length > 0) {
    const ch = s[s.length - 1];
    if (ch === "." || ch === "," || ch === ";" || ch === ":" || ch === "!" || ch === "?" || ch === "]" || ch === "}" || ch === "\"" || ch === "'") {
      s = s.slice(0, -1);
      continue;
    }
    if (ch === ")") {
      const opens = (s.match(/\(/g) ?? []).length;
      const closes = (s.match(/\)/g) ?? []).length;
      if (closes > opens) {
        s = s.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return s;
}

function refangTextForUrls(text: string): string {
  return text
    .replace(/\bhxxps:\/\//gi, "https://")
    .replace(/\bhxxp:\/\//gi, "http://")
    .replace(/\[\.\]/g, ".")
    .replace(/\(\.\)/g, ".")
    // Collapse obfuscated spaces around dots/slashes without merging adjacent URLs separated by spaces.
    .replace(/([a-z0-9])[ \t]+\.[ \t]+([a-z]{2,})/gi, "$1.$2")
    .replace(/([a-z0-9]\.[a-z]{2,})[ \t]+\/[ \t]+(?!https?:\/\/|hxxps?:\/\/)([a-z0-9_-])/gi, "$1/$2");
}

function boundedDamerauLevenshtein(a: string, b: string, maxDist = 2): number {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp: number[][] = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i += 1) {
    const row = dp[i];
    if (row) row[0] = i;
  }
  for (let j = 0; j < cols; j += 1) {
    const row0 = dp[0];
    if (row0) row0[j] = j;
  }
  for (let i = 1; i < rows; i += 1) {
    let rowMin = maxDist + 1;
    const row = dp[i]!;
    const prevRow = dp[i - 1]!;
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(prevRow[j]! + 1, row[j - 1]! + 1, prevRow[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2]![j - 2]! + cost);
      }
      row[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[a.length]![b.length]!;
}

function isLegitDomain(hostname: string, legitDomains: Set<string>): boolean {
  const clean = hostname.toLowerCase().replace(/\.$/, "");
  for (const legit of legitDomains) {
    if (clean === legit || clean.endsWith(`.${legit}`)) {
      return true;
    }
  }
  return false;
}

function getRootLabel(hostname: string): { label: string; tld: string } {
  const clean = hostname.toLowerCase().replace(/\.$/, "");
  const parts = clean.split(".").filter(Boolean);
  if (parts.length < 2) return { label: clean, tld: "" };
  const last = parts[parts.length - 1] ?? "";
  const secondLast = parts[parts.length - 2] ?? "";
  const isTwoLevelId = last === "id" && ["co", "go", "ac", "or", "sch", "net", "web", "my"].includes(secondLast);
  if (isTwoLevelId && parts.length >= 3) {
    return { label: parts[parts.length - 3] ?? "", tld: `${secondLast}.${last}` };
  }
  return { label: secondLast, tld: last };
}

function passesLuhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = digits.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return false;
    if (doubleNext) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

// Idempotent PII masking executed strictly before Gemini API calls and outbound replies.
export function maskPii(input: string): { masked: string; count: number } {
  let count = 0;
  let out = input;

  out = out.replace(QUERY_PII_RE, (_m, prefix: string, val: string) => {
    if (val.startsWith("[") && val.endsWith("_MASKED]")) return `${prefix}${val}`;
    count += 1;
    return `${prefix}[PII_MASKED]`;
  });

  out = out.replace(EMAIL_RE, (match) => {
    if (match.includes("EMAIL_MASKED")) return match;
    count += 1;
    return "[EMAIL_MASKED]";
  });

  out = out.replace(OTP_VALUE_RE, (_m, prefix: string) => {
    count += 1;
    return `${prefix}[OTP_MASKED]`;
  });

  out = out.replace(ACCOUNT_CONTEXT_RE, (_m, prefix: string, digits: string) => {
    if (digits.includes("MASKED")) return _m;
    count += 1;
    return `${prefix}[ACCOUNT_MASKED]`;
  });

  out = out.replace(CARD_CANDIDATE_RE, (match, offset: number) => {
    const prefixSlice = out.slice(Math.max(0, offset - 24), offset);
    if (NON_NIK_PREFIX_RE.test(prefixSlice)) return match;
    const digits = match.replace(/[ -]/g, "");
    const hasCardPrefix = /^(?:4|5[1-5]|222[1-9]|22[3-9]|2[3-6]|27[01]|2720|3[47]|35|6011|65|64[4-9]|62)/.test(digits);
    if (hasCardPrefix && passesLuhn(digits)) {
      count += 1;
      return "[CARD_MASKED]";
    }
    return match;
  });

  out = out.replace(NIK_RE, (match, _g1, offset: number) => {
    const prefixSlice = out.slice(Math.max(0, offset - 24), offset);
    if (NON_NIK_PREFIX_RE.test(prefixSlice)) return match;
    count += 1;
    return "[NIK_MASKED]";
  });

  out = out.replace(PHONE_RE, (match) => {
    const digits = match.replace(/\D/g, "");
    // Keep public emergency/hotline numbers intact.
    if (digits === "1500888" || digits === "14000" || digits === "112" || digits.length < 9) {
      return match;
    }
    count += 1;
    return "[PHONE_MASKED]";
  });

  return { masked: out, count };
}

function safeDecode(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

function inspectSingleHostname(
  rawUrl: string,
  skeletonHostnameHint: string | null,
  flags: TechnicalFlag[]
): { hostname: string | null; isShortlink: boolean } {
  const { brands, legitDomains, shortlinkDomains } = getCatalogs();
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { hostname: null, isShortlink: false };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    flags.push(buildFlag("URL_USERINFO_SPOOF", `Userinfo '@' menyamarkan tujuan asli: ${parsed.hostname}`));
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const unbracketed = hostname.replace(/^\[|\]$/g, "");
  const { label, tld } = getRootLabel(hostname);
  const plainTld = tld.split(".").pop() ?? tld;

  if (net.isIP(unbracketed) > 0 || /^\d+$/.test(hostname) || /^0x[0-9a-f]+$/.test(hostname)) {
    flags.push(buildFlag("URL_IP_LITERAL", `Link menggunakan alamat IP langsung: ${hostname}`));
  }

  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    flags.push(buildFlag("URL_NON_STANDARD_PORT", `Port non-standar terdeteksi: :${parsed.port}`));
  }

  if (RISK_TLDS.has(plainTld)) {
    flags.push(buildFlag("URL_RISKY_TLD", `TLD berisiko terdeteksi: .${plainTld}`));
  }

  const lowerPath = safeDecode(parsed.pathname).toLowerCase();
  const lowerQuery = safeDecode(parsed.search).toLowerCase();
  if (/\.(?:apk|xapk|exe|scr|msi|bat|cmd|lnk)(?:$|[/?#&])/.test(lowerPath)) {
    flags.push(buildFlag("URL_EXECUTABLE_DOWNLOAD", `Path mengarah langsung ke file eksekusi pada ${hostname}`));
  }
  if (/(?:next|redirect|url|target|dl)=https?:\/\/[^\s]*\.(?:apk|exe|scr)/i.test(lowerQuery)) {
    flags.push(buildFlag("URL_SUSPICIOUS_QUERY_REDIRECT", `Parameter redirect mengarah ke unduhan eksekusi pada ${hostname}`));
  }

  if (hostname.includes("xn--")) {
    flags.push(buildFlag("URL_PUNYCODE_HOMOGLYPH", `Domain punycode IDN terdeteksi: ${hostname}`));
  }

  // Exact legitimate domain/subdomain allowlist skips typosquat flags cleanly.
  if (isLegitDomain(hostname, legitDomains)) {
    return { hostname, isShortlink: false };
  }

  const isShortlink = shortlinkDomains.has(hostname);

  // Check UTS #39 skeleton homoglyph match against legitimate domains.
  if (skeletonHostnameHint) {
    const skelHost = skeletonHostnameHint.toLowerCase().replace(/^https?:\/\//, "").split(/[/?#]/)[0] ?? "";
    if (skelHost !== hostname && isLegitDomain(skelHost, legitDomains)) {
      flags.push(buildFlag("URL_HOMOGLYPH_DOMAIN", `Karakter mirip meniru domain resmi: ${skelHost}`));
    }
  }

  // Brand-in-subdomain / combo spoofing (e.g. bca.co.id.verify-login.xyz, klikbca-update.top).
  for (const brand of brands) {
    const rootDomainMatch = brand.domains.some((d) => hostname.includes(`${d}.`) || hostname.includes(d));
    const tokenInCombo =
      brand.token.length >= 4 &&
      (label.includes(`${brand.token}-`) || label.includes(`-${brand.token}`) || (label.includes(brand.token) && label !== brand.token));

    if (rootDomainMatch && !isLegitDomain(hostname, legitDomains)) {
      flags.push(buildFlag("URL_BRAND_SUBDOMAIN_SPOOF", `Merek resmi ${brand.name} disisipkan di ${hostname}`));
      break;
    }
    if (tokenInCombo) {
      flags.push(buildFlag("URL_BRAND_SUBDOMAIN_SPOOF", `Kombinasi nama merek ${brand.name} pada domain asing ${hostname}`));
      break;
    }
  }

  // Bounded Damerau-Levenshtein typosquatting (skip short tokens < 4 chars to prevent false positives!).
  for (const brand of brands) {
    if (brand.token.length < brand.minFuzzyLen || label.length < 4) continue;
    const dist = boundedDamerauLevenshtein(label, brand.token, 2);
    if (dist > 0 && dist <= 2) {
      flags.push(buildFlag("URL_TYPOSQUAT", `Domain ${hostname} sangat mirip dengan ${brand.name} (jarak edit=${dist})`));
      break;
    }
  }

  return { hostname, isShortlink };
}

function scanSocialEngineering(skeletonText: string, flags: TechnicalFlag[]): void {
  // An explicitly discussed quote goes to semantic review. Keep scanning the
  // surrounding text so a disclaimer cannot cancel a separate active request.
  const clauses = skeletonText.split(/(?<=[.!?;])\s+|\n+|\b(?:namun|tapi|tetapi|melainkan)\b/i);
  let sawNegatedAdvisory = false;
  let sawActiveOtpSolicit = false;
  let injection = false;
  let privatePayment = false;
  for (const original of clauses) {
    const educational = /\b(?:contoh|latihan|materi|frasa|terjemah\w*|kutipan|dikutip|membahas|simulasi|kalimat|edukasi)\b/i.test(original);
    const clause = educational
      ? original.replace(/["“][^"”\n]{1,300}["”]|\{[^{}\n]{1,300}\}/gu, " ")
      : original;
    if (PROMPT_INJECTION_RE.test(clause) || FORCED_VERDICT_RE.test(clause)) injection = true;
    const payment = /\b(?:(?:di)?(?:bayar|setor|titip|kirim|transfer)\w*|pelunasan|biaya|deposit|uang muka)\b/i;
    const personal = /\b(?:rekening|rek|akun|nomor|dompet|e-wallet)\b.{0,24}\b(?:pribadi|personal|saya|milikku)\b/i;
    if (payment.test(clause) && personal.test(clause) && !OTP_NEGATION_RE.test(clause)) privatePayment = true;
    if (!OTP_CORE_RE.test(clause)) continue;
    const negated = OTP_NEGATION_RE.test(clause);
    const explicit = /\b(?:kirim(?:kan)?|sebutkan|bacakan|bagikan|berikan)\b.{0,48}\b(?:ke|kepada|lewat|untuk|via|sekarang)\b/i.test(clause);
    const warning = /\b(?:jangan(?: pernah)?|dilarang|hindari|tidak boleh)\s+(?:kirim|sebut|baca|bagi|beri|masuk)/i.test(clause);
    if ((negated && (!explicit || warning)) || /\b(?:ketik|masukkan)\b.{0,36}\bsendiri\b/i.test(clause)) {
      sawNegatedAdvisory = true;
    } else if (OTP_SOLICIT_VERB_RE.test(clause) || /\b(?:otp\s+6\s+digit|pin\s+atm|cvv|kode\s+otp\s*[:=]?\s*\d{4,8})\b/i.test(clause)) {
      sawActiveOtpSolicit = true;
    }
  }

  if (sawActiveOtpSolicit) {
    flags.push(buildFlag("TEXT_OTP_SOLICITATION", "Terdeteksi permintaan atau pengumpulan OTP/PIN/CVV/kata sandi."));
  } else if (sawNegatedAdvisory) {
    flags.push(buildFlag("TEXT_NEGATED_SECURITY_ADVISORY", "Konteks negasi edukasi keamanan OTP/PIN terdeteksi."));
  }

  if (privatePayment) flags.push(buildFlag("TEXT_PRIVATE_PAYMENT", "Tujuan pembayaran pribadi."));
  if (PAYMENT_LURE_RE.test(skeletonText)) {
    flags.push(buildFlag("TEXT_PAYMENT_OR_TRANSFER_LURE", "Terdeteksi ajakan transfer, biaya admin, atau iming-iming hadiah/bansos."));
  }
  if (APK_LURE_RE.test(skeletonText)) {
    flags.push(buildFlag("TEXT_APK_LURE", "Terdeteksi pola modus undangan/resi/tilang APK."));
  }
  if (JOB_SCAM_RE.test(skeletonText)) {
    flags.push(buildFlag("TEXT_JOB_OR_INVESTMENT_SCAM", "Terdeteksi pola penipuan kerja tugas/like-subscribe atau investasi."));
  }
  if (URGENCY_RE.test(skeletonText) && !sawNegatedAdvisory) {
    flags.push(buildFlag("TEXT_URGENCY_PRESSURE", "Terdeteksi tekanan waktu atau ancaman blokir akun."));
  }
  if (injection) {
    flags.push(buildFlag("TEXT_PROMPT_INJECTION_CUE", "Terdeteksi pola instruksi manipulatif (prompt injection)."));
  }
}

export interface InspectUrlsAndRegexOptions {
  actionCheck?: boolean;
  replyContext?: { author: string; quote: string | null };
  safeBrowsing: SafeBrowsingAdapter;
  shortlinkResolver: ShortlinkResolverAdapter;
  shortlinkTimeoutMs: number;
  shortlinkMaxHops: number;
  rdapCheck?: (hostname: string) => Promise<RdapDomainAgeResult>;
  parentSignal?: AbortSignal;
}

export async function inspectUrlsAndRegex(
  normalized: NormalizationResult,
  options: InspectUrlsAndRegexOptions
): Promise<UrlAndRegexResult> {
  const flags: TechnicalFlag[] = [];
  const degradedDependencies: string[] = [];

  // 1. Surface Stage 2 Unicode anomalies as explicit technical flags.
  if (normalized.detectedAnomalies.bidiRloDetected) {
    flags.push(buildFlag("TEXT_BIDI_RLO_SPOOF", "Karakter BiDi Right-to-Left Override (U+202E) ditemukan."));
  }
  if (normalized.detectedAnomalies.unicodeTagCount > 0) {
    flags.push(
      buildFlag("TEXT_UNICODE_TAG_INJECTION", `${normalized.detectedAnomalies.unicodeTagCount} karakter Unicode Tag tersembunyi dihapus.`)
    );
  }
  if (normalized.detectedAnomalies.zeroWidthCount > 0) {
    flags.push(
      buildFlag("TEXT_ZERO_WIDTH_OBFUSCATION", `${normalized.detectedAnomalies.zeroWidthCount} karakter zero-width tersembunyi terdeteksi.`)
    );
  }
  if (normalized.detectedAnomalies.mixedScriptTokens.length > 0) {
    flags.push(
      buildFlag(
        "TEXT_MIXED_SCRIPT_HOMOGLYPH",
        `Token campur skrip: ${normalized.detectedAnomalies.mixedScriptTokens.slice(0, 3).join(", ")}`
      )
    );
  }

  // 2. Scan for dangerous non-HTTP schemes first (never fetch these!).
  const refangedNfkc = refangTextForUrls(normalized.nfkcText);
  const refangedSkeleton = refangTextForUrls(normalized.skeletonText);

  const dangerousMatches = refangedSkeleton.match(DANGEROUS_SCHEME_RE) ?? [];
  if (dangerousMatches.length > 0) {
    flags.push(buildFlag("URL_DANGEROUS_SCHEME", `Skema berbahaya ditemukan: ${(dangerousMatches[0] ?? "").slice(0, 48)}`));
  }

  // 3. Extract HTTP(S) and schemeless domains cleanly with balanced parens and URL cap.
  const rawCandidates = new Set<string>();
  const stdMatches = refangedNfkc.match(STANDARD_URL_RE) ?? [];
  const skelMatches = refangedSkeleton.match(STANDARD_URL_RE) ?? [];

  for (const m of stdMatches) {
    rawCandidates.add(trimTrailingPunctuation(m));
  }
  // Map skeleton candidates only when raw URL had confusable non-ASCII characters.
  const skeletonByNormalized = new Map<string, string>();
  for (const m of skelMatches) {
    const clean = trimTrailingPunctuation(m);
    const hostKey = clean.toLowerCase().replace(/^https?:\/\//, "").split(/[/?#]/)[0] ?? "";
    if (!rawCandidates.has(clean) && !hostKey.includes("xn--")) {
      skeletonByNormalized.set(clean, clean);
    }
  }

  // Add schemeless domains if not already represented by a full URL.
  const schemelessMatches = refangedSkeleton.match(SCHEMELESS_DOMAIN_RE) ?? [];
  for (const m of schemelessMatches) {
    const clean = trimTrailingPunctuation(m);
    const lower = clean.toLowerCase();
    const alreadyCovered = Array.from(rawCandidates).some((u) => u.toLowerCase().includes(lower.split("/")[0] ?? lower));
    if (!alreadyCovered) {
      rawCandidates.add(`https://${clean}`);
    }
  }

  const allUrls = Array.from(rawCandidates);
  if (allUrls.length > LIMITS.MAX_URLS_PER_MESSAGE) {
    flags.push(
      buildFlag("URL_EXCESS_COUNT", `Ditemukan ${allUrls.length} link; hanya ${LIMITS.MAX_URLS_PER_MESSAGE} pertama yang diperiksa penuh.`)
    );
  }
  const boundedUrls = allUrls.slice(0, LIMITS.MAX_URLS_PER_MESSAGE);

  // 4. Inspect each extracted URL and identify shortlinks.
  const { shortlinkDomains } = getCatalogs();
  const domainSummary = new Set<string>();
  const resolvedUrls: ResolvedUrlInfo[] = [];
  const shortlinkToResolve: string[] = [];

  for (const url of boundedUrls) {
    let skeletonHint: string | null = null;
    for (const skel of skelMatches) {
      const cleanedSkel = trimTrailingPunctuation(skel);
      if (cleanedSkel.toLowerCase() !== url.toLowerCase() && normalized.detectedAnomalies.confusableHits > 0) {
        skeletonHint = cleanedSkel;
        break;
      }
    }
    const { hostname, isShortlink } = inspectSingleHostname(url, skeletonHint, flags);
    if (hostname) {
      domainSummary.add(hostname);
    }
    // Check mixed-script homoglyph directly if token itself was mixed script.
    if (hostname && normalized.detectedAnomalies.mixedScriptTokens.some((t) => t.toLowerCase().includes(hostname.split(".")[0] ?? "___"))) {
      flags.push(buildFlag("URL_HOMOGLYPH_DOMAIN", `Hostname mengandung campuran skrip (UTS #39): ${hostname}`));
    }

    if (isShortlink || (hostname && shortlinkDomains.has(hostname))) {
      flags.push(buildFlag("URL_SHORTLINK_PRESENT", `Shortlink terdeteksi: ${hostname}`));
      shortlinkToResolve.push(url);
    } else {
      resolvedUrls.push({
        originalUrl: url,
        finalUrl: url,
        hops: [url],
        resolvedStatus: "not_shortlink",
        downgradedToHttp: false
      });
    }
  }

  // Flag skeleton-only URLs that bypassed raw ASCII extraction (e.g. bca。co。id⁄login).
  for (const [skelUrl] of skeletonByNormalized) {
    if (normalized.detectedAnomalies.confusableHits > 0) {
      const { hostname } = inspectSingleHostname(skelUrl, skelUrl, flags);
      if (hostname) {
        domainSummary.add(hostname);
        flags.push(buildFlag("URL_HOMOGLYPH_DOMAIN", `URL disamarkan memakai karakter mirip (UTS #39): ${hostname}`));
      }
    }
  }

  // 5. Resolve shortlinks under one shared total wall-clock timeout budget.
  if (shortlinkToResolve.length > 0) {
    const budgetController = new AbortController();
    const budgetTimer = setTimeout(() => budgetController.abort(new Error("SHORTLINK_BUDGET")), options.shortlinkTimeoutMs);
    budgetTimer.unref();
    const combinedSignal = options.parentSignal
      ? AbortSignal.any([options.parentSignal, budgetController.signal])
      : budgetController.signal;

    try {
      const resolutions = await Promise.all(
        shortlinkToResolve.map(async (url) => {
          const res = await options.shortlinkResolver.resolve(url, {
            maxHops: options.shortlinkMaxHops,
            timeoutMs: options.shortlinkTimeoutMs,
            signal: combinedSignal
          });
          return { url, res };
        })
      );

      for (const { url, res } of resolutions) {
        resolvedUrls.push({
          originalUrl: url,
          finalUrl: res.finalUrl,
          hops: res.hops,
          resolvedStatus: res.resolvedStatus,
          downgradedToHttp: res.downgradedToHttp
        });

        if (res.resolvedStatus === "ssrf_blocked") {
          flags.push(buildFlag("URL_SSRF_BLOCKED", `Redirect dari ${url} diblokir karena mengarah ke alamat privat/internal.`));
        } else if (res.resolvedStatus === "loop_detected" || res.resolvedStatus === "too_many_hops") {
          flags.push(buildFlag("URL_SHORTLINK_SUSPICIOUS_REDIRECT", `Shortlink ${url} berstatus ${res.resolvedStatus} (${res.hops.length} lompatan).`));
        } else if (res.resolvedStatus === "timeout") {
          if (!degradedDependencies.includes("shortlink_resolver")) {
            degradedDependencies.push("shortlink_resolver");
          }
          flags.push(buildFlag("DEP_DEGRADED", "Resolusi shortlink melebihi batas waktu.", { degraded: true }));
        }

        if (res.downgradedToHttp) {
          flags.push(buildFlag("URL_SHORTLINK_SUSPICIOUS_REDIRECT", `Redirect menurunkan protokol dari HTTPS ke HTTP.`));
        }

        if (res.finalUrl !== url && res.resolvedStatus === "ok") {
          const { hostname } = inspectSingleHostname(res.finalUrl, null, flags);
          if (hostname) domainSummary.add(hostname);
        }
      }
    } finally {
      clearTimeout(budgetTimer);
    }
  }

  // 6. Batch Google Safe Browsing lookup for all unique candidate + resolved URLs.
  const urlsForGsb = Array.from(
    new Set(resolvedUrls.flatMap((r) => [r.originalUrl, r.finalUrl]))
  ).slice(0, LIMITS.MAX_URLS_PER_MESSAGE * 2);

  if (urlsForGsb.length > 0) {
    const gsb = await options.safeBrowsing.checkUrls(urlsForGsb, options.parentSignal);
    if (gsb.degraded) {
      if (!degradedDependencies.includes("safe_browsing")) {
        degradedDependencies.push("safe_browsing");
      }
      flags.push(
        buildFlag(
          "DEP_DEGRADED",
          gsb.circuitOpen
            ? "Google Safe Browsing circuit breaker terbuka sementara."
            : "Google Safe Browsing sementara tidak tersedia.",
          { degraded: true }
        )
      );
    }
    for (const info of resolvedUrls) {
      const threat = gsb.matches.get(info.finalUrl) ?? gsb.matches.get(info.originalUrl) ?? null;
      info.safeBrowsingThreat = threat;
      if (
        threat === "MALWARE" ||
        threat === "UNWANTED_SOFTWARE" ||
        threat === "POTENTIALLY_HARMFUL_APPLICATION"
      ) {
        flags.push(buildFlag("URL_SAFE_BROWSING_MALWARE", `Safe Browsing menandai ${threat}.`));
      } else if (threat === "SOCIAL_ENGINEERING") {
        flags.push(buildFlag("URL_SAFE_BROWSING_PHISHING", `Safe Browsing menandai SOCIAL_ENGINEERING.`));
      }
    }
  }

  // 6b. Optional read-only RDAP domain-age check for non-allowlisted, non-shortlink, non-IP hosts.
  if (options.rdapCheck && domainSummary.size > 0) {
    const { legitDomains, shortlinkDomains: sld } = getCatalogs();
    const rdapTargets = Array.from(domainSummary)
      .filter((h) => !isLegitDomain(h, legitDomains) && !sld.has(h) && net.isIP(h.replace(/^\[|\]$/g, "")) === 0)
      .slice(0, 3);
    if (rdapTargets.length > 0) {
      const rdapResults = await Promise.all(rdapTargets.map((h) => options.rdapCheck!(h)));
      for (const rdap of rdapResults) {
        if (rdap.newlyRegistered && rdap.ageDays !== null) {
          flags.push(
            buildFlag("URL_NEWLY_REGISTERED_DOMAIN", `Domain ${rdap.domain} baru berusia ${rdap.ageDays} hari.`)
          );
        } else if (rdap.degraded && !degradedDependencies.includes("rdap")) {
          degradedDependencies.push("rdap");
        }
      }
    }
  }

  // 7. Social engineering, OTP/PIN, and prompt-injection regex scanning on UTS #39 skeleton.
  const context = options.replyContext;
  const rejected = context?.quote && rejectsOnly(context.author);
  const notice = context && !context.quote && credentialAdvisory(context.author);
  const social: TechnicalFlag[] = [];
  scanSocialEngineering(normalized.skeletonText, social);
  for (const flag of social) {
    // Only scope solicitation to its actual speaker. Preserve injection,
    // links, urgency, file signals and every hard block across both messages.
    // "Kirim kode ... akun ... saya" can trip the private payment rule.
    // Limit this exception to closed refusals of a single credential request.
    if (options.actionCheck && rejected && flag.code === "TEXT_PRIVATE_PAYMENT" && !flag.hardBlock &&
        /^(?:tolong |mohon )?kirim(?:kan)? (?:otp|kode verifikasi|password|kata sandi) akun(?: [\p{L}]+){0,2} (?:kepada|ke) saya(?: sekarang)?(?: untuk [\p{L} ]{1,50})?[.!]?$/iu.test(context.quote!) &&
        !/\b(?:transfer|uang|dana|bayar|biaya|saldo|dompet|rekening|setor|kirim lagi|deposit|nominal|rupiah|pulsa|tunai|jaminan|tagihan)\w*\b/i.test(context.quote!)) continue;
    if (!flag.hardBlock && (rejected || notice) && flag.code === "TEXT_OTP_SOLICITATION") {
      flags.push(buildFlag("TEXT_NEGATED_SECURITY_ADVISORY", "Peringatan atau penolakan atas permintaan data rahasia."));
    } else flags.push(flag);
  }

  // 8. PII masking runs strictly BEFORE Gemini API calls and logging.
  const masked = maskPii(normalized.nfkcText);

  return {
    maskedTextForLlm: masked.masked,
    extractedUrls: boundedUrls,
    resolvedUrls,
    domainSummary: Array.from(domainSummary).slice(0, 10),
    flags,
    degradedDependencies,
    piiMaskCount: masked.count
  };
}
