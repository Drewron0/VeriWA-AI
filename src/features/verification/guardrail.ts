import type {
  AiCategory,
  AiVerificationOutput,
  VerifiedSource
} from "../ai-verification/aiVerification.types.js";
import type { PreProcessOutput, TechnicalFlag } from "../preprocess/preprocess.types.js";
import { maskPii } from "../preprocess/regexAndPii.js";
import type { FinalVerdict, VerificationStatus } from "./verification.types.js";

const MAX_VERIFIED_SOURCES = 5;
const OUTBOUND_URL_REGEX = /(?:(?:https?|hxxps?):\/\/[^\s<>"{}|\\^`]+|\bwww\.[^\s<>"{}|\\^`]+)/gi;

const MALWARE_FLAGS: ReadonlySet<TechnicalFlag> = new Set([
  "malwarebazaar_match",
  "double_extension_exec",
  "magic_bytes_mismatch",
  "plain_executable"
]);
const PHISHING_FLAGS: ReadonlySet<TechnicalFlag> = new Set([
  "safe_browsing_match",
  "punycode_domain"
]);

const FALLBACK_ALASAN = "Hasil pemeriksaan menunjukkan perlu kehati-hatian terhadap pesan ini.";

const SARAN_TINDAKAN: Record<VerificationStatus, string> = {
  Berbahaya:
    "Jangan klik tautan, jangan unduh atau pasang file, dan jangan bagikan data pribadi maupun kode OTP/PIN. Hapus pesan ini dan jangan teruskan ke orang lain.",
  Mencurigakan:
    "Jangan langsung percaya atau mengklik tautan di dalam pesan ini. Verifikasi langsung melalui aplikasi atau kanal resmi pihak terkait sebelum mengambil tindakan.",
  "Tidak ditemukan indikasi":
    "Tidak ditemukan tanda penipuan yang jelas, namun tetap berhati-hati. Jika pesan ini berupa pengumuman lokal atau internal, pastikan kebenarannya langsung kepada pihak berwenang terkait."
};

export function applyPostProcessingGuardrail(
  preProcess: PreProcessOutput,
  aiVerdict: AiVerificationOutput
): FinalVerdict {
  const llmScore = Math.max(0, Math.min(100, Math.round(aiVerdict.riskScore)));
  const ruleFloor = Math.max(0, Math.min(100, Math.round(preProcess.ruleFloor)));
  const finalScore = Math.max(ruleFloor, llmScore);
  const floorApplied = finalScore > llmScore;

  let kategori: AiCategory = aiVerdict.kategori;
  if (ruleFloor >= 50 && kategori === "legitimate") {
    if (preProcess.technicalFlags.some((f) => MALWARE_FLAGS.has(f))) {
      kategori = "malware";
    } else if (preProcess.technicalFlags.some((f) => PHISHING_FLAGS.has(f))) {
      kategori = "phishing";
    } else {
      kategori = "unclear";
    }
  }

  const status: VerificationStatus =
    preProcess.hardBlock || finalScore >= 60
      ? "Berbahaya"
      : finalScore >= 30
        ? "Mencurigakan"
        : "Tidak ditemukan indikasi";

  OUTBOUND_URL_REGEX.lastIndex = 0;
  const strippedAlasan = aiVerdict.alasan
    .replace(OUTBOUND_URL_REGEX, "")
    .replace(/\s+/g, " ")
    .trim();
  const safeAlasan = maskPii(strippedAlasan).trim() || FALLBACK_ALASAN;

  const seenUrls = new Set<string>();
  const verifiedSources: VerifiedSource[] = [];
  for (const src of aiVerdict.verifiedSources) {
    const cleanUrl = src.url.trim();
    if (!cleanUrl || seenUrls.has(cleanUrl)) continue;

    let isHttpUrl = false;
    try {
      const parsed = new URL(cleanUrl);
      isHttpUrl = parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      isHttpUrl = false;
    }
    if (!isHttpUrl) continue;

    seenUrls.add(cleanUrl);
    verifiedSources.push({
      title: src.title.trim() || cleanUrl,
      url: cleanUrl
    });
    if (verifiedSources.length >= MAX_VERIFIED_SOURCES) break;
  }

  return {
    status,
    kategori,
    finalScore,
    llmScore,
    ruleFloor,
    floorApplied,
    confidence: aiVerdict.confidence,
    alasan: safeAlasan,
    saranTindakan: SARAN_TINDAKAN[status],
    verifiedSources,
    tokenUsage: aiVerdict.tokenUsage
  };
}
