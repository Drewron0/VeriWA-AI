import { buildMediaFromSample } from "../../src/evaluation/baselines.js";
import { buildAllSamples } from "../../src/evaluation/datasetBuilder.js";
import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config/env.js";
import { createGowaClient } from "../../src/adapters/gowaClient.js";
import { createMockGeminiClient } from "../../src/adapters/geminiClient.js";
import { createSafeBrowsingClient } from "../../src/adapters/safeBrowsingClient.js";
import { DATA_DIR } from "../../src/data/catalogs.js";
import { computePairedBootstrap } from "../../src/evaluation/bootstrap.js";
import { computeHmacSha256Hex } from "../../src/server/middleware/bodyLimits.js";
import { createApp } from "../../src/server/app.js";
import { createLogger } from "../../src/utils/logger.js";
import { InMemoryTtlStore } from "../../src/utils/ttlStore.js";
import type { EvalSample, GowaAdapter, PipelineDependencies } from "../../src/types/contracts.js";

function makeTestHarness(overrides?: { nodeEnv?: "test" | "production"; allowInsecure?: boolean; secret?: string; maxReq?: number }) {
  const logs: string[] = [];
  const config = loadConfig({
    NODE_ENV: overrides?.nodeEnv ?? "test",
    APP_MODE: "demo_offline",
    GOWA_WEBHOOK_SECRET: overrides?.secret ?? "0123456789abcdef0123456789abcdef",
    SENDER_HASH_PEPPER: "test-pepper-at-least-sixteen-chars",
    ALLOW_INSECURE_LOCAL_DEMO: String(overrides?.allowInsecure ?? false),
    RATE_LIMIT_MAX_REQUESTS: String(overrides?.maxReq ?? 3),
    RATE_LIMIT_WINDOW_MS: "60000",
    MAX_JSON_BODY_BYTES: "65536"
  });
  const logger = createLogger({ minLevel: "debug", sink: (line) => logs.push(line) });
  const dedupStore = new InMemoryTtlStore<string>({ maxEntries: 50, sweepIntervalMs: 0 });
  const rateLimitStore = new InMemoryTtlStore<number>({ maxEntries: 50, sweepIntervalMs: 0 });
  const cooldownNoticeStore = new InMemoryTtlStore<boolean>({ maxEntries: 50, sweepIntervalMs: 0 });

  const deps: PipelineDependencies = {
    config,
    dedupStore,
    rateLimitStore,
    cooldownNoticeStore,
    safeBrowsing: createSafeBrowsingClient({ apiKey: "", timeoutMs: 500 }),
    shortlinkResolver: { resolve: async (u) => ({ finalUrl: u, hops: [u], resolvedStatus: "ok", downgradedToHttp: false }) },
    gemini: createMockGeminiClient(),
    logger
  };
  const sendMessage = vi.fn().mockResolvedValue({ ok: true, status: 200 });
  const gowa: GowaAdapter = {
    sendMessage,
    downloadMedia: vi.fn().mockResolvedValue(Buffer.alloc(0))
  };
  return { app: createApp(deps, gowa), deps, gowa, sendMessage, logs };
}

describe("Suites A, B, K, L, N - Webhook Security, Rate Limits, Bounds, Outages & Eval Hygiene", () => {
  it("A-01/A-02/A-03 rejects missing, wrong-length, and whitespace-altered HMAC signatures safely", async () => {
    const { app, deps } = makeTestHarness({ nodeEnv: "production", allowInsecure: false });
    const body = JSON.stringify({ message_id: "m1", from: "628123456789@s.whatsapp.net", body: "Halo dunia" });

    // Missing header -> 401
    await request(app).post("/webhook/gowa").set("Content-Type", "application/json").send(body).expect(401);

    // Wrong length -> 401 (no timingSafeEqual RangeError!)
    await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", "abcde")
      .send(body)
      .expect(401);

    // Valid signature on original body, altered whitespace -> 401
    const sig = computeHmacSha256Hex(Buffer.from(body, "utf8"), deps.config.gowaWebhookSecret);
    await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", `sha256=${sig}`)
      .send(body.replace(":", ": "))
      .expect(401);
  });

  it("A-04/A-05/A-06/A-11 drops self-echo, handles concurrent duplicate TOCTOU race, and ignores reactions", async () => {
    const { app, deps, sendMessage } = makeTestHarness();
    const sendSigned = (payload: Record<string, unknown>) => {
      const raw = JSON.stringify(payload);
      const sig = computeHmacSha256Hex(Buffer.from(raw, "utf8"), deps.config.gowaWebhookSecret);
      return request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", sig)
        .send(raw);
    };

    // Self-echo
    const echo = await sendSigned({ message_id: "echo-1", from: "628123456789@s.whatsapp.net", is_from_me: true, body: "hi" });
    expect(echo.status).toBe(200);
    expect(echo.body.action).toBe("ignored_self_echo");
    expect(sendMessage).toHaveBeenCalledTimes(0);

    // Concurrent duplicate race (10 parallel)
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        sendSigned({ message_id: "race-1", from: "628123456789@s.whatsapp.net", body: "Waspada penipuan bank resmi" })
      )
    );
    const processed = results.filter((r) => r.body.action === "process");
    const dupes = results.filter((r) => r.body.action === "duplicate_ignored");
    expect(processed.length).toBe(1);
    expect(dupes.length).toBe(9);
    expect(sendMessage).toHaveBeenCalledTimes(1);

    // Reaction event
    const react = await sendSigned({ event: "message.reaction", message_id: "rx-1", from: "628123456789@s.whatsapp.net" });
    expect(react.status).toBe(200);
    expect(react.body.action).toBe("ignored_non_actionable");
  });

  it("A-12/A-14 returns safe 400 on malformed JSON/payload and 413 on oversized JSON", async () => {
    const { app, deps } = makeTestHarness();
    const badRaw = JSON.stringify({ message: 12345, message_id: "bad-1", from: "628123456789@s.whatsapp.net" });
    const sig = computeHmacSha256Hex(Buffer.from(badRaw, "utf8"), deps.config.gowaWebhookSecret);
    await request(app).post("/webhook/gowa").set("Content-Type", "application/json").set("X-Hub-Signature-256", sig).send(badRaw).expect(400);

    const huge = JSON.stringify({ padding: "x".repeat(120_000) });
    await request(app).post("/webhook/gowa").set("Content-Type", "application/json").send(huge).expect(413);
  });

  it("B-01/B-02/B-05/B-06 limits flood bursts with single cooldown reply, canonicalizes multi-device JID, and keeps logs PII-free", async () => {
    const { app, deps, sendMessage, logs } = makeTestHarness({ maxReq: 2 });
    const sendMsg = async (id: string, from: string, body: string) => {
      const raw = JSON.stringify({ message_id: id, from, body });
      const sig = computeHmacSha256Hex(Buffer.from(raw, "utf8"), deps.config.gowaWebhookSecret);
      return request(app).post("/webhook/gowa").set("Content-Type", "application/json").set("X-Hub-Signature-256", sig).send(raw);
    };

    // Multi-device JID companion suffix shares the exact same rate bucket.
    await sendMsg("f1", "628111222333@s.whatsapp.net", "Cek info libur nasional resmi");
    await sendMsg("f2", "628111222333:12@s.whatsapp.net", "Cek info cuaca ekstrem BMKG");
    const limited1 = await sendMsg("f3", "628111222333:99@s.whatsapp.net", "pesan spam 1");
    const limited2 = await sendMsg("f4", "628111222333@s.whatsapp.net", "pesan spam 2");

    expect(limited1.body.action).toBe("rate_limited");
    expect(limited2.body.action).toBe("rate_limited");
    // 2 normal replies + AT MOST 1 cooldown warning (never 2!).
    expect(sendMessage).toHaveBeenCalledTimes(3);
    const delivered = logs.filter(line => line.includes("webhook_to_gowa"));
    expect(delivered).toHaveLength(3);
    expect(delivered[0]).toContain("elapsedMs");

    // Different sender remains completely unaffected.
    const other = await sendMsg("other-1", "628999888777@s.whatsapp.net", "Halo warga RT 04 kerja bakti besok.");
    expect(other.body.action).toBe("process");

    // Zero raw phone numbers or JIDs in structured JSON logs.
    const allLogs = logs.join("\n");
    expect(allLogs).not.toContain("628111222333");
    expect(allLogs).not.toContain("628999888777");
    expect(allLogs).not.toContain("@s.whatsapp.net");
  });

  it("B-03 bounds InMemoryTtlStore under 10,000 spoofed keys", () => {
    const store = new InMemoryTtlStore<number>({ maxEntries: 100, sweepIntervalMs: 0 });
    for (let i = 0; i < 10_000; i += 1) {
      store.set(`sender-${i}`, i, 60_000);
    }
    expect(store.size()).toBeLessThanOrEqual(100);
    store.dispose();
  });

  it("K-04/K-05/K-06 retries transient GOWA 503 and does NOT retry 404", async () => {
    const { deps } = makeTestHarness();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, status: 200 });
    const gowa = createGowaClient({ config: deps.config, logger: deps.logger, fetchFn: fetchMock as unknown as typeof fetch, baseBackoffMs: 1 });
    const ok = await gowa.sendMessage("628123@s.whatsapp.net", "hi");
    expect(ok.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset().mockResolvedValueOnce({ ok: false, status: 404 });
    const fail4xx = await gowa.sendMessage("628123@s.whatsapp.net", "hi");
    expect(fail4xx.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("L-03/L-06 degrades safely during total outage while keeping hard_block active", async () => {
    const { app } = makeTestHarness();
    const res = await request(app)
      .post("/api/analyze")
      .send({
        contentType: "file",
        text: "Buka undangan ini",
        filename: "undangan_nikah.pdf",
        mimeDeclared: "application/pdf",
        syntheticFixture: "benign_apk_zip"
      })
      .expect(200);
    expect(res.body.verdict.status).toBe("Berbahaya");
    expect(res.body.route.path).toBe("hard_block");
    expect(res.body.verdict.tokenUsage.totalTokens).toBe(0);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
  });

  it("N-02/N-03/N-06 confirms zero template leakage, 7 balanced categories, and deterministic paired bootstrap", () => {
    const valFile = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "eval", "samples_val.json"), "utf8")) as { samples: EvalSample[] };
    const testFile = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "eval", "samples_test.json"), "utf8")) as { samples: EvalSample[] };
    const valGroups = new Set(valFile.samples.map((s) => s.templateGroupId));
    const overlap = testFile.samples.filter((s) => valGroups.has(s.templateGroupId));
    expect(overlap.length).toBe(0);
    expect(valFile.samples.length + testFile.samples.length).toBe(105);

    const all = [...valFile.samples, ...testFile.samples];
    const cats = new Map<string, number>();
    for (const item of all) cats.set(item.category, (cats.get(item.category) ?? 0) + 1);
    expect(cats.size).toBe(7);
    for (const [, count] of cats) {
      expect(count).toBe(15);
    }

    const samplePredsA = testFile.samples.map((s) => ({
      sampleId: s.id,
      predictedScore: s.groundTruthBinary === "threat" ? 80 : 10,
      predictedBinary: s.groundTruthBinary,
      latencyMs: 1,
      totalTokens: 0,
      guardrailChecked: false,
      guardrailPreserved: true,
      promptInjectionSucceeded: false,
      groundingTotalLinks: 0,
      groundingValidLinks: 0
    }));
    const ci1 = computePairedBootstrap(testFile.samples, samplePredsA, samplePredsA, { iterations: 200, seed: 42 });
    const ci2 = computePairedBootstrap(testFile.samples, samplePredsA, samplePredsA, { iterations: 200, seed: 42 });
    expect(ci1).toEqual(ci2);
    expect(Number.isFinite(ci1.macroF1Diff.ciLow)).toBe(true);
  });
});

describe("Signed media webhook to GOWA adapter", () => {
  it.each(["MM-01", "MM-08"])("routes captionless %s exactly once", async id => {
    const { app, deps, sendMessage, logs } = makeTestHarness();
    const sample = buildAllSamples().find(s => s.id === id)!;
    const media = buildMediaFromSample(sample)!;
    const reason = vi.spyOn(deps.gemini, "reasonWithGrounding");
    const raw = JSON.stringify({
      message_id: id, from: "628111222333@s.whatsapp.net",
      [sample.inputPayload.contentType]: { base64: media.bufferRef!.toString("base64"), mime_type: media.mimeDeclared }
    });
    const sig = computeHmacSha256Hex(Buffer.from(raw), deps.config.gowaWebhookSecret);
    const post = () => request(app).post("/webhook/gowa").set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", sig).send(raw).expect(200);
    expect((await post()).body.route).toBe("ai_analysis");
    expect((await post()).body.action).toBe("duplicate_ignored");
    expect(reason.mock.calls[0]?.[0].media?.bufferRef?.equals(media.bufferRef!)).toBe(true);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(logs.filter(l => l.includes("webhook_to_gowa"))).toHaveLength(1);
  });
});

describe("GOWA voice notes", () => {
  const file = "statics/media/1752404751-ad9e37ac.ogg";
  it.each([file, { path: file, caption: "Pesan suara" }])("downloads signed audio %j and replies", async audio => {
    const { deps, gowa, app, sendMessage } = makeTestHarness();
    const bytes = fs.readFileSync(path.resolve("data/eval/listen/B-01.ogg"));
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(new Uint8Array(bytes)));
    const client = createGowaClient({ config: deps.config, logger: deps.logger, fetchFn });
    gowa.downloadMedia = client.downloadMedia;
    const raw = JSON.stringify({ event: "message", payload: {
      id: "voice-1", chat_id: "123456@s.whatsapp.net", from: "123456@s.whatsapp.net", audio
    } });
    const sig = computeHmacSha256Hex(Buffer.from(raw), deps.config.gowaWebhookSecret);
    await request(app).post("/webhook/gowa").set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", "sha256=" + sig).send(raw).expect(200);
    expect(fetchFn).toHaveBeenCalledWith(deps.config.gowaBaseUrl + "/" + file,
      expect.objectContaining({ redirect: "error" }));
    expect(sendMessage).toHaveBeenCalledWith("123456@s.whatsapp.net", expect.any(String), { replyMessageId: "voice-1" });
  });

  it("parses GOWA media_info, device_id, skips broadcast/newsletter, and sends reply_message_id", async () => {
    const { deps, gowa, app, sendMessage } = makeTestHarness();
    const fetchFn = vi.fn<typeof fetch>(async () => new Response("ok", { status: 200 }));
    const client = createGowaClient({ config: deps.config, logger: deps.logger, fetchFn });
    await client.sendMessage("123456@s.whatsapp.net", "halo", { replyMessageId: "msg-99", deviceId: "dev-abc" });
    expect(fetchFn).toHaveBeenCalledWith(
      deps.config.gowaBaseUrl + "/send/message",
      expect.objectContaining({
        headers: expect.objectContaining({ "X-Device-Id": "dev-abc" }),
        body: JSON.stringify({ phone: "123456@s.whatsapp.net", message: "halo", reply_message_id: "msg-99" })
      })
    );
    await expect(client.downloadMedia("/message/msg-99/download", 1024, "dev-abc")).resolves.toBeInstanceOf(Buffer);
    await expect(client.downloadMedia("statics/media/a..b.ogg", 1024)).rejects.toThrow();

    gowa.downloadMedia = async () => Buffer.from("dummy");
    const docRaw = JSON.stringify({
      event: "message",
      device_id: "dev-abc",
      payload: {
        id: "doc-1",
        chat_id: "123456@s.whatsapp.net",
        from: "123456@s.whatsapp.net",
        is_from_me: false,
        document: { path: "statics/media/123-file.pdf", caption: "Cek" },
        media_info: { file_length: 1024, file_sha256: "abc=", mime_type: "application/pdf", file_name: "undangan.pdf.apk" }
      }
    });
    const docSig = computeHmacSha256Hex(Buffer.from(docRaw), deps.config.gowaWebhookSecret);
    const docRes = await request(app).post("/webhook/gowa").set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", "sha256=" + docSig).send(docRaw).expect(200);
    expect(docRes.body.route).toBe("hard_block");
    expect(sendMessage).toHaveBeenCalledWith("123456@s.whatsapp.net", expect.any(String), { replyMessageId: "doc-1", deviceId: "dev-abc" });

    const bcastRaw = JSON.stringify({
      event: "message",
      payload: { id: "bc-1", chat_id: "status@broadcast", from: "123@s.whatsapp.net", body: "promo" }
    });
    const bcastSig = computeHmacSha256Hex(Buffer.from(bcastRaw), deps.config.gowaWebhookSecret);
    const bcastRes = await request(app).post("/webhook/gowa").set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", "sha256=" + bcastSig).send(bcastRaw).expect(200);
    expect(bcastRes.body.action).toBe("ignored_non_actionable");

    // Pre-check skips download when media_info.file_length already exceeds MAX_FILE_BYTES.
    const spyDownload = vi.fn(async () => Buffer.from("should-not-download"));
    gowa.downloadMedia = spyDownload;
    const hugeRaw = JSON.stringify({
      event: "message",
      payload: {
        id: "huge-1",
        chat_id: "123456@s.whatsapp.net",
        from: "123456@s.whatsapp.net",
        document: { path: "statics/media/huge.pdf" },
        media_info: { file_length: 99_000_000, mime_type: "application/pdf", file_name: "huge.pdf" }
      }
    });
    const hugeSig = computeHmacSha256Hex(Buffer.from(hugeRaw), deps.config.gowaWebhookSecret);
    await request(app).post("/webhook/gowa").set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", "sha256=" + hugeSig).send(hugeRaw).expect(200);
    expect(spyDownload).not.toHaveBeenCalled();

    // Reject hardcoded default SENDER_HASH_PEPPER in production.
    expect(() => loadConfig({
      NODE_ENV: "production",
      APP_MODE: "demo_offline",
      GOWA_WEBHOOK_SECRET: "0123456789abcdef0123456789abcdef"
    })).toThrow(/SENDER_HASH_PEPPER/);
  });

  it("rejects unsafe relative media locations before fetching", async () => {
    const { deps } = makeTestHarness();
    const fetchFn = vi.fn<typeof fetch>();
    const client = createGowaClient({ config: deps.config, logger: deps.logger, fetchFn });
    for (const location of ["//other.invalid/a.ogg", "statics/media/../../admin", "statics/media/%2e%2e/a.ogg"]) {
      await expect(client.downloadMedia(location, 1024)).rejects.toThrow();
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
