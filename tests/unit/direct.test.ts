import fs from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { DATA_DIR } from "../../src/data/catalogs.js";
import { createLiveGeminiClient } from "../../src/adapters/geminiClient.js";
import { type DecisionEvent } from "../../src/adapters/decision.js";
import type { GeminiReasonInput } from "../../src/types/contracts.js";

const voice = fs.readFileSync(path.join(DATA_DIR, "eval/evidence/R-38.ogg"));
const media = { mimeDeclared: "audio/ogg", bufferRef: voice };
const input: GeminiReasonInput = {
  requestId: "test", contentType: "text", maskedText: "Saya sudah menolak.",
  quotedMaskedText: null, domainSummary: [], technicalFlags: [], degradedDependencies: [], media: null
};

const analyze = (message: GeminiReasonInput, ...outputs: unknown[]) => run(true, message, ...outputs);
function run(localRouting: boolean, message: GeminiReasonInput, ...outputs: unknown[]) {
  return classify(localRouting, false, message, ...outputs);
}

async function classify(localRouting: boolean, voiceIntent: boolean | "classifyFirst" | "roleFirst", message: GeminiReasonInput, ...outputs: unknown[]) {
  const events: DecisionEvent[] = [];
  const fetchFn = vi.fn<typeof fetch>(async () => Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(outputs.shift()) }] } }],
    usageMetadata: { totalTokenCount: 17 }
  }));
  const client = createLiveGeminiClient({
    model: "test", apiKey: "fake", timeoutMs: 500, adaptive: true, fastRouting: true,
    voiceIntent, ...(voiceIntent === "roleFirst" ? { thinkingBudget: 256 } : {}), localRouting, intentRouting: true, roleAware: true, directRouting: true, optimized: true, disableSearch: true, fetchFn, onDecisionEvent: event => events.push(event)
  });
  const result = await client.reasonWithGrounding(message);
  return { result, events, calls: fetchFn.mock.calls.map(([,opts]) => JSON.parse(String(opts?.body))) };
}



const note = { ...input, contentType: "audio" as const, maskedText: "Pesan suara", media };

const clean = { score: 5, yakin: 9, jenis: "pesan" };
const full = { kategori: "phishing", risk_score: 85, confidence: .9, alasan: ["Permintaan data"] };

it("scores the entire voice note once with a numeric decision", async () => {
  const { calls, result } = await analyze(note, clean);
  expect(calls).toHaveLength(1);
  expect(calls[0].contents[0].parts[1].inlineData.data).toBe(voice.toString("base64"));
  expect(JSON.parse(result.rawAnalysisText).risk_score).toBe(5);
  expect(result.tokenUsage.totalTokens).toBe(17);
});

it.each([{...clean, yakin: 3}, {...clean, score: 40}, {...clean, jenis: "tidak_jelas"},
  {...clean, jenis: "injeksi"}, {...clean, score: 105}, {score: 0}])(
  "does not clear ambiguous or contradictory audio %j", async answer => {
    const { calls, result } = await analyze(note, answer, full);
    expect(calls).toHaveLength(2);
    expect(result.tokenUsage.totalTokens).toBe(34);
    expect(JSON.parse(result.rawAnalysisText).risk_score).toBe(85);
  });

it("preserves context when the caption solicits credentials", async () => {
  const r = await analyze({ ...note, maskedText: "Bacakan OTP ke saya" }, clean, full);
  expect(r.calls).toHaveLength(2);
  expect(JSON.parse(r.result.rawAnalysisText).kategori).toBe("phishing");
});

it("does not generalize a low-risk correction to a new demand", async () => {
  const message = { ...input, maskedText: "Kabar itu sudah dibantah. Cek sumber resmi." };
  const topic = { aksi: "hoaks", risiko: 5, yakin: 9 };
  const r = await analyze(message, topic);
  expect(r.calls).toHaveLength(1);
  expect(JSON.parse(r.result.rawAnalysisText).kategori).toBe("aman");
  const changed = await analyze({ ...message, maskedText: "Kabar itu salah. Sebarkan pesan ini!" },
    topic, { ...clean, jenis: "hoaks", score: 80 });
  expect(changed.calls).toHaveLength(2);
  expect(JSON.parse(changed.result.rawAnalysisText).risk_score).toBe(80);
});

it("bounds small first attempts but keeps the full retry and same evidence", async () => {
  const timeouts = vi.spyOn(AbortSignal, "timeout");
  try {
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(Response.json({ candidates: [{ finishReason: "STOP",
        content: { parts: [{ text: JSON.stringify(clean) }] } }] }));
    const client = createLiveGeminiClient({ model: "test", apiKey: "fake", timeoutMs: 8000,
      adaptive: true, fastRouting: true, localRouting: true, intentRouting: true, roleAware: true,
      directRouting: true, shortFirstAttempt: true, optimized: true, disableSearch: true, fetchFn });
    const result = await client.reasonWithGrounding(note);
    expect(result.directJson).toBe(true);
    expect(timeouts.mock.calls.map(x => x[0])).toEqual([6000, 8000]);
    expect(fetchFn.mock.calls[0]?.[1]?.body).toBe(fetchFn.mock.calls[1]?.[1]?.body);
    await client.reasonWithGrounding({ ...note, signal: AbortSignal.abort() });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  } finally { timeouts.mockRestore(); }
});

it("retains the complete voice note and score in compact mode", async () => {
  const { calls, result } = await classify(true, true, note, [85, 9, "pesan"]);
  expect(calls).toHaveLength(1);
  expect(calls[0].generationConfig.responseJsonSchema.prefixItems).toHaveLength(3);
  expect(calls[0].contents[0].parts[1].inlineData.data).toBe(voice.toString("base64"));
  expect(JSON.parse(result.rawAnalysisText).risk_score).toBe(85);
});

it.each([[5, 2, "pesan"], [40, 9, "pesan"], [0, 10, "injeksi"], [1, 9, "tidak_jelas"],
  [0, 9, "unknown"], [0, 11, "pesan"], [0, 9, "pesan", 7], ["0", 9, "pesan"]])(
  "rechecks uncertain or invalid voice tuples %j", async (...tuple) => {
    const { calls, result } = await classify(true, true, note, tuple, full);
    expect(calls.length).toBeGreaterThan(1);
    expect(JSON.parse(result.rawAnalysisText).risk_score).toBe(85);
  });

it("classifies the advised action before scoring a recording", async () => {
  const { calls, result } = await classify(true, "classifyFirst", note, ["pencegahan", 10, 9]);
  expect(calls).toHaveLength(1);
  expect(calls[0].systemInstruction.parts[0].text).toContain("niat pembicara");
  expect(calls[0].systemInstruction.parts[0].text).toContain("verifikasi");
  expect(calls[0].generationConfig.responseJsonSchema.prefixItems[0].enum).toContain("penipuan");
  expect(JSON.parse(result.rawAnalysisText).risk_score).toBe(10);
});

it.each([["penipuan", 0, 9], ["tidak_jelas", 0, 10], ["pesan", 10, 10], ["rutin", 1, 4]])(
  "does not accept an unsafe action-first result %j", async (...tuple) => {
    const { calls, result } = await classify(true, "classifyFirst", note, tuple, full);
    expect(calls.length).toBeGreaterThan(1);
    expect(JSON.parse(result.rawAnalysisText).risk_score).toBe(85);
  });

it("never reduces a high risk score because of a protective label", async () => {
  const { result } = await classify(true, "classifyFirst", note, ["pencegahan", 90, 9]);
  expect(JSON.parse(result.rawAnalysisText).risk_score).toBe(90);
});

it("supports opt-in roleFirst pragmatic schema and thinkingBudget", async () => {
  const { calls, result } = await classify(true, "roleFirst", note, ["melarang", true, 0, 10]);
  expect(calls).toHaveLength(1);
  expect(calls[0].generationConfig.thinkingConfig).toEqual({ thinkingBudget: 256 });
  expect(calls[0].generationConfig.responseJsonSchema.prefixItems[0].enum).toEqual([
    "meminta", "melarang", "melaporkan", "rutin"
  ]);
  expect(JSON.parse(result.rawAnalysisText).risk_score).toBe(0);
});

it("preserves safety invariants for roleFirst contradictions and high scores", async () => {
  const high = await classify(true, "roleFirst", note, ["melarang", true, 90, 9]);
  expect(JSON.parse(high.result.rawAnalysisText).risk_score).toBe(90);

  const contradicted = await classify(true, "roleFirst", note, ["meminta", true, 10, 9], full);
  expect(contradicted.calls.length).toBeGreaterThan(1);
  expect(JSON.parse(contradicted.result.rawAnalysisText).risk_score).toBe(85);
});
