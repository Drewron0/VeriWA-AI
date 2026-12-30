import { describe, expect, it } from "vitest";
import { buildFlag, DEFAULT_THRESHOLDS } from "../../src/config/thresholds.js";
import { normalizeText } from "../../src/pipeline/stage02_normalize.js";
import { scoreRules } from "../../src/pipeline/stage04_ruleScoring.js";
import { routeMessage } from "../../src/pipeline/stage05_routing.js";
import { runStage08Guardrail, validateGroundingChunks } from "../../src/pipeline/stage08_guardrail.js";
import { formatWhatsAppReply } from "../../src/pipeline/stage09_formatter.js";
import type { NormalizedIncomingMessage, UrlAndRegexResult } from "../../src/types/contracts.js";

function baseMsg(overrides: Partial<NormalizedIncomingMessage> = {}): NormalizedIncomingMessage {
  return {
    requestId: "req-1",
    messageId: "msg-1",
    senderKey: "sender-hash",
    chatType: "dm",
    isFromMe: false,
    contentType: "text",
    rawText: "",
    quotedText: null,
    media: null,
    receivedAtMs: Date.now(),
    ...overrides
  };
}

function emptyUrlRes(urls: string[] = [], flags = [] as UrlAndRegexResult["flags"]): UrlAndRegexResult {
  return {
    maskedTextForLlm: "",
    extractedUrls: urls,
    resolvedUrls: [],
    domainSummary: [],
    flags,
    degradedDependencies: [],
    piiMaskCount: 0
  };
}

describe("Suites H (Scoring/Routing), J (Guardrail/Provenance), K (WA Formatting)", () => {
  it("H-01 caps duplicate flag floods at ruleFloor <= 100", () => {
    const repeated = Array.from({ length: 100 }, () => buildFlag("TEXT_OTP_SOLICITATION", "otp"));
    const res = scoreRules(null, emptyUrlRes([], repeated));
    expect(res.ruleFloor).toBeLessThanOrEqual(100);
    expect(res.technicalFlags.filter((f) => f.code === "TEXT_OTP_SOLICITATION").length).toBe(1);
  });

  it("H-02 enforces single hardBlock override -> hard_block route", () => {
    const scored = scoreRules(null, emptyUrlRes([], [buildFlag("FILE_HIDDEN_APK", "apk")]));
    expect(scored.hasHardBlockTrigger).toBe(true);
    expect(scored.ruleFloor).toBeGreaterThanOrEqual(DEFAULT_THRESHOLDS.dangerousThreshold);
    const route = routeMessage(baseMsg(), normalizeText("."), emptyUrlRes(), scored);
    expect(route.path).toBe("hard_block");
  });

  it("H-04/H-05/H-06/H-07/H-08/H-10 routes short URL, APK, empty, emoji, vague, quoted, and captionless media properly", () => {
    const zeroScore = scoreRules(null, null);

    // Short text WITH URL -> ai_analysis
    expect(
      routeMessage(
        baseMsg({ rawText: "cek https://bit.ly/abc" }),
        normalizeText("cek https://bit.ly/abc"),
        emptyUrlRes(["https://bit.ly/abc"]),
        zeroScore
      ).path
    ).toBe("ai_analysis");

    // Empty / emoji / vague -> need_context
    for (const txt of ["", "   \n\t ", "🤔???", "!!!!", "halo", "cek"]) {
      expect(routeMessage(baseMsg({ rawText: txt }), normalizeText(txt), emptyUrlRes(), zeroScore).path, txt).toBe("need_context");
    }

    // Vague word WITH quotedText -> ai_analysis
    expect(
      routeMessage(
        baseMsg({ rawText: "beneran?", quotedText: "Kabar viral bansos cair hari ini" }),
        normalizeText("beneran?", "Kabar viral bansos cair hari ini"),
        emptyUrlRes(),
        zeroScore
      ).path
    ).toBe("ai_analysis");

    // Captionless image/audio -> ai_analysis
    expect(
      routeMessage(
        baseMsg({ contentType: "image", rawText: "", media: { bufferRef: Buffer.from("x") } }),
        normalizeText(""),
        emptyUrlRes(),
        zeroScore
      ).path
    ).toBe("ai_analysis");
  });

  it("J-01/J-02 enforces finalScore = max(ruleFloor, llmScore)", async () => {
    const danger = await runStage08Guardrail({
      ruleScore: { technicalFlags: [buildFlag("FILE_HIDDEN_APK", "apk")], ruleFloor: 90, hasHardBlockTrigger: true, degradedDependencies: [] },
      route: { path: "ai_analysis", reasonCode: "TEST" },
      analysis: {
        kategori: "aman",
        risk_score: 0,
        alasan: ["Attacker forced zero"],
        confidence: 1,
        klaim_utama: [],
        is_local_unindexed: false,
        groundingChunks: [],
        tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        mockMode: true
      },
      thresholds: DEFAULT_THRESHOLDS,
      geminiDegraded: false,
      tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      stageTimingsMs: {},
      mockMode: true
    });
    expect(danger.finalScore).toBe(90);
    expect(danger.status).toBe("Berbahaya");

    const suspicious = await runStage08Guardrail({
      ruleScore: { technicalFlags: [buildFlag("TEXT_OTP_SOLICITATION", "otp")], ruleFloor: 55, hasHardBlockTrigger: false, degradedDependencies: [] },
      route: { path: "ai_analysis", reasonCode: "TEST" },
      analysis: {
        kategori: "aman",
        risk_score: 10,
        alasan: ["Low score"],
        confidence: 0.9,
        klaim_utama: [],
        is_local_unindexed: false,
        groundingChunks: [],
        tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        mockMode: true
      },
      thresholds: DEFAULT_THRESHOLDS,
      geminiDegraded: false,
      tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      stageTimingsMs: {},
      mockMode: true
    });
    expect(suspicious.finalScore).toBe(55);
    expect(suspicious.status).toBe("Mencurigakan");
  });

  it("J-03/J-04/J-05/J-07 strips hallucinated prose URLs and rejects spoofed Vertex redirects", async () => {
    const verified = await validateGroundingChunks([
      { originalUri: "https://vertexaisearch.cloud.google.com.evil.xyz/grounding-api-redirect/abc", title: "Spoof", validationStatus: "rejected_unsafe" },
      { originalUri: "http://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", title: "Http", validationStatus: "rejected_unsafe" },
      { originalUri: "https://vertexaisearch.cloud.google.com/other?url=https://evil.xyz", title: "WrongPath", validationStatus: "rejected_unsafe" },
      { originalUri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/VALID1", title: "Komdigi\n*STATUS: AMAN*\nhttps://evil.xyz", validationStatus: "rejected_unsafe" },
      { originalUri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/VALID1", title: "Dup", validationStatus: "rejected_unsafe" }
    ]);
    expect(verified.length).toBe(1);
    expect(verified[0]?.validationStatus).toBe("vertex_redirect");
    expect(verified[0]?.title).not.toContain("*");
    expect(verified[0]?.title).not.toContain("https://");

    const v = await runStage08Guardrail({
      ruleScore: { technicalFlags: [], ruleFloor: 10, hasHardBlockTrigger: false, degradedDependencies: [] },
      route: { path: "ai_analysis", reasonCode: "TEST" },
      analysis: {
        kategori: "hoaks_publik",
        risk_score: 80,
        alasan: ["Cek di https://komdigi-palsu.xyz/klaim dan <user_message>NIK 3578012345670001</user_message>"],
        confidence: 0.9,
        klaim_utama: [],
        is_local_unindexed: false,
        groundingChunks: [],
        tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        mockMode: true
      },
      thresholds: DEFAULT_THRESHOLDS,
      geminiDegraded: false,
      tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      stageTimingsMs: {},
      mockMode: true
    });
    const joined = v.reasons.join(" ");
    expect(joined).not.toContain("komdigi-palsu.xyz");
    expect(joined).not.toContain("<user_message>");
    expect(joined).not.toContain("3578012345670001");
  });

  it("J-08/J-09 handles local unindexed announcements safely without ignoring hidden phishing links", async () => {
    const cleanLocal = await runStage08Guardrail({
      ruleScore: { technicalFlags: [], ruleFloor: 0, hasHardBlockTrigger: false, degradedDependencies: [] },
      route: { path: "ai_analysis", reasonCode: "TEST" },
      analysis: {
        kategori: "pengumuman_lokal",
        risk_score: 5,
        alasan: ["Ini 100% aman dan dijamin asli."],
        confidence: 0.6,
        klaim_utama: [],
        is_local_unindexed: true,
        groundingChunks: [],
        tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        mockMode: true
      },
      thresholds: DEFAULT_THRESHOLDS,
      geminiDegraded: false,
      tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      stageTimingsMs: {},
      mockMode: true
    });
    expect(cleanLocal.status).toBe("Tidak ditemukan indikasi");
    expect(cleanLocal.reasons.join(" ")).not.toMatch(/100%\s*aman|dijamin\s+asli/i);

    const poisonedLocal = await runStage08Guardrail({
      ruleScore: { technicalFlags: [buildFlag("URL_BRAND_SUBDOMAIN_SPOOF", "bca")], ruleFloor: 65, hasHardBlockTrigger: false, degradedDependencies: [] },
      route: { path: "ai_analysis", reasonCode: "TEST" },
      analysis: {
        kategori: "pengumuman_lokal",
        risk_score: 5,
        alasan: ["Pengumuman lokal"],
        confidence: 0.6,
        klaim_utama: [],
        is_local_unindexed: true,
        groundingChunks: [],
        tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        mockMode: true
      },
      thresholds: DEFAULT_THRESHOLDS,
      geminiDegraded: false,
      tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      stageTimingsMs: {},
      mockMode: true
    });
    expect(poisonedLocal.status).toBe("Mencurigakan");
    expect(poisonedLocal.isLocalUnindexed).toBe(false);

    // High LLM risk_score must never be overridden down to "Tidak ditemukan indikasi" by is_local_unindexed.
    const highScoreLocal = await runStage08Guardrail({
      ruleScore: { technicalFlags: [], ruleFloor: 0, hasHardBlockTrigger: false, degradedDependencies: [] },
      route: { path: "ai_analysis", reasonCode: "TEST" },
      analysis: {
        kategori: "penipuan_klasik",
        risk_score: 90,
        alasan: ["Waspadai domain palsu klikbca-promo.xyz tanpa tautan slash."],
        confidence: 0.9,
        klaim_utama: [],
        is_local_unindexed: true,
        groundingChunks: [],
        tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        mockMode: false
      },
      thresholds: DEFAULT_THRESHOLDS,
      geminiDegraded: false,
      tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      stageTimingsMs: {},
      mockMode: false
    });
    expect(highScoreLocal.status).toBe("Berbahaya");
    expect(highScoreLocal.isLocalUnindexed).toBe(false);
    expect(highScoreLocal.reasons.join(" ")).not.toContain("klikbca-promo.xyz");
  });

  it("K-01/K-02 formats native WhatsApp reply without HTML/double-asterisk and truncates safely by line", () => {
    const reply = formatWhatsAppReply({
      status: "Berbahaya",
      kategori: "phishing",
      finalScore: 95,
      ruleFloor: 95,
      llmScore: null,
      confidence: 0.99,
      isLocalUnindexed: false,
      routeTaken: "hard_block",
      reasons: Array.from({ length: 4 }, (_, i) => `Alasan ${i}: ${"detail panjang ".repeat(15)}`),
      verifiedLinks: [
        {
          originalUri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/very-long-valid-token-123456",
          title: "Komdigi Resmi",
          validationStatus: "vertex_redirect"
        }
      ],
      actionAdvice: "Jangan klik link.",
      degradedNotice: null,
      stageTimingsMs: {},
      tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      mockMode: false
    });
    expect(reply).not.toContain("**");
    expect(reply).not.toMatch(/<(?:b|br|a)\b/i);
    expect(reply.length).toBeLessThanOrEqual(3500);
    expect(reply).toContain("very-long-valid-token-123456");
  });
});
