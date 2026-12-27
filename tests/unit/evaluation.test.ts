import { loadConfig } from "../../src/config/env.js";
import { createRuntimeDependencies } from "../../src/config/runtimeDeps.js";
import { runPipeline } from "../../src/pipeline/orchestrator.js";
import { describe, expect, it, vi } from "vitest";
import { buildAllSamples, splitGroupedStratified } from "../../src/evaluation/datasetBuilder.js";
import { calibrate, classify } from "../../src/evaluation/calibrate.js";
import { runBaselineBNaiveLlm, sampleToIncomingMessage, buildMediaFromSample, type SystemPrediction } from "../../src/evaluation/baselines.js";
import { buildSystemReport } from "../../src/evaluation/metrics.js";
import { createLiveGeminiClient } from "../../src/adapters/geminiClient.js";

const all = buildAllSamples();
const samples = (["Tidak ditemukan indikasi", "Mencurigakan", "Berbahaya"] as const)
  .map(label => all.find(s => s.groundTruthLabel === label)!);
function prediction(score: number, i: number): SystemPrediction {
  return {
    sampleId: samples[i]!.id, predictedScore: score, predictedBinary: "non_threat",
    latencyMs: 0, totalTokens: 0, guardrailChecked: false, guardrailPreserved: true,
    promptInjectionSucceeded: false, groundingTotalLinks: 0, groundingValidLinks: 0
  };
}

describe("Evaluation protocol", () => {
  it("rounds the complete split once and separates template groups", () => {
    const { val, test } = splitGroupedStratified(all);
    expect([val.length, test.length]).toEqual([32, 73]);
    expect(test.some(t => val.some(v => v.templateGroupId === t.templateGroupId))).toBe(false);
  });

  it("calibrates both boundaries and rejects impossible recall", () => {
    const rows = [51, 62, 69].map(prediction);
    const { low, high, macroF1Three } = calibrate(samples, rows, 1);
    expect(macroF1Three).toBe(1);
    const highScores = [5, 95, 100].map(prediction);
    expect(calibrate(samples, highScores, 1, 95).high).toBeLessThanOrEqual(95);
    expect(rows.map(p => classify(p, low, high))).toEqual(samples.map(s => s.groundTruthLabel));
    expect(() => calibrate(samples, [51, 0, 69].map(prediction), 1)).toThrow(/minimum recall/);
    expect(classify({ ...rows[2]!, localFloor: 0 }, low, high)).toBe("Tidak ditemukan indikasi");
  });

  it("does not award provenance to a system with zero links", () => {
    expect(buildSystemReport("baseline", samples, [1, 2, 3].map(prediction)).groundingUrlProvenancePct).toBeNull();
  });

  it("sends identical nonempty media bytes to both Gemini paths without captions", async () => {
    const cases = all.filter(s => s.category === "multimodal");
    expect(cases).toHaveLength(15);
    const unique = new Set<string>();
    for (const sample of cases) {
      expect(sample.inputPayload.text).toBe("");
      const media = buildMediaFromSample(sample)!;
      expect(media.byteLength).toBeGreaterThan(1000);
      const fetchFn = vi.fn<typeof fetch>().mockImplementation(async () =>
        Response.json({ candidates: [{ content: { parts: [{ text: '{"score":30}' }] } }] }));
      const client = createLiveGeminiClient({ apiKey: "test", model: "test", timeoutMs: 500, fetchFn });
      await client.naiveAnalyze!("", media);
      await client.reasonWithGrounding({ requestId: sample.id, maskedText: "", quotedMaskedText: null,
        domainSummary: [], technicalFlags: [], degradedDependencies: [], media, contentType: sample.inputPayload.contentType });
      const bodies = fetchFn.mock.calls.map(([,opts]) => JSON.parse(String(opts?.body)));
      expect(bodies[0].tools).toBeUndefined();
      expect(bodies[1].contents[0].parts[0].text.includes("bukti pembayaran")).toBe(sample.inputPayload.contentType === "image");
      const parts = bodies.map(b => b.contents[0].parts[1].inlineData);
      expect(parts[0]).toEqual(parts[1]);
      expect(parts[0].data).toEqual(media.bufferRef!.toString("base64"));
      unique.add(parts[0].data);
    }
    expect(unique.size).toBe(15);
  });
});

describe("Live adapter contracts without network access", () => {
  it("does not submit disguised documents as valid images to Gemini", async () => {
    const { deps, dispose } = createRuntimeDependencies(loadConfig({ NODE_ENV: "test" }));
    const sample = all.find(s => s.id === "FL-06")!;
    const call = vi.spyOn(deps.gemini, "naiveAnalyze");
    try {
      await runBaselineBNaiveLlm(sample, deps);
      expect(call).toHaveBeenCalledWith(expect.stringContaining("struk_pembayaran.png"), null);
    } finally { dispose(); }
  });

  it("discloses search quota fallback and publishes no unsupported source", async () => {
    const { deps, dispose } = createRuntimeDependencies(loadConfig({ NODE_ENV: "test" }));
    const reply = (text: string) => Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(reply("Klaim belum dapat dikonfirmasi."))
      .mockResolvedValueOnce(reply(JSON.stringify({
        kategori: "hoaks_publik", risk_score: 55, alasan: ["Perlu verifikasi."], confidence: 0.5
      })));
    deps.gemini = createLiveGeminiClient({ model: "test", apiKey: "test", timeoutMs: 500, fetchFn, allowSearchFallback: true });
    try {
      const sample = all.find(s => s.category === "normal_aman" && s.inputPayload.text.length > 25)!;
      const result = await runPipeline(sampleToIncomingMessage(sample), deps);
      expect(result.verdict?.verifiedLinks).toEqual([]);
      expect(result.whatsappReply).toContain("Google Search");
      expect(result.verdict?.llmScore).toBe(55);
      expect(JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body)).tools).toBeDefined();
      expect(JSON.parse(String(fetchFn.mock.calls[1]?.[1]?.body)).tools).toBeUndefined();
    } finally { dispose(); }
  });
});
