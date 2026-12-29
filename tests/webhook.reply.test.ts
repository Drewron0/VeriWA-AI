import crypto from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import { processContent } from "../src/features/webhook/webhook.processor.js";

const TEST_SECRET = "test-webhook-secret-value-123456";
const TEST_USER = "gowa-admin";
const TEST_PASS = "s3cret-pass";

function signPayload(rawBody: string): string {
  return `sha256=${crypto.createHmac("sha256", TEST_SECRET).update(rawBody).digest("hex")}`;
}

describe("processContent", () => {
  it("returns Hello for any incoming message", () => {
    const result = processContent({
      id: "msg-1",
      chatId: "628123456789@s.whatsapp.net",
      from: "628123456789@s.whatsapp.net",
      body: "cek pesan ini",
      deviceId: "device-1"
    });
    expect(result).toBe("Hello");
  });
});

describe("POST /webhook/gowa auto-reply", () => {
  let prevSecret: string | undefined;
  let prevBaseUrl: string | undefined;
  let prevUser: string | undefined;
  let prevPass: string | undefined;
  let fetchSpy: ReturnType<typeof vi.spyOn<typeof globalThis, "fetch">>;

  beforeEach(() => {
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

  it("replies Hello with Basic Auth and X-Device-Id for private @s.whatsapp.net chat", async () => {
    const rawBody = JSON.stringify({
      event: "message",
      device_id: "dev-abc",
      payload: {
        id: "MSG123",
        chat_id: "628123456789@s.whatsapp.net",
        from: "628123456789@s.whatsapp.net",
        is_from_me: false,
        body: "hi bot"
      }
    });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, receivedAt: expect.any(String) });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("http://gowa:3000/send/message");
    expect(init?.method).toBe("POST");
    const expectedAuth = `Basic ${Buffer.from(`${TEST_USER}:${TEST_PASS}`).toString("base64")}`;
    expect(init?.headers).toEqual({
      "Content-Type": "application/json",
      "X-Device-Id": "dev-abc",
      Authorization: expectedAuth
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      phone: "628123456789@s.whatsapp.net",
      message: "Hello",
      reply_message_id: "MSG123"
    });
  });

  it("replies Hello for private @lid chat", async () => {
    const rawBody = JSON.stringify({
      event: "message",
      payload: {
        id: "MSG456",
        chat_id: "90366229401610@lid",
        from: "90366229401610@lid",
        is_from_me: false,
        body: "halo"
      }
    });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      phone: "90366229401610@lid",
      message: "Hello",
      reply_message_id: "MSG456"
    });
  });

  it("skips group chats (@g.us)", async () => {
    const rawBody = JSON.stringify({
      event: "message",
      payload: {
        id: "GRP1",
        chat_id: "120363000000000000@g.us",
        from: "628123456789@s.whatsapp.net",
        is_from_me: false,
        body: "hello group"
      }
    });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("skips status broadcasts and channels", async () => {
    for (const chatId of ["status@broadcast", "120363123456789012@newsletter"]) {
      const rawBody = JSON.stringify({
        event: "message",
        payload: {
          id: "BRD1",
          chat_id: chatId,
          from: chatId,
          is_from_me: false,
          body: "broadcast"
        }
      });

      const res = await request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", signPayload(rawBody))
        .send(rawBody);

      expect(res.status).toBe(200);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("skips outgoing/self messages (is_from_me and from_me)", async () => {
    for (const flag of [{ is_from_me: true }, { from_me: true }]) {
      const rawBody = JSON.stringify({
        event: "message",
        payload: {
          id: "SELF1",
          chat_id: "628123456789@s.whatsapp.net",
          from: "628123456789@s.whatsapp.net",
          ...flag,
          body: "Hello"
        }
      });

      const res = await request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", signPayload(rawBody))
        .send(rawBody);

      expect(res.status).toBe(200);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("skips non-message events such as message.ack", async () => {
    const rawBody = JSON.stringify({
      event: "message.ack",
      payload: {
        chat_id: "628123456789@s.whatsapp.net",
        is_from_me: false
      }
    });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("still returns 200 when outbound GOWA request fails", async () => {
    fetchSpy.mockResolvedValueOnce(new Response("error", { status: 500 }));
    const rawBody = JSON.stringify({
      event: "message",
      payload: {
        id: "ERR1",
        chat_id: "628123456789@s.whatsapp.net",
        from: "628123456789@s.whatsapp.net",
        is_from_me: false,
        body: "test"
      }
    });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, receivedAt: expect.any(String) });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
