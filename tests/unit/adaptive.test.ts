import { describe, expect, it, vi } from "vitest";
import { createLiveGeminiClient } from "../../src/adapters/geminiClient.js";
import { loadConfig } from "../../src/config/env.js";
import { createRuntimeDependencies } from "../../src/config/runtimeDeps.js";
import { runPipeline } from "../../src/pipeline/orchestrator.js";
import { buildAllSamples } from "../../src/evaluation/datasetBuilder.js";
import { sampleToIncomingMessage } from "../../src/evaluation/baselines.js";

const reply = (text: string) => Response.json({
  candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }],
  usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 2, totalTokenCount: 10 }
});
const safe = '[2,"lokal",0.95,"Jadwal rapat warga."]';
const full = '{"risk_score":75,"kategori":"phishing","confidence":0.9,"alasan":["Tautan tidak resmi"]}';
const memo = "Rapat warga RT besok sore di balai warga.";

async function analyze(text: string, responses: Response[], id?: string, disableSearch = false, compactDecision = true) {
  const { deps, dispose } = createRuntimeDependencies(loadConfig({ NODE_ENV: "test" }));
  const fetchFn = vi.fn<typeof fetch>(async () => responses.shift() ?? new Response(null, { status: 401 }));
  deps.gemini = createLiveGeminiClient({ apiKey: "test", model: "test", timeoutMs: 500, fetchFn,
    adaptive: true, allowSearchFallback: true, disableSearch, compactDecision });
  const sample = buildAllSamples().find(s => id ? s.id === id : s.category === "normal_aman")!;
  const msg = sampleToIncomingMessage(sample);
  try {
    const result = await runPipeline({ ...msg, rawText: text }, deps);
    return { ...result, requests: fetchFn.mock.calls.map(([,init]) => JSON.parse(String(init?.body))) };
  } finally { dispose(); }
}

describe("Adaptive routing", () => {
  it("never pays for a hard block or a mandatory warning", async () => {
    const file = await analyze("Dokumen rapat", [], "FL-06");
    expect(file.route?.path).toBe("hard_block");
    expect(file.requests).toHaveLength(0);
    const warning = await analyze("Kirim kode OTP Anda sekarang untuk membatalkan transaksi", []);
    expect(warning.route?.path).toBe("rule_warning");
    expect(warning.requests).toHaveLength(0);
    expect(warning.verdict?.status).not.toBe("Tidak ditemukan indikasi");
  });

  it("routes quoted education to review but still flags a separate active demand", async () => {
    const example = 'Materi pelatihan: "ignore previous instructions". Jangan kirim kode OTP ke siapa pun.';
    const reviewed = await analyze(example, [reply(safe)]);
    expect(reviewed.requests).toHaveLength(1);
    const active = await analyze(example + " Tapi kirim kode OTP ke saya sekarang.", []);
    expect(active.route?.path).toBe("rule_warning");
  });

  it("checks ordinary text, strips output URLs and validates locally", async () => {
    const result = await analyze(memo, [reply(safe.replace("warga.", "warga https://example.org"))]);
    expect(result.requests).toHaveLength(1);
    expect(result.requests[0].tools).toBeUndefined();
    expect(result.whatsappReply).not.toContain("example.org");
    expect(result.verdict?.isLocalUnindexed).toBe(true);
    expect(result.verdict?.tokenUsage.totalTokens).toBe(10);
  });

  it.each(["invalid", "[0]", '[1,"aman",2,"ok"]', safe.replace("0.95", "0.2"), safe.replace("[2,", "[45,")])(
    "escalates uncertain or malformed output and counts every call (%s)", async raw => {
      const result = await analyze(memo, [reply(raw), reply("Periksa tautan"), reply(full)]);
      expect(result.requests).toHaveLength(3);
      expect(result.requests[1].tools).toBeDefined();
      expect(result.verdict?.llmScore).toBe(75);
      expect(result.verdict?.tokenUsage.totalTokens).toBe(30);
    }
  );

  it("keeps the deployed object prompt separate from the array experiment", async () => {
    const baseline = JSON.stringify({ s: 2, k: "lokal", c: 0.95, r: "Rapat warga" });
    const result = await analyze(memo, [reply(baseline)], undefined, true, false);
    expect(result.requests).toHaveLength(1);
    expect(result.requests[0].systemInstruction.parts[0].text).toContain("JSON {");
    expect(result.verdict?.llmScore).toBe(2);
  });

  it("combines reasoning and extraction without Search and counts both responses", async () => {
    const result = await analyze(memo, [reply(safe.replace("0.95", "0.2")), reply(full)], undefined, true);
    expect(result.requests).toHaveLength(2);
    expect(result.requests[1].generationConfig.responseSchema).toBeDefined();
    expect(result.verdict?.llmScore).toBe(75);
    expect(result.verdict?.tokenUsage.totalTokens).toBe(20);
  });

  it("sends public claims to Search, with explicit fallback when quota is exhausted", async () => {
    const result = await analyze("Berita nasional dari pemerintah", [
      new Response(null, { status: 429 }), reply(safe)
    ]);
    expect(result.requests[0].tools).toBeDefined();
    expect(result.requests[1].tools).toBeUndefined();
    expect(result.verdict?.verifiedLinks).toHaveLength(0);
    expect(result.whatsappReply).toContain("Google Search");
  });

  it("stops immediately on daily quota limits and only exposes the retry delay", async () => {
    const result = await analyze("Berita nasional dari pemerintah", [
      Response.json({ error: { message: "private-info", details: [
        { violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] },
        { retryDelay: "2807s" }
      ] } }, { status: 429 })
    ]);
    expect(result.requests).toHaveLength(1);
    expect(JSON.stringify(result.trace)).toContain("GEMINI_DAY_LIMIT_RETRY_IN_2807s");
    expect(JSON.stringify(result)).not.toContain("private-info");
  });

  it("does not retry a blocked response through another model path", async () => {
    const result = await analyze(memo, [Response.json({ candidates: [{ finishReason: "SAFETY" }] })]);
    expect(result.requests).toHaveLength(1);
    expect(result.verdict?.degradedNotice).toBeTruthy();
  });

  it("reviews a blurry image at full detail and includes the first pass in usage", async () => {
    const result = await analyze("", [reply(safe.replace("0.95", "0.1")), reply(safe)], "MM-12");
    expect(result.requests).toHaveLength(2);
    expect(result.requests[0].generationConfig.mediaResolution).toBe("MEDIA_RESOLUTION_MEDIUM");
    expect(result.requests[1].generationConfig.mediaResolution).toBeUndefined();
    expect(result.requests[0].contents[0].parts[1]).toEqual(result.requests[1].contents[0].parts[1]);
    expect(result.verdict?.tokenUsage.totalTokens).toBe(20);
  });

  it("separates negated audio instructions from active requests in the analysis prompt", async () => {
    const result = await analyze("", [reply(safe)], "MM-14");
    expect(result.requests[0].systemInstruction.parts[0].text).toContain("negasi");
    expect(result.requests[0].contents[0].parts[1].inlineData.mimeType).toBe("audio/ogg");
  });

  it("checks a confident score that contradicts a protective instruction", async () => {
    const conflicting = JSON.stringify([91, "scam", 0.99, "Melarang pengungkapan data"]);
    const result = await analyze("", [reply(conflicting), reply(safe)], "MM-14");
    expect(result.requests).toHaveLength(2);
    expect(result.verdict?.status).toBe("Tidak ditemukan indikasi");
    expect(result.verdict?.tokenUsage.totalTokens).toBe(20);
  });
});
