import crypto from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import { messageDeduplicator } from "../src/features/webhook/messageDeduplicator.js";
import {
  RATE_LIMIT_COOLDOWN_MESSAGE,
  RateLimiter,
  senderRateLimiter
} from "../src/features/webhook/rateLimiter.js";
import { TOO_BRIEF_MESSAGE } from "../src/features/verification/replyMessages.js";

const TEST_SECRET = "test-webhook-secret-value-123456";
const TEST_USER = "gowa-admin";
const TEST_PASS = "s3cret-pass";
const TEST_DEVICE_ID = "4683de32-7ba7-436e-87a5-d82a1bc175ca";

function signPayload(rawBody: string): string {
  return `sha256=${crypto.createHmac("sha256", TEST_SECRET).update(rawBody).digest("hex")}`;
}

function buildMessageBody(from: string, id: string, overrides?: Record<string, unknown>): string {
  return JSON.stringify({
    device_id: TEST_DEVICE_ID,
    event: "message",
    payload: {
      id,
      chat_id: from,
      from,
      body: "ping",
      is_from_me: false,
      ...overrides
    }
  });
}

describe("RateLimiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("allows 5 messages, sends one cooldown notice on 6th, and drops 7th+", () => {
    const limiter = new RateLimiter(5, 60_000, 100);

    try {
      for (let i = 0; i < 5; i += 1) {
        expect(limiter.check("628111111111@s.whatsapp.net")).toBe("allow");
      }
      expect(limiter.check("628111111111@s.whatsapp.net")).toBe("limit_with_notice");
      expect(limiter.check("628111111111@s.whatsapp.net")).toBe("limit_silent");
      expect(limiter.check("628111111111@s.whatsapp.net")).toBe("limit_silent");
    } finally {
      limiter.dispose();
    }
  });

  it("tracks quotas independently per sender", () => {
    const limiter = new RateLimiter(5, 60_000, 100);

    try {
      for (let i = 0; i < 5; i += 1) {
        expect(limiter.check("628111111111@s.whatsapp.net")).toBe("allow");
      }
      expect(limiter.check("628111111111@s.whatsapp.net")).toBe("limit_with_notice");
      expect(limiter.check("628222222222@s.whatsapp.net")).toBe("allow");
    } finally {
      limiter.dispose();
    }
  });

  it("resets quota after the window expires", () => {
    const limiter = new RateLimiter(5, 60_000, 100);

    try {
      for (let i = 0; i < 5; i += 1) {
        expect(limiter.check("628111111111@s.whatsapp.net")).toBe("allow");
      }
      expect(limiter.check("628111111111@s.whatsapp.net")).toBe("limit_with_notice");

      vi.advanceTimersByTime(60_000);
      expect(limiter.check("628111111111@s.whatsapp.net")).toBe("allow");
    } finally {
      limiter.dispose();
    }
  });

  it("enforces maxEntries bound by evicting the oldest entry", () => {
    const limiter = new RateLimiter(1, 60_000, 2);

    try {
      expect(limiter.check("628100000001@s.whatsapp.net")).toBe("allow");
      expect(limiter.check("628100000002@s.whatsapp.net")).toBe("allow");
      // Adding sender 3 evicts sender 1 (oldest), so sender 1 starts fresh instead of hitting limit.
      expect(limiter.check("628100000003@s.whatsapp.net")).toBe("allow");
      expect(limiter.check("628100000001@s.whatsapp.net")).toBe("allow");
    } finally {
      limiter.dispose();
    }
  });
});

describe("POST /webhook/gowa per-sender rate limiting", () => {
  let prevSecret: string | undefined;
  let prevBaseUrl: string | undefined;
  let prevUser: string | undefined;
  let prevPass: string | undefined;
  let fetchSpy: ReturnType<typeof vi.spyOn<typeof globalThis, "fetch">>;

  beforeEach(() => {
    senderRateLimiter.clear();
    messageDeduplicator.clear();
    prevSecret = process.env.GOWA_WEBHOOK_SECRET;
    prevBaseUrl = process.env.GOWA_BASE_URL;
    prevUser = process.env.GOWA_BASIC_USER;
    prevPass = process.env.GOWA_BASIC_PASS;

    process.env.GOWA_WEBHOOK_SECRET = TEST_SECRET;
    process.env.GOWA_BASE_URL = "http://gowa:3000";
    process.env.GOWA_BASIC_USER = TEST_USER;
    process.env.GOWA_BASIC_PASS = TEST_PASS;

    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ code: "SUCCESS" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );
  });

  afterEach(() => {
    senderRateLimiter.clear();
    messageDeduplicator.clear();
    vi.restoreAllMocks();

    if (prevSecret === undefined) delete process.env.GOWA_WEBHOOK_SECRET;
    else process.env.GOWA_WEBHOOK_SECRET = prevSecret;
    if (prevBaseUrl === undefined) delete process.env.GOWA_BASE_URL;
    else process.env.GOWA_BASE_URL = prevBaseUrl;
    if (prevUser === undefined) delete process.env.GOWA_BASIC_USER;
    else process.env.GOWA_BASIC_USER = prevUser;
    if (prevPass === undefined) delete process.env.GOWA_BASIC_PASS;
    else process.env.GOWA_BASIC_PASS = prevPass;
  });

  it("replies Hello for 5 messages, sends 1 English cooldown notice on 6th, and drops 7th", async () => {
    const sender = "628123456789@s.whatsapp.net";

    for (let i = 1; i <= 7; i += 1) {
      const rawBody = buildMessageBody(sender, `MSG-${i}`);
      const res = await request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", signPayload(rawBody))
        .send(rawBody);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true, receivedAt: expect.any(String) });
    }

    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(6);
    });
    const repliesById = new Map<string, string>();
    for (const call of fetchSpy.mock.calls) {
      const sent = JSON.parse(String(call[1]?.body)) as {
        reply_message_id: string;
        message: string;
      };
      repliesById.set(sent.reply_message_id, sent.message);
    }
    for (let i = 1; i <= 5; i += 1) {
      expect(repliesById.get(`MSG-${i}`)).toBe(TOO_BRIEF_MESSAGE);
    }
    expect(repliesById.get("MSG-6")).toBe(RATE_LIMIT_COOLDOWN_MESSAGE);
    expect(repliesById.has("MSG-7")).toBe(false);
  });

  it("does not block a second sender when the first hits the limit", async () => {
    const senderA = "628111111111@s.whatsapp.net";
    const senderB = "628222222222@s.whatsapp.net";

    for (let i = 1; i <= 6; i += 1) {
      const rawBody = buildMessageBody(senderA, `A-${i}`);
      const res = await request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", signPayload(rawBody))
        .send(rawBody);
      expect(res.status).toBe(200);
    }

    const rawBodyB = buildMessageBody(senderB, "B-1");
    const resB = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBodyB))
      .send(rawBodyB);

    expect(resB.status).toBe(200);
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(7);
    });
    const sentB = fetchSpy.mock.calls
      .map((call) => JSON.parse(String(call[1]?.body)) as { phone: string; message: string; reply_message_id: string })
      .find((sent) => sent.reply_message_id === "B-1");
    expect(sentB).toEqual({
      phone: senderB,
      message: TOO_BRIEF_MESSAGE,
      reply_message_id: "B-1"
    });
  });

  it("does not consume sender quota for skipped events", async () => {
    const sender = "628333333333@s.whatsapp.net";

    const skippedBodies = [
      JSON.stringify({
        device_id: TEST_DEVICE_ID,
        event: "message.ack",
        payload: { chat_id: sender, from: sender, is_from_me: false }
      }),
      buildMessageBody(sender, "SELF-1", { is_from_me: true }),
      buildMessageBody(sender, "GRP-1", { chat_id: "120363000000000000@g.us" })
    ];

    for (const rawBody of skippedBodies) {
      const res = await request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", signPayload(rawBody))
        .send(rawBody);
      expect(res.status).toBe(200);
    }

    for (let i = 1; i <= 5; i += 1) {
      const rawBody = buildMessageBody(sender, `DM-${i}`);
      const res = await request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", signPayload(rawBody))
        .send(rawBody);
      expect(res.status).toBe(200);
    }

    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(5);
    });
    for (let i = 0; i < 5; i += 1) {
      const sent = JSON.parse(String(fetchSpy.mock.calls[i]?.[1]?.body));
      expect(sent.message).toBe(TOO_BRIEF_MESSAGE);
    }
  });

  it("does not consume sender quota for duplicate payload.id retries", async () => {
    const sender = "628444444444@s.whatsapp.net";
    const duplicateIds = ["DUP-1", "DUP-1", "DUP-1", "UNIQ-2", "UNIQ-3", "UNIQ-4", "UNIQ-5"];

    for (const id of duplicateIds) {
      const rawBody = buildMessageBody(sender, id);
      const res = await request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", signPayload(rawBody))
        .send(rawBody);
      expect(res.status).toBe(200);
    }

    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(5);
    });
    for (const call of fetchSpy.mock.calls) {
      const sent = JSON.parse(String(call[1]?.body)) as { message: string };
      expect(sent.message).toBe(TOO_BRIEF_MESSAGE);
    }
  });
});
