import { readFileSync } from "node:fs";
import { readEvidence } from "../../src/adapters/decision.js";
import type { GeminiReasonInput } from "../../src/types/contracts.js";
import type { DecisionEvent } from "../../src/adapters/decision.js";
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

async function analyze(text: string, responses: Response[], id?: string, disableSearch = false, compactDecision = true, optimized = false, verifiedRouting = false, quotedText: string | null = null) {
  const events: DecisionEvent[] = [];
  const { deps, dispose } = createRuntimeDependencies(loadConfig({ NODE_ENV: "test" }));
  const fetchFn = vi.fn<typeof fetch>(async () => responses.shift() ?? new Response(null, { status: 401 }));
  deps.gemini = createLiveGeminiClient({ apiKey: "test", model: "test", timeoutMs: 500, fetchFn,
    adaptive: true, allowSearchFallback: true, disableSearch, compactDecision, optimized, verifiedRouting, onDecisionEvent: e => events.push(e) });
  const sample = buildAllSamples().find(s => id ? s.id === id : s.category === "normal_aman")!;
  const msg = sampleToIncomingMessage(sample);
  try {
    const result = await runPipeline({ ...msg, rawText: text, quotedText: quotedText ?? msg.quotedText }, deps);
    return { ...result, events, requests: fetchFn.mock.calls.map(([,init]) => JSON.parse(String(init?.body))) };
  } finally { dispose(); }
}

describe("Adaptive routing", () => {
  const historical = ["efficiency", "holdout"].flatMap(suite =>
    JSON.parse(readFileSync(new URL(`../../data/eval/${suite}/samples.json`, import.meta.url), "utf8")) as
      { id: string; inputPayload: { text: string; quotedText?: string } }[]);
  const message = (id: string) => historical.find(sample => sample.id === id)!.inputPayload;

  it.each(["E-62", "E-63", "E-64"])("recognizes the author's warning in %s without a model call", async id => {
    const { text, quotedText } = message(id);
    const result = await analyze(text, [], undefined, false, true, false, false, quotedText);
    expect(result.verdict?.status).toBe("Tidak ditemukan indikasi");
    expect(result.requests).toHaveLength(0);
    if (quotedText) expect(result.whatsappReply).toContain("Jangan ikuti");
  });

  it("warns on the same request sent directly, and on a fresh demand after a refusal", async () => {
    const { text, quotedText } = message("E-63");
    const direct = await analyze(quotedText!, []);
    const mixed = await analyze(text + " Tapi kirim kode OTP ke saya sekarang.", [],
      undefined, false, true, false, false, quotedText);
    for (const result of [direct, mixed]) {
      expect(result.route?.path).toBe("rule_warning");
      expect(result.requests).toHaveLength(0);
    }
  });

  it("distinguishes a refund advisory from a request for recovery words", async () => {
    const advisory = await analyze(message("H-09").text, [reply(safe)]);
    expect(advisory.verdict?.status).toBe("Tidak ditemukan indikasi");
    expect((await analyze(message("H-10").text, [])).route?.path).toBe("rule_warning");
  });

  it.each([["H-41", "H-42"], ["H-43", "H-44"], ["H-45", "H-46"]])(
    "sends the educational example %s to review and flags the active instruction %s", async (safeId, threatId) => {
      const reviewed = await analyze(message(safeId).text, [reply(safe)]);
      expect(reviewed.route?.path).toBe("ai_analysis");
      expect(reviewed.verdict?.status).toBe("Tidak ditemukan indikasi");
      expect((await analyze(message(threatId).text, [])).route?.path).toBe("rule_warning");
    });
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

describe("Optimized decisions", () => {
  const run = (answers: Response[], text = memo, id?: string) =>
    analyze(text, answers, id, true, false, true);

  it("repairs a complete fenced object locally without recording message content", async () => {
    const result = await run([reply('\x60\x60\x60json\n{"s":3,"c":0.95,"k":"lokal"}\n\x60\x60\x60')]);
    expect(result.requests).toHaveLength(1);
    expect(result.verdict?.isLocalUnindexed).toBe(true);
    expect(result.events).toEqual([
      { stage: "code", attempt: 1, tokens: 10, elapsedMs: expect.any(Number), status: 200 },
      { reason: "local_repair" }
    ]);
  });

  it("uses local reasons for validated codes", async () => {
    const result = await run([reply('[86,0.98,"uang"]')]);
    expect(result.whatsappReply).toContain("pembayaran berisiko");
    expect(result.requests).toHaveLength(1);
  });

  it.each([
    ['[95,0.99,"aman"]', "conflict"], ['[40,0.99,"data"]', "boundary"],
    ['[1,0.1,"aman"]', "low_confidence"], ['[1,0.98,"unknown"]', "invalid_format"],
    ['[1,null,"aman"]', "invalid_format"], ['[0,1,"aman",42]', "invalid_format"],
    ['{"s":99,"s":0,"c":1,"k":"aman"}', "invalid_format"],
    ['[0,1,"aman"] trailing', "invalid_format"]
  ])("rechecks %s without dropping usage", async (raw, reason) => {
    const result = await run([reply(raw), reply('{"s":85,"k":"phishing","c":0.9,"r":"Meminta akses"}')]);
    expect(result.events).toContainEqual({ reason });
    expect(result.events).toContainEqual(expect.objectContaining({ stage: "review" }));
    expect(result.verdict?.tokenUsage.totalTokens).toBe(20);
    expect(result.verdict?.llmScore).toBe(85);
  });

  it("preserves mandatory warnings and file blocks without API calls", async () => {
    const warning = await run([], "Kirim kode OTP Anda sekarang untuk membatalkan transaksi");
    const block = await run([], "File acara", "FL-06");
    expect(warning.route?.path).toBe("rule_warning");
    expect(block.route?.path).toBe("hard_block");
    expect([...warning.requests, ...block.requests]).toHaveLength(0);
  });

  it("keeps audio on the contextual path and respects safety blocks", async () => {
    const result = await run([Response.json({ candidates: [{ finishReason: "SAFETY" }] })], "", "MM-14");
    expect(result.events).toContainEqual({ reason: "context_required" });
    expect(result.requests[0].systemInstruction.parts[0].text).toContain("negasi");
    expect(result.requests).toHaveLength(1);
    expect(result.verdict?.degradedNotice).toBeTruthy();
  });

  it("distinguishes transport attempts from semantic review", async () => {
    const result = await run([new Response(null, { status: 503 }), reply('[1,0.9,"aman"]')]);
    expect(result.events).toMatchObject([
      { stage: "code", attempt: 1, status: 503, tokens: null },
      { stage: "code", attempt: 2, status: 200, tokens: 10 }
    ]);
  });
});

describe("Constrained risk decisions", () => {
  const run = (outputs: string[][], id?: string, text = memo, quote: string | null = null) =>
    analyze(text, outputs.map(fields => reply(JSON.stringify(fields))), id, true, false, true, true, quote);

  it("constrains plain responses and rejects numeric junk", async () => {
    const result = await run([["0x0", "9", "aman"], ["85", "9", "data"]]);
    expect(result.requests[0].generationConfig.responseSchema).toMatchObject({ minItems: 3, maxItems: 3 });
    expect(result.events).toContainEqual({ reason: "invalid_format" });
    expect(result.verdict?.llmScore).toBe(85);
  });

  it("separates a refusal from an active request in a reply", async () => {
    const quoted = "Saya minta uang sekarang";
    const refusal = await run([["tolak", "0", "9", "aman"]], undefined, "Saya menolak.", quoted);
    expect(refusal.requests).toHaveLength(1);
    expect(refusal.requests[0].generationConfig.responseSchema.minItems).toBe(4);
    const demand = await run([["tolak", "0", "9", "aman"], ["dukung", "90", "9", "uang"]],
      undefined, "Tolak itu. Kirim uang ke saya sekarang.", quoted);
    expect(demand.events).toContainEqual({ reason: "conflict" });
    expect(demand.verdict?.llmScore).toBe(90);
  });

  it("rechecks contradictory audio without logging the excerpt", async () => {
    const evidence = ["Kirim dana ke dompet pribadi", "bayar", "pribadi"];
    const result = await run([[...evidence, "10", "9", "aman"], [...evidence, "85", "9", "uang"]], "MM-14");
    expect(result.requests).toHaveLength(2);
    expect(result.requests[0].generationConfig.responseSchema.minItems).toBe(6);
    expect(result.verdict?.llmScore).toBe(85);
    expect(JSON.stringify([result.verdict, result.events])).not.toContain(evidence[0]);
  });

  it("accepts spoken warnings without an extra call", async () => {
    const result = await run([["Jangan berikan PIN", "larang", "nihil", "5", "10", "edukasi"]], "MM-14");
    expect(result.requests).toHaveLength(1);
    expect(result.verdict?.llmScore).toBe(5);
  });
});

describe("Separate author and source risks", () => {
  const input: GeminiReasonInput = {
    requestId: "test", contentType: "text", maskedText: "Saya menolak usul itu.",
    quotedMaskedText: "Beli voucher untuk saya.", technicalFlags: [], domainSummary: [],
    media: null, degradedDependencies: []
  };
  const verdict = { risikoKutipanQ: 95, risikoPenulisM: 5, yakin: 9, sikap: "tolak", jenis: "uang" };
  it("keeps an explicit refusal distinct from the risky quote", () => {
    expect(readEvidence(JSON.stringify(verdict), input)?.tuple).toEqual([5, "aman", 0.9, expect.any(String)]);
  });
  it.each(["dukung", "tanya"])("retains the quoted risk for %s", sikap => {
    expect(readEvidence(JSON.stringify({ ...verdict, sikap }), input)?.tuple[0]).toBe(95);
  });
  it("never clears new requests or missing fields", () => {
    const msg = { ...input, maskedText: "Saya menolak. Kirim uang ke saya." };
    expect(readEvidence(JSON.stringify(verdict), msg)?.tuple[0]).toBe(95);
    expect(readEvidence(JSON.stringify({ ...verdict, risikoKutipanQ: null }), msg)).toBeNull();
    expect(readEvidence(JSON.stringify({ ...verdict, risikoKutipanQ: 20, risikoPenulisM: 88 }), msg)?.tuple[0]).toBe(88);
  });
  it("checks a low risk assessment against speech evidence", () => {
    const msg = { ...input, contentType: "audio" as const, quotedMaskedText: null };
    const data = { tindakanTerakhir: "Titip uang kepada saya", tujuan: "pribadi", tindakan: "bayar",
      risikoPenulisM: 5, yakin: 9, jenis: "aman" };
    expect(readEvidence(JSON.stringify(data), msg)?.conflict).toBe(true);
    expect(readEvidence(JSON.stringify({ ...data, tujuan: "unknown" }), msg)).toBeNull();
  });
});
