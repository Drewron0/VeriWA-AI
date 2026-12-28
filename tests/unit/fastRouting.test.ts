import fs from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { DATA_DIR } from "../../src/data/catalogs.js";
import { createLiveGeminiClient } from "../../src/adapters/geminiClient.js";
import { readFast, type DecisionEvent } from "../../src/adapters/decision.js";
import type { GeminiReasonInput } from "../../src/types/contracts.js";

const voice = fs.readFileSync(path.join(DATA_DIR, "eval/evidence/R-38.ogg"));
const media = { mimeDeclared: "audio/ogg", bufferRef: voice };
const input: GeminiReasonInput = {
  requestId: "test", contentType: "text", maskedText: "Saya sudah menolak.",
  quotedMaskedText: null, domainSummary: [], technicalFlags: [], degradedDependencies: [], media: null
};

const analyze = (message: GeminiReasonInput, ...outputs: unknown[]) => run(false, message, ...outputs);
async function run(localRouting: boolean, message: GeminiReasonInput, ...outputs: unknown[]) {
  const events: DecisionEvent[] = [];
  const fetchFn = vi.fn<typeof fetch>(async () => Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(outputs.shift()) }] } }],
    usageMetadata: { totalTokenCount: 17 }
  }));
  const client = createLiveGeminiClient({
    model: "test", apiKey: "fake", timeoutMs: 500, adaptive: true, fastRouting: true,
    localRouting, optimized: true, disableSearch: true, fetchFn, onDecisionEvent: event => events.push(event)
  });
  const result = await client.reasonWithGrounding(message);
  return { result, events, calls: fetchFn.mock.calls.map(([,opts]) => JSON.parse(String(opts?.body))) };
}

it("rejects missing audio evidence and detects contradictory secret requests", () => {
  expect(readFast('{"jenis":"aman","risiko":0,"yakin":9}', true)).toBeNull();
  expect(readFast('{"tindakan":"kirim sandi","jenis":"aman","risiko":0,"yakin":9}', true)?.conflict).toBe(true);
  expect(readFast('{"tindakan":"jangan kirim sandi","jenis":"larangan","risiko":0,"yakin":9}', true)?.conflict).toBe(false);
});

it("keeps original audio on both passes without logging private evidence", async () => {
    const { result, calls, events } = await analyze({ ...input, contentType: "audio", media },
      { tindakan: "titip uang tunai", jenis: "bayar_pribadi", risiko: 2, yakin: 9 },
      { tindakanTerakhir: "bayar ke saya", tujuan: "pribadi", tindakan: "bayar", risikoPenulisM: 85, jenis: "uang", yakin: 9 });
    expect(events).toContainEqual({ reason: "voice_original" });
    expect(events).toContainEqual({ reason: "conflict" });
    const buffers = calls.map(c => c.contents[0].parts[1].inlineData.data);
    expect(JSON.stringify([events, result])).not.toContain("titip uang tunai");
    expect(buffers[0]).toEqual(voice.toString("base64"));
    expect(buffers[1]).toEqual(voice.toString("base64"));
    expect(result.tokenUsage.totalTokens).toBe(34);
    expect(JSON.parse(result.rawAnalysisText).risk_score).toBe(85);
  }
);

it("uses the short response for plain text and retains both scores for quotes", async () => {
  const plain = await analyze(input, { jenis: "aman", risiko: 3, yakin: 9 });
  expect(plain.calls).toHaveLength(1);
  expect(plain.calls[0].generationConfig.responseSchema.required).toEqual(["jenis", "risiko", "yakin"]);
  const quoted = await analyze({ ...input, quotedMaskedText: "Bayar lewat calo" },
    { risikoKutipanQ: 91, sikap: "tolak", risikoPenulisM: 3, yakin: 9, jenis: "uang" });
  expect(quoted.calls[0].generationConfig.responseSchema.required).toContain("risikoKutipanQ");
  expect(JSON.parse(quoted.result.rawAnalysisText).risk_score).toBe(3);
});

it("does not accept ambiguous, incomplete or out-of-range responses", () => {
  for (const raw of ['{}', '{"risiko":95,"risiko":0,"jenis":"aman","yakin":10}',
    '{"risiko":-1,"jenis":"aman","yakin":10}', '{"risiko":0,"jenis":"aman","yakin":20}',
    '{"risiko":0,"jenis":"minta_sandi","yakin":10}']) expect(readFast(raw, false)).toBeNull();
});

it("accepts a consistent voice action with a single upload", async () => {
  const { result, calls } = await run(true, { ...input, contentType: "audio", media },
    { aksi: "ambil_akses", risiko: 90, yakin: 9 });
  expect(calls).toHaveLength(1);
  expect(JSON.parse(result.rawAnalysisText).kategori).toBe("phishing");
});

it.each([
  { aksi: "minta_rahasia", risiko: 0, yakin: 10 },
  { aksi: "melarang", risiko: 90, yakin: 9 },
  { aksi: "rutin", risiko: 3, yakin: 4 },
  { aksi: "ambigu", risiko: 0, yakin: 10 },
  { aksi: "rutin", risiko: 39, yakin: 9 },
  { aksi: "rutin", risiko: -1, yakin: 9 }
])("escalates uncertain audio directly to full review for %j", async answer => {
  const { result, calls, events } = await run(true, { ...input, contentType: "audio", media }, answer,
    { kategori: "phishing", risk_score: 89, confidence: .9, alasan: ["Permintaan sandi"], is_local_unindexed: false });
  expect(calls).toHaveLength(2);
  expect(events.filter(e => "stage" in e).map(e => e.stage)).toEqual(["context", "analysis"]);
  for (const call of calls) expect(call.contents[0].parts[1].inlineData.data).toEqual(voice.toString("base64"));
  expect(result.tokenUsage.totalTokens).toBe(34);
  expect(JSON.parse(result.rawAnalysisText).risk_score).toBe(89);
});
