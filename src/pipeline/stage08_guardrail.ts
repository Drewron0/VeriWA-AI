import { FLAG_RULES, LIMITS, type ClassificationThresholds } from "../config/thresholds.js";
import { maskPii } from "./stage03b_urlAndRegex.js";
import type {
  FinalVerdict,
  GeminiAnalysisResult,
  GroundingChunkRef,
  RouteDecision,
  RuleScoreResult,
  ShortlinkResolverAdapter,
  ThreatCategory,
  TokenUsage,
  VerdictStatus
} from "../types/contracts.js";

const PROSE_URL_RE = /\b(?:https?|hxxps?):\/\/[^\s<>"']+/gi;
const PROSE_DOMAIN_RE = /\b(?:[a-z0-9-]+\.)+(?:xyz|top|click|tk|ml|ga|cf|gq|zip|mov|icu|vip|shop|buzz|loan|co\.id|go\.id|com|id|net|org)(?:\/[^\s<>"']*)?(?=$|[\s.,;:!?)"'])/gi;
const INTERNAL_TAG_RE = /<\/?\s*(?:user_message|quoted_message|deterministic_signals|system|instructions|assistant)\b[^>]*>/gi;
const OVERCONFIDENT_SAFETY_RE = /\b(?:100%\s*aman|pasti\s+asli|dijamin\s+aman|dijamin\s+asli|terbukti\s+aman)\b/gi;

function sanitizeTitle(rawTitle: string): string {
  return rawTitle
    .replace(PROSE_URL_RE, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[*_~`<>]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 90) || "Sumber Terverifikasi";
}

function sanitizeReasonText(raw: string): string {
  let clean = raw
    .replace(INTERNAL_TAG_RE, "")
    .replace(PROSE_URL_RE, "[link dihapus]")
    .replace(PROSE_DOMAIN_RE, "[domain dihapus]")
    .replace(OVERCONFIDENT_SAFETY_RE, "tidak ditemukan indikasi bahaya dari pemeriksaan saat ini")
    .replace(/[\r\n]+/g, " ")
    .replace(/\*\*/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  clean = maskPii(clean).masked;
  return clean.slice(0, 240);
}

function isOfficialVertexRedirect(rawUri: string): boolean {
  try {
    const parsed = new URL(rawUri);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === "vertexaisearch.cloud.google.com" &&
      parsed.pathname.startsWith("/grounding-api-redirect/") &&
      parsed.pathname.length > "/grounding-api-redirect/".length
    );
  } catch {
    return false;
  }
}

export async function validateGroundingChunks(
  chunks: readonly GroundingChunkRef[],
  options?: {
    shortlinkResolver?: ShortlinkResolverAdapter;
    verifyRedirects?: boolean;
  }
): Promise<GroundingChunkRef[]> {
  const seen = new Set<string>();
  const verified: GroundingChunkRef[] = [];

  for (const chunk of chunks) {
    if (verified.length >= LIMITS.MAX_VERIFIED_LINKS) break;
    const uri = chunk.originalUri.trim();
    if (!uri || seen.has(uri)) continue;

    if (!isOfficialVertexRedirect(uri)) {
      continue;
    }

    const title = sanitizeTitle(chunk.title);

    if (options?.verifyRedirects && options.shortlinkResolver) {
      const res = await options.shortlinkResolver.resolve(uri, { maxHops: 3, timeoutMs: 1200 });
      if (res.resolvedStatus === "ssrf_blocked") {
        continue;
      }
      if (res.resolvedStatus === "ok" && res.finalUrl !== uri) {
        try {
          const dest = new URL(res.finalUrl);
          if (dest.protocol === "https:" || dest.protocol === "http:") {
            seen.add(uri);
            verified.push({
              originalUri: uri,
              title,
              domainHint: dest.hostname,
              resolvedUri: res.finalUrl,
              validationStatus: "resolved_verified"
            });
            continue;
          }
        } catch {
          // Keep verified Vertex redirect if resolved URL parsing fails.
        }
      }
    }

    seen.add(uri);
    verified.push({
      originalUri: uri,
      title,
      domainHint: "vertexaisearch.cloud.google.com",
      validationStatus: "vertex_redirect"
    });
  }

  return verified;
}

function mapStatus(score: number, thresholds: ClassificationThresholds): VerdictStatus {
  if (score >= thresholds.dangerousThreshold) return "Berbahaya";
  if (score >= thresholds.suspiciousThreshold) return "Mencurigakan";
  return "Tidak ditemukan indikasi";
}

function inferCategoryFromFlags(ruleScore: RuleScoreResult): ThreatCategory {
  const codes = new Set(ruleScore.technicalFlags.map((f) => f.code));
  if (
    codes.has("FILE_HIDDEN_APK") ||
    codes.has("FILE_EXECUTABLE_ARCHIVE") ||
    codes.has("FILE_HIDDEN_EXECUTABLE") ||
    codes.has("FILE_NESTED_EXECUTABLE") ||
    codes.has("FILE_BIDI_FILENAME_SPOOF") ||
    codes.has("FILE_DOUBLE_EXTENSION") ||
    codes.has("FILE_MACRO_DOCUMENT") ||
    codes.has("URL_SAFE_BROWSING_MALWARE") ||
    codes.has("URL_EXECUTABLE_DOWNLOAD")
  ) {
    return "malware";
  }
  if (codes.has("TEXT_PROMPT_INJECTION_CUE") || codes.has("TEXT_UNICODE_TAG_INJECTION")) {
    return "prompt_injection";
  }
  if (
    codes.has("URL_SAFE_BROWSING_PHISHING") ||
    codes.has("URL_TYPOSQUAT") ||
    codes.has("URL_BRAND_SUBDOMAIN_SPOOF") ||
    codes.has("URL_HOMOGLYPH_DOMAIN") ||
    codes.has("URL_USERINFO_SPOOF") ||
    codes.has("TEXT_OTP_SOLICITATION")
  ) {
    return "phishing";
  }
  if (codes.has("TEXT_PRIVATE_PAYMENT") || codes.has("TEXT_PAYMENT_OR_TRANSFER_LURE") || codes.has("TEXT_JOB_OR_INVESTMENT_SCAM")) {
    return "penipuan_klasik";
  }
  return "aman";
}

function buildActionAdvice(status: VerdictStatus, isLocalUnindexed: boolean): string {
  if (status === "Berbahaya") {
    return "Jangan klik link, jangan instal file, dan jangan bagikan kode OTP, PIN, atau data pribadi. Blokir atau laporkan pengirim bila perlu.";
  }
  if (status === "Mencurigakan") {
    return "Tunda tindakan apa pun. Konfirmasi langsung melalui aplikasi resmi, situs resmi, atau nomor telepon tersimpan yang sudah Anda kenal.";
  }
  if (isLocalUnindexed) {
    return "Pengumuman bersifat lokal/internal sehingga tidak terindeks online. Tetap konfirmasi langsung ke pengurus RT/RW, kampus, atau pihak terkait.";
  }
  return "Tidak ditemukan indikasi bahaya dari pemeriksaan saat ini, namun tetap waspada terhadap permintaan transfer atau data pribadi.";
}

export async function runStage08Guardrail(params: {
  ruleScore: RuleScoreResult;
  route: RouteDecision;
  analysis: GeminiAnalysisResult | null;
  thresholds: ClassificationThresholds;
  geminiDegraded: boolean;
  geminiErrorCode?: string;
  tokenUsage: TokenUsage;
  stageTimingsMs: Record<string, number>;
  mockMode: boolean;
  shortlinkResolver?: ShortlinkResolverAdapter;
  verifyGroundingRedirects?: boolean;
}): Promise<FinalVerdict> {
  const {
    ruleScore,
    route,
    analysis,
    thresholds,
    geminiDegraded,
    tokenUsage,
    stageTimingsMs,
    mockMode
  } = params;

  const llmScore = analysis ? Math.max(0, Math.min(100, Math.round(analysis.risk_score))) : null;
  // Core deterministic guardrail invariant: LLM can never lower deterministic ruleFloor.
  const finalScore = Math.max(0, Math.min(100, Math.max(ruleScore.ruleFloor, llmScore ?? 0)));

  const hasConcreteThreatFlag = ruleScore.technicalFlags.some((f) => f.hardBlock || f.weight >= 35);
  // Local/unindexed status must never suppress a high finalScore or concrete technical threat.
  const isLocalUnindexed =
    Boolean(analysis?.is_local_unindexed) &&
    !hasConcreteThreatFlag &&
    finalScore < thresholds.suspiciousThreshold;

  let status: VerdictStatus = route.path === "hard_block" ? "Berbahaya" : mapStatus(finalScore, thresholds);
  if (isLocalUnindexed && ruleScore.ruleFloor < thresholds.suspiciousThreshold) {
    status = "Tidak ditemukan indikasi";
  }

  // Build concise, deduplicated, PII-free, link-stripped reasons.
  const reasonsSet = new Set<string>();
  const sortedFlags = [...ruleScore.technicalFlags]
    .filter((f) => f.weight > 0 || f.code === "TEXT_NEGATED_SECURITY_ADVISORY")
    .sort((a, b) => b.weight - a.weight);

  for (const flag of sortedFlags) {
    if (reasonsSet.size >= LIMITS.MAX_REASONS) break;
    const summary = FLAG_RULES[flag.code]?.summary ?? flag.evidence;
    const clean = sanitizeReasonText(summary);
    if (clean.length > 0) reasonsSet.add(clean);
  }

  if (analysis) {
    for (const item of analysis.alasan) {
      if (reasonsSet.size >= LIMITS.MAX_REASONS) break;
      const clean = sanitizeReasonText(item);
      if (clean.length > 0) reasonsSet.add(clean);
    }
  }

  if (reasonsSet.size === 0) {
    if (route.path === "need_context") {
      reasonsSet.add("Pesan belum cukup lengkap untuk dianalisis (tidak ada teks bermakna, link, atau lampiran).");
    } else if (isLocalUnindexed) {
      reasonsSet.add("Pesan merupakan pengumuman lokal/internal tanpa jejak verifikasi publik.");
    } else {
      reasonsSet.add("Tidak ditemukan indikator ancaman teknis yang menonjol pada pemeriksaan saat ini.");
    }
  }

  const verifiedLinks = analysis
    ? await validateGroundingChunks(analysis.groundingChunks, {
        ...(params.shortlinkResolver ? { shortlinkResolver: params.shortlinkResolver } : {}),
        verifyRedirects: Boolean(params.verifyGroundingRedirects)
      })
    : [];

  const degradedParts = new Set<string>(ruleScore.degradedDependencies);
  if (geminiDegraded && route.path === "ai_analysis") {
    degradedParts.add("gemini_ai");
  }
  const degradedList = Array.from(degradedParts);
  const labelMap: Record<string, string> = {
    safe_browsing: "Google Safe Browsing",
    shortlink_resolver: "pelacak shortlink",
    rdap: "pemeriksaan umur domain (RDAP)",
    google_search: "Google Search (klaim belum diverifikasi secara daring)",
    gemini_ai: "analisis AI"
  };
  const degradedNotice =
    degradedList.length > 0
      ? `Catatan: layanan ${degradedList.map((d) => labelMap[d] ?? d).join(", ")} sementara tidak tersedia sehingga hasil mengutamakan pemeriksaan teknis.`
      : null;

  const kategori: ThreatCategory = hasConcreteThreatFlag
    ? inferCategoryFromFlags(ruleScore)
    : analysis?.kategori ?? inferCategoryFromFlags(ruleScore);

  const actionAdvice = sanitizeReasonText(buildActionAdvice(status, isLocalUnindexed));

  return {
    status,
    kategori,
    finalScore,
    ruleFloor: ruleScore.ruleFloor,
    llmScore,
    confidence: analysis ? analysis.confidence : route.path === "hard_block" ? 0.99 : null,
    isLocalUnindexed,
    routeTaken: route.path,
    reasons: Array.from(reasonsSet).slice(0, LIMITS.MAX_REASONS),
    verifiedLinks,
    actionAdvice,
    degradedNotice,
    stageTimingsMs,
    tokenUsage,
    mockMode
  };
}
