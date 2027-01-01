import { describe, expect, it } from "vitest";
import {
  ZERO_TOKEN_USAGE,
  type AiVerificationOutput
} from "../src/features/ai-verification/aiVerification.types.js";
import type { PreProcessOutput } from "../src/features/preprocess/preprocess.types.js";
import { applyPostProcessingGuardrail } from "../src/features/verification/guardrail.js";
import {
  formatVerdictForWhatsApp,
  MAX_WHATSAPP_REPLY_LENGTH
} from "../src/features/verification/whatsappFormatter.js";

const BASE_PREPROCESS: PreProcessOutput = {
  sanitizedText: "Pesan uji coba untuk guardrail",
  hasAttachment: false,
  resolvedUrls: [],
  technicalFlags: [],
  evidence: [],
  ruleFloor: 0,
  hardBlock: false
};

const BASE_AI: AiVerificationOutput = {
  kategori: "legitimate",
  riskScore: 10,
  alasan: "Tidak ditemukan indikasi penipuan pada pesan ini.",
  confidence: "high",
  verifiedSources: [],
  tokenUsage: { ...ZERO_TOKEN_USAGE }
};

describe("applyPostProcessingGuardrail", () => {
  it("enforces finalScore = Math.max(ruleFloor, llmScore) and overrides legitimate category", () => {
    const apkResult = applyPostProcessingGuardrail(
      {
        ...BASE_PREPROCESS,
        hasAttachment: true,
        technicalFlags: ["plain_executable"],
        ruleFloor: 50
      },
      { ...BASE_AI, kategori: "legitimate", riskScore: 12 }
    );
    expect(apkResult.llmScore).toBe(12);
    expect(apkResult.ruleFloor).toBe(50);
    expect(apkResult.finalScore).toBe(50);
    expect(apkResult.floorApplied).toBe(true);
    expect(apkResult.kategori).toBe("malware");
    expect(apkResult.status).toBe("Mencurigakan");

    const punycodeResult = applyPostProcessingGuardrail(
      {
        ...BASE_PREPROCESS,
        technicalFlags: ["punycode_domain"],
        ruleFloor: 50
      },
      { ...BASE_AI, kategori: "legitimate", riskScore: 8 }
    );
    expect(punycodeResult.finalScore).toBe(50);
    expect(punycodeResult.floorApplied).toBe(true);
    expect(punycodeResult.kategori).toBe("phishing");
    expect(punycodeResult.status).toBe("Mencurigakan");
  });

  it("preserves llmScore and tokenUsage when llmScore >= ruleFloor", () => {
    const usage = { inputTokens: 120, outputTokens: 30, totalTokens: 150 };
    const out = applyPostProcessingGuardrail(
      { ...BASE_PREPROCESS, technicalFlags: ["punycode_domain"], ruleFloor: 50 },
      { ...BASE_AI, kategori: "phishing", riskScore: 88, tokenUsage: usage }
    );
    expect(out.finalScore).toBe(88);
    expect(out.llmScore).toBe(88);
    expect(out.ruleFloor).toBe(50);
    expect(out.floorApplied).toBe(false);
    expect(out.status).toBe("Berbahaya");
    expect(out.tokenUsage).toEqual(usage);
  });

  it("maps 3-tier status and saranTindakan accurately including hardBlock", () => {
    const low = applyPostProcessingGuardrail(BASE_PREPROCESS, { ...BASE_AI, riskScore: 29 });
    expect(low.status).toBe("Tidak ditemukan indikasi");
    expect(low.saranTindakan).toContain("pengumuman lokal atau internal");

    const mid = applyPostProcessingGuardrail(BASE_PREPROCESS, {
      ...BASE_AI,
      kategori: "unclear",
      riskScore: 30
    });
    expect(mid.status).toBe("Mencurigakan");
    expect(mid.saranTindakan).toContain("kanal resmi");

    const high = applyPostProcessingGuardrail(BASE_PREPROCESS, {
      ...BASE_AI,
      kategori: "scam",
      riskScore: 60
    });
    expect(high.status).toBe("Berbahaya");
    expect(high.saranTindakan).toContain("OTP/PIN");

    const hardBlocked = applyPostProcessingGuardrail(
      { ...BASE_PREPROCESS, hardBlock: true, ruleFloor: 85, technicalFlags: ["safe_browsing_match"] },
      { ...BASE_AI, riskScore: 5 }
    );
    expect(hardBlocked.finalScore).toBe(85);
    expect(hardBlocked.status).toBe("Berbahaya");
    expect(hardBlocked.floorApplied).toBe(true);
  });

  it("strips raw and defanged URLs from alasan and masks leaked PII", () => {
    const out = applyPostProcessingGuardrail(BASE_PREPROCESS, {
      ...BASE_AI,
      kategori: "phishing",
      riskScore: 80,
      alasan:
        "Kunjungi https://evil.example/a atau hxxps://fake.io atau www.scam.id dan hubungi 081234567890 NIK 3578012345670001 OTP 482913."
    });

    expect(out.alasan).not.toContain("evil.example");
    expect(out.alasan).not.toContain("fake.io");
    expect(out.alasan).not.toContain("scam.id");
    expect(out.alasan).not.toContain("081234567890");
    expect(out.alasan).not.toContain("3578012345670001");
    expect(out.alasan).not.toContain("482913");
    expect(out.alasan).toContain("[REDACTED_PHONE]");
    expect(out.alasan).toContain("[REDACTED_NIK]");
    expect(out.alasan).toContain("[REDACTED_OTP]");
  });

  it("re-validates, deduplicates, and caps verifiedSources at 5", () => {
    const out = applyPostProcessingGuardrail(BASE_PREPROCESS, {
      ...BASE_AI,
      verifiedSources: [
        { title: "Bad Scheme", url: "javascript:alert(1)" },
        { title: "Malformed", url: "not-a-url" },
        { title: "Source 1", url: "https://example.com/1" },
        { title: "Duplicate 1", url: "https://example.com/1" },
        { title: "", url: "http://example.com/2" },
        { title: "Source 3", url: "https://example.com/3" },
        { title: "Source 4", url: "https://example.com/4" },
        { title: "Source 5", url: "https://example.com/5" },
        { title: "Source 6", url: "https://example.com/6" }
      ]
    });

    expect(out.verifiedSources).toEqual([
      { title: "Source 1", url: "https://example.com/1" },
      { title: "http://example.com/2", url: "http://example.com/2" },
      { title: "Source 3", url: "https://example.com/3" },
      { title: "Source 4", url: "https://example.com/4" },
      { title: "Source 5", url: "https://example.com/5" }
    ]);
  });
});

describe("formatVerdictForWhatsApp", () => {
  it("formats verdict with WhatsApp *bold* syntax and sources", () => {
    const verdict = applyPostProcessingGuardrail(BASE_PREPROCESS, {
      ...BASE_AI,
      verifiedSources: [{ title: "Info Resmi", url: "https://example.go.id/info" }]
    });
    const text = formatVerdictForWhatsApp(verdict);

    expect(text).toContain("*Status:* Tidak ditemukan indikasi");
    expect(text).toContain("*Kategori:* legitimate");
    expect(text).toContain("*Skor Risiko:* 10/100");
    expect(text).toContain("*Confidence:* high");
    expect(text).toContain("*Alasan:*");
    expect(text).toContain("*Saran Tindakan:*");
    expect(text).toContain("*Sumber Terverifikasi:*");
    expect(text).toContain("- Info Resmi: https://example.go.id/info");
    expect(text).not.toContain("**");
    expect(text).not.toContain("###");
  });

  it("omits sources section when verifiedSources is empty", () => {
    const verdict = applyPostProcessingGuardrail(BASE_PREPROCESS, BASE_AI);
    const text = formatVerdictForWhatsApp(verdict);
    expect(text).not.toContain("*Sumber Terverifikasi:*");
  });

  it("truncates overly long messages cleanly to MAX_WHATSAPP_REPLY_LENGTH", () => {
    const verdict = applyPostProcessingGuardrail(BASE_PREPROCESS, {
      ...BASE_AI,
      alasan: "a".repeat(MAX_WHATSAPP_REPLY_LENGTH + 500)
    });
    const text = formatVerdictForWhatsApp(verdict);

    expect(text.length).toBeLessThanOrEqual(MAX_WHATSAPP_REPLY_LENGTH);
    expect(text.endsWith("...")).toBe(true);
  });
});
