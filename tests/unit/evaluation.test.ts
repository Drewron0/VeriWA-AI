import { describe, expect, it, vi } from "vitest";
import { buildAllSamples, splitGroupedStratified } from "../../src/evaluation/datasetBuilder.js";
import { calibrate, classify } from "../../src/evaluation/calibrate.js";
import { buildMediaFromSample, type SystemPrediction } from "../../src/evaluation/baselines.js";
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
      const parts = bodies.map(b => b.contents[0].parts[1].inlineData);
      expect(parts[0]).toEqual(parts[1]);
      expect(parts[0].data).toEqual(media.bufferRef!.toString("base64"));
      unique.add(parts[0].data);
    }
    expect(unique.size).toBe(15);
  });
});
