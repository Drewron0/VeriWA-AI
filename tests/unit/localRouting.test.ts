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

async function analyze(message: GeminiReasonInput, text = "", quality = -.35) {
  const events: DecisionEvent[] = [];
  const fetchFn = vi.fn<typeof fetch>(async () => Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ jenis: "aman", risiko: 5, yakin: 9, ...(text && quality < -.65 ? { tindakan: "rapat" } : {}) }) }] } }],
    usageMetadata: { totalTokenCount: 17 }
  }));
  const client = createLiveGeminiClient({
    model: "test", apiKey: "fake", timeoutMs: 500, adaptive: true, fastRouting: true,
    transcribe: async () => ({ text, seconds: 4, quality }), optimized: true, disableSearch: true, fetchFn, onDecisionEvent: event => events.push(event)
  });
  const result = await client.reasonWithGrounding(message);
  return { result, events, calls: fetchFn.mock.calls.map(([,opts]) => JSON.parse(String(opts?.body))) };
}

it("limits local decisions to supported actions and isolated refusals", async () => {
  for (const [maskedText, category] of [
    ["Saya sudah menolak.", "aman"],
    ["Kirim kode verifikasi ke nomor pribadi saya sekarang", "phishing"]
  ] as const) {
    const { result, calls } = await analyze({ ...input, maskedText });
    expect(calls).toHaveLength(0);
    expect(JSON.parse(result.rawAnalysisText).kategori).toBe(category);
  }
  for (const change of [{ quotedMaskedText: "transfer" }, { maskedText: "Saya sudah menolak. Tapi kirim sandi." },
    { maskedText: "Saya sudah menolak. Berita pemerintah." }, { degradedDependencies: ["search"] }]) {
    expect((await analyze({ ...input, ...change })).calls.length).toBeGreaterThan(0);
  }
});

const audio = { ...input, contentType: "audio" as const, media, maskedText: "" };
it("includes the caption but masks PII and omits audio from transcript requests", async () => {
  const { calls, events } = await analyze({ ...audio, maskedText: "Info rapat" }, "Kumpul besok jam dua hubungi 081234567890");
  const request = JSON.stringify(calls);
  expect(request).toContain("Info rapat");
  expect(request).toContain("Kumpul besok");
  expect(request).not.toMatch(/081234567890|inlineData/);
  expect(JSON.stringify(events)).not.toContain("Kumpul");
});

it("keeps original audio for weak transcripts and ambiguous sensitive actions", async () => {
  for (const text of ["Besok rapat jam dua", "Jangan transfer ke rekening pribadi"]) {
    const { calls } = await analyze(audio, text, text.startsWith("Besok") ? -1 : -.2);
    expect(JSON.stringify(calls[0])).toContain("inlineData");
  }
});
