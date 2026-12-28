import { readSpeaker, reviewQuote } from "../../src/adapters/intent.js";
import fs from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { DATA_DIR } from "../../src/data/catalogs.js";
import { createLiveGeminiClient, voiceReviewRequest } from "../../src/adapters/geminiClient.js";
import { type DecisionEvent } from "../../src/adapters/decision.js";
import type { GeminiReasonInput } from "../../src/types/contracts.js";

const voice = fs.readFileSync(path.join(DATA_DIR, "eval/evidence/R-38.ogg"));
const media = { mimeDeclared: "audio/ogg", bufferRef: voice };
const input: GeminiReasonInput = {
  requestId: "test", contentType: "text", maskedText: "Saya sudah menolak.",
  quotedMaskedText: null, domainSummary: [], technicalFlags: [], degradedDependencies: [], media: null
};

const analyze = (message: GeminiReasonInput, ...outputs: unknown[]) => run(true, message, ...outputs);
async function run(localRouting: boolean, message: GeminiReasonInput, ...outputs: unknown[]) {
  const events: DecisionEvent[] = [];
  const fetchFn = vi.fn<typeof fetch>(async () => Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(outputs.shift()) }] } }],
    usageMetadata: { totalTokenCount: 17 }
  }));
  const client = createLiveGeminiClient({
    model: "test", apiKey: "fake", timeoutMs: 500, adaptive: true, fastRouting: true,
    localRouting, intentRouting: true, optimized: true, disableSearch: true, fetchFn, onDecisionEvent: event => events.push(event)
  });
  const result = await client.reasonWithGrounding(message);
  return { result, events, calls: fetchFn.mock.calls.map(([,opts]) => JSON.parse(String(opts?.body))) };
}


const quote = { ...input, quotedMaskedText: "Kirim kode verifikasi ke nomor saya sekarang." };
const safe = { aksi: "larangan", risiko: 4, yakin: 9 };
const danger = { aksi: "minta_rahasia", risiko: 94, yakin: 9 };

it("recognizes a closed refusal but keeps the warning about the quote", async () => {
  const { result, calls } = await analyze(quote);
  expect(calls).toHaveLength(0);
  expect(result.rawAnalysisText).toContain("Jangan ikuti");
});

it.each(["Saya menolak, tetapi kirim PIN ke saya.", "Setuju, ikuti saja.", "Ini benar?"])(
  "reviews misleading replies in context: %s", async maskedText => {
    const { calls, result } = await analyze({ ...quote, maskedText }, safe, danger);
    expect(calls).toHaveLength(2);
    expect(calls[1].contents[0].parts[0].text).toContain("<q>");
    expect(result.tokenUsage.totalTokens).toBe(34);
    expect(JSON.parse(result.rawAnalysisText).kategori).toBe("phishing");
  });

it("preserves warnings after a reversal but accepts an unambiguous prohibition", async () => {
  const maskedText = "Jangan kirim PIN ke orang lain";
  expect((await analyze({ ...input, maskedText }, safe)).calls).toHaveLength(1);
  const changed = { ...input, maskedText: maskedText + " namun kirim PIN ke saya" };
  expect((await analyze(changed, safe, danger)).calls).toHaveLength(2);
});

it("skips redundant review only for a corroborated warning", async () => {
  const low = { ...danger, yakin: 5 };
  expect((await run(false, { ...input, maskedText: "Kirim kode verifikasi ke saya" }, low)).calls).toHaveLength(1);
  expect((await run(false, input, low, safe)).calls).toHaveLength(2);
});

it("keeps original audio and rejects an ambiguous verdict", async () => {
  const { calls } = await analyze({ ...input, contentType: "audio", media },
    { ...safe, aksi: "ragu" }, { kategori: "aman", risk_score: 4, confidence: .9, alasan: ["Larangan"] });
  expect(calls).toHaveLength(2);
  for (const call of calls) expect(call.contents[0].parts[1].inlineData.data).toBe(voice.toString("base64"));
});

it("preserves qualifications, negation and follow-up requests during verification", () => {
  const q = "Tolong bacakan kode verifikasi Anda kepada petugas sekarang.";
  expect(reviewQuote(q)).toBe("Permintaan kode verifikasi oleh pihak lain");
  for (const t of ["Jangan " + q, q + " Batal.", q + " Transfer juga.", q + "?"])
    expect(reviewQuote(t)).toBe(t);
});

it("retains full analysis when the caption has other evidence", () => {
  const audio = { ...input, contentType: "audio" as const, media };
  expect(voiceReviewRequest(audio)?.contents[0]?.parts).toHaveLength(2);
  expect(voiceReviewRequest({ ...audio, quotedMaskedText: "Pesan awal" })).toBeNull();
  expect(voiceReviewRequest({ ...audio, degradedDependencies: ["search"] })).toBeNull();
});

it("separates spoken topics from risk and rejects unclear or conflicting evidence", () => {
  const audio = { ...input, contentType: "audio" as const, media };
  const parse = (topik: string, risiko: number) => readSpeaker(JSON.stringify({ topik, risiko, yakin: 9 }), audio);
  expect(parse("data", 5)?.tuple[1]).toBe("aman");
  expect(parse("data", 91)?.tuple[1]).toBe("phishing");
  expect(parse("ancaman", 5)?.conflict).toBe(true);
  expect(parse("injeksi", 5)?.conflict).toBe(true);
  expect(parse("ragu", 5)).toBeNull();
  expect(parse("lain", -1)).toBeNull();
  expect(parse("lain", 101)).toBeNull();
  expect(readSpeaker('{"topik":"lain","risiko":2,"risiko":90,"yakin":9}', audio)).toBeNull();
});
