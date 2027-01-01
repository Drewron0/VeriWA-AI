import crypto from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAiClient, setSearchClient } from "../src/features/ai-verification/aiVerification.service.js";
import type { AiClient, SearchClient } from "../src/features/ai-verification/aiVerification.types.js";
import { app } from "../src/app.js";
import {
  MessageDeduplicator,
  messageDeduplicator
} from "../src/features/webhook/messageDeduplicator.js";
import { senderRateLimiter } from "../src/features/webhook/rateLimiter.js";
import {
  GENERAL_FALLBACK_MESSAGE,
  HARD_BLOCK_MESSAGE,
  HIGH_DEMAND_FALLBACK_MESSAGE,
  SUSPICIOUS_SIGNAL_WARNING,
  TOO_BRIEF_MESSAGE
} from "../src/features/verification/replyMessages.js";
import { processContent } from "../src/features/verification/verification.service.js";

const TEST_SECRET = "test-webhook-secret-value-123456";
const TEST_USER = "gowa-admin";
const TEST_PASS = "s3cret-pass";
const TEST_DEVICE_ID = "4683de32-7ba7-436e-87a5-d82a1bc175ca";

function signPayload(rawBody: string): string {
  return `sha256=${crypto.createHmac("sha256", TEST_SECRET).update(rawBody).digest("hex")}`;
}

describe("processContent", () => {
  let prevGeminiKey: string | undefined;
  let prevTavilyKey: string | undefined;

  beforeEach(() => {
    prevGeminiKey = process.env.GEMINI_API_KEY;
    prevTavilyKey = process.env.TAVILY_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.TAVILY_API_KEY;
    setAiClient(null);
    setSearchClient(null);
  });

  afterEach(() => {
    setAiClient(null);
    setSearchClient(null);
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    if (prevTavilyKey === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = prevTavilyKey;
  });

  it("returns TOO_BRIEF for short plain messages without calling AI", async () => {
    const spy = vi.fn<AiClient["reason"]>();
    setAiClient({
      reason: spy,
      extractStructuredVerdict: vi.fn()
    });
    process.env.GEMINI_API_KEY = "test-key";
    process.env.TAVILY_API_KEY = "tvly-test-key";

    const result = await processContent({
      id: "msg-1",
      chatId: "628123456789@s.whatsapp.net",
      from: "628123456789@s.whatsapp.net",
      body: "cek ini",
      deviceId: TEST_DEVICE_ID,
      hasAttachment: false
    });
    expect(result).toBe(TOO_BRIEF_MESSAGE);
    expect(spy).not.toHaveBeenCalled();
  });

  it("returns general fallback for longer plain text claims when GEMINI_API_KEY is unset", async () => {
    const result = await processContent({
      id: "msg-2",
      chatId: "628123456789@s.whatsapp.net",
      from: "628123456789@s.whatsapp.net",
      body: "Warga RT 04 besok kerja bakti pukul 07.00 di balai warga.",
      deviceId: TEST_DEVICE_ID,
      hasAttachment: false
    });
    expect(result).toBe(GENERAL_FALLBACK_MESSAGE);
  });

  it("returns general fallback without calling Gemini when TAVILY_API_KEY is unset", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    delete process.env.TAVILY_API_KEY;
    const reasonSpy = vi.fn<AiClient["reason"]>();
    setAiClient({
      reason: reasonSpy,
      extractStructuredVerdict: vi.fn()
    });

    const result = await processContent({
      id: "msg-no-tavily",
      chatId: "628123456789@s.whatsapp.net",
      from: "628123456789@s.whatsapp.net",
      body: "Warga RT 04 besok kerja bakti pukul 07.00 di balai warga.",
      deviceId: TEST_DEVICE_ID,
      hasAttachment: false
    });
    expect(result).toBe(GENERAL_FALLBACK_MESSAGE);
    expect(reasonSpy).not.toHaveBeenCalled();
  });

  it("returns high-demand fallback without calling Gemini when SearchClient throws 503", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.TAVILY_API_KEY = "tvly-test-key";
    const reasonSpy = vi.fn<AiClient["reason"]>();
    setAiClient({
      reason: reasonSpy,
      extractStructuredVerdict: vi.fn()
    });
    setSearchClient({
      async search() {
        throw new Error("Tavily 503");
      }
    });

    const result = await processContent({
      id: "msg-tavily-fail",
      chatId: "628123456789@s.whatsapp.net",
      from: "628123456789@s.whatsapp.net",
      body: "Warga RT 04 besok kerja bakti pukul 07.00 di balai warga.",
      deviceId: TEST_DEVICE_ID,
      hasAttachment: false
    });
    expect(result).toBe(HIGH_DEMAND_FALLBACK_MESSAGE);
    expect(reasonSpy).not.toHaveBeenCalled();
  });

  it("returns high-demand fallback without leaking 503 or UNAVAILABLE when Gemini is busy", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.TAVILY_API_KEY = "tvly-test-key";
    setSearchClient({
      async search() {
        return [];
      }
    });
    setAiClient({
      async reason() {
        throw new Error(
          '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}'
        );
      },
      extractStructuredVerdict: vi.fn()
    });

    const result = await processContent({
      id: "msg-503",
      chatId: "628123456789@s.whatsapp.net",
      from: "628123456789@s.whatsapp.net",
      body: "Warga RT 04 besok kerja bakti pukul 07.00 di balai warga.",
      deviceId: TEST_DEVICE_ID,
      hasAttachment: false
    });

    expect(result).toBe(HIGH_DEMAND_FALLBACK_MESSAGE);
    expect(result).not.toContain("503");
    expect(result).not.toContain("UNAVAILABLE");
  });

  it("appends suspicious-signal warning when AI degrades on a ruleFloor >= 50 message", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.TAVILY_API_KEY = "tvly-test-key";
    setSearchClient({
      async search() {
        return [];
      }
    });
    setAiClient({
      async reason() {
        throw new Error("503 UNAVAILABLE high demand");
      },
      extractStructuredVerdict: vi.fn()
    });

    const result = await processContent({
      id: "msg-punycode-degraded",
      chatId: "628123456789@s.whatsapp.net",
      from: "628123456789@s.whatsapp.net",
      body: "Cek promo resmi di https://xn--bca-promo.example/klaim",
      deviceId: TEST_DEVICE_ID,
      hasAttachment: false
    });

    expect(result).toBe(`${HIGH_DEMAND_FALLBACK_MESSAGE}\n\n${SUSPICIOUS_SIGNAL_WARNING}`);
  });

  it("runs ai_verification on AI_ANALYSIS when GEMINI_API_KEY and TAVILY_API_KEY are configured", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.TAVILY_API_KEY = "tvly-test-key";
    const fakeSearchClient: SearchClient = {
      async search() {
        return [
          {
            title: "Info Resmi",
            url: "https://example.go.id/info-resmi",
            content: "Pengumuman warga biasa."
          }
        ];
      }
    };
    setSearchClient(fakeSearchClient);
    setAiClient({
      async reason() {
        return {
          text: "Pengumuman warga biasa.",
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }
        };
      },
      async extractStructuredVerdict() {
        return {
          text: JSON.stringify({
            kategori: "legitimate",
            risk_score: 5,
            alasan: "Terlihat seperti pengumuman warga lokal.",
            confidence: "high"
          }),
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }
        };
      }
    });

    const result = await processContent({
      id: "msg-3",
      chatId: "628123456789@s.whatsapp.net",
      from: "628123456789@s.whatsapp.net",
      body: "Warga RT 04 besok kerja bakti pukul 07.00 di balai warga.",
      deviceId: TEST_DEVICE_ID,
      hasAttachment: false
    });
    expect(result).toContain("*Status:* Tidak ditemukan indikasi");
    expect(result).toContain("*Kategori:* legitimate");
    expect(result).toContain("*Skor Risiko:* 5/100");
    expect(result).toContain("*Confidence:* high");
    expect(result).toContain("*Saran Tindakan:*");
    expect(result).toContain("*Sumber Terverifikasi:*");
    expect(result).toContain("Info Resmi");
    expect(result).toContain("https://example.go.id/info-resmi");
  });
});

describe("MessageDeduplicator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("claims a messageId once and rejects duplicates until TTL expires", () => {
    const dedup = new MessageDeduplicator(60_000, 100);
    try {
      expect(dedup.claim("MSG-1")).toBe(true);
      expect(dedup.claim("MSG-1")).toBe(false);
      expect(dedup.claim("MSG-2")).toBe(true);

      vi.advanceTimersByTime(60_000);
      expect(dedup.claim("MSG-1")).toBe(true);
    } finally {
      dedup.dispose();
    }
  });

  it("evicts the oldest entry when maxEntries is reached", () => {
    const dedup = new MessageDeduplicator(60_000, 2);
    try {
      expect(dedup.claim("ID-1")).toBe(true);
      expect(dedup.claim("ID-2")).toBe(true);
      expect(dedup.claim("ID-3")).toBe(true);
      // ID-1 was evicted as oldest, so it can be claimed again.
      expect(dedup.claim("ID-1")).toBe(true);
    } finally {
      dedup.dispose();
    }
  });
});

describe("POST /webhook/gowa route reply", () => {
  let prevSecret: string | undefined;
  let prevBaseUrl: string | undefined;
  let prevUser: string | undefined;
  let prevPass: string | undefined;
  let prevGeminiKey: string | undefined;
  let prevTavilyKey: string | undefined;
  let fetchSpy: ReturnType<typeof vi.spyOn<typeof globalThis, "fetch">>;

  beforeEach(() => {
    senderRateLimiter.clear();
    messageDeduplicator.clear();
    setAiClient(null);
    setSearchClient(null);
    prevSecret = process.env.GOWA_WEBHOOK_SECRET;
    prevBaseUrl = process.env.GOWA_BASE_URL;
    prevUser = process.env.GOWA_BASIC_USER;
    prevPass = process.env.GOWA_BASIC_PASS;
    prevGeminiKey = process.env.GEMINI_API_KEY;
    prevTavilyKey = process.env.TAVILY_API_KEY;

    process.env.GOWA_WEBHOOK_SECRET = TEST_SECRET;
    process.env.GOWA_BASE_URL = "http://gowa:3000";
    process.env.GOWA_BASIC_USER = TEST_USER;
    process.env.GOWA_BASIC_PASS = TEST_PASS;
    delete process.env.GEMINI_API_KEY;
    delete process.env.TAVILY_API_KEY;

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
    setAiClient(null);
    setSearchClient(null);
    vi.restoreAllMocks();
    if (prevSecret === undefined) delete process.env.GOWA_WEBHOOK_SECRET;
    else process.env.GOWA_WEBHOOK_SECRET = prevSecret;
    if (prevBaseUrl === undefined) delete process.env.GOWA_BASE_URL;
    else process.env.GOWA_BASE_URL = prevBaseUrl;
    if (prevUser === undefined) delete process.env.GOWA_BASIC_USER;
    else process.env.GOWA_BASIC_USER = prevUser;
    if (prevPass === undefined) delete process.env.GOWA_BASIC_PASS;
    else process.env.GOWA_BASIC_PASS = prevPass;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    if (prevTavilyKey === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = prevTavilyKey;
  });

  it("replies TOO_BRIEF with Basic Auth and X-Device-Id for short @s.whatsapp.net chat", async () => {
    const rawBody = JSON.stringify({
      device_id: TEST_DEVICE_ID,
      device_jid: "6285183340030@s.whatsapp.net",
      event: "message",
      payload: {
        body: "we",
        chat_id: "6289604920030@s.whatsapp.net",
        chat_lid: "90366229401610@lid",
        from: "6289604920030@s.whatsapp.net",
        from_lid: "90366229401610@lid",
        from_name: "sender",
        id: "3EB0F0049D5F927ABCB888",
        is_business: true,
        is_from_me: false,
        sender_display_name: "Sender",
        timestamp: "2026-12-29T14:30:50Z",
        verified_level: "unknown",
        verified_name: "sender"
      },
      timestamp: "2026-12-29T14:30:50Z"
    });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, receivedAt: expect.any(String) });
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("http://gowa:3000/send/message");
    expect(init?.method).toBe("POST");
    const expectedAuth = `Basic ${Buffer.from(`${TEST_USER}:${TEST_PASS}`).toString("base64")}`;
    expect(init?.headers).toEqual({
      "Content-Type": "application/json",
      "X-Device-Id": TEST_DEVICE_ID,
      Authorization: expectedAuth
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      phone: "6289604920030@s.whatsapp.net",
      message: TOO_BRIEF_MESSAGE,
      reply_message_id: "3EB0F0049D5F927ABCB888"
    });
  });

  it("downloads document via streaming endpoint and replies HARD_BLOCK on disguised executable", async () => {
    const peBytes = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/message/DOC1/download")) {
        return new Response(new Uint8Array(peBytes), {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" }
        });
      }
      return new Response(JSON.stringify({ code: "SUCCESS" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    });

    const rawBody = JSON.stringify({
      device_id: TEST_DEVICE_ID,
      event: "message",
      payload: {
        id: "DOC1",
        chat_id: "6289604920030@s.whatsapp.net",
        from: "6289604920030@s.whatsapp.net",
        is_from_me: false,
        body: "",
        document: "statics/media/1798633667-invoice.pdf.exe",
        media_info: {
          file_length: peBytes.length,
          file_name: "invoice.pdf.exe",
          file_sha256: peBytes.length > 0 ? "iGT7vL5Nl4zWpQezuEJ8XKLYvWVIdqGjXeld52BzkkU=" : "",
          mime_type: "application/pdf"
        }
      }
    });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(200);
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
    expect(fetchSpy.mock.calls[0]?.[0]).toBe("http://gowa:3000/message/DOC1/download");
    const sentReply = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body));
    expect(sentReply).toEqual({
      phone: "6289604920030@s.whatsapp.net",
      message: HARD_BLOCK_MESSAGE,
      reply_message_id: "DOC1"
    });
  });

  it("handles live-shaped captioned PDF, captioned .jfif image, audio, and captioned video payloads", async () => {
    const jpegHeader = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01
    ]);
    const pdfHeader = Buffer.from("%PDF-1.7\n%synthetic\n", "ascii");
    const mp3Header = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    const mp4Header = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
      0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32
    ]);

    const cases: Array<{ id: string; bytes: Buffer; mime: string; body: Record<string, unknown> }> = [
      {
        id: "PDF-CAP",
        bytes: pdfHeader,
        mime: "application/pdf",
        body: {
          device_id: TEST_DEVICE_ID,
          device_jid: "6285183340030@s.whatsapp.net",
          event: "message",
          payload: {
            id: "PDF-CAP",
            body: "this is the caption of pdf file",
            chat_id: "6289604920030@s.whatsapp.net",
            from: "6289604920030@s.whatsapp.net",
            is_from_me: false,
            document: {
              caption: "this is the caption of pdf file",
              path: "statics/media/1798633732-ALP_Proposal-AI.pdf"
            },
            media_info: {
              file_length: 673164,
              file_name: "ALP_Proposal-AI.pdf",
              file_sha256: "iGT7vL5Nl4zWpQezuEJ8XKLYvWVIdqGjXeld52BzkkU=",
              mime_type: "application/pdf"
            }
          },
          timestamp: "2026-12-30T12:28:51Z"
        }
      },
      {
        id: "IMG-CAP",
        bytes: jpegHeader,
        mime: "image/jpeg",
        body: {
          device_id: TEST_DEVICE_ID,
          device_jid: "6285183340030@s.whatsapp.net",
          event: "message",
          payload: {
            id: "IMG-CAP",
            body: "this is image with caption",
            chat_id: "6289604920030@s.whatsapp.net",
            from: "6289604920030@s.whatsapp.net",
            is_from_me: false,
            image: {
              caption: "this is image with caption",
              path: "statics/media/1798633935-image_20261230_123215_this_is_image_with_caption.jfif"
            },
            media_info: {
              file_length: 38210,
              file_sha256: "nfdPjDdsAZWYtFOTrLI+UOUhUtrvWkwdGgLu27loAnA=",
              height: 700,
              mime_type: "image/jpeg",
              width: 700
            }
          },
          timestamp: "2026-12-30T12:32:14Z"
        }
      },
      {
        id: "AUD-1",
        bytes: mp3Header,
        mime: "audio/mpeg",
        body: {
          device_id: TEST_DEVICE_ID,
          device_jid: "6285183340030@s.whatsapp.net",
          event: "message",
          payload: {
            id: "AUD-1",
            chat_id: "6289604920030@s.whatsapp.net",
            from: "6289604920030@s.whatsapp.net",
            is_from_me: false,
            audio: "statics/media/1798633296-audio_20261230_122136.mp3",
            media_info: {
              file_length: 166629,
              file_sha256: "wU3eTt1pszg4J+XSACPA8I0+BeolIWAdtgSytYyphhM=",
              mime_type: "audio/mpeg",
              seconds: 26
            }
          },
          timestamp: "2026-12-30T12:21:36Z"
        }
      },
      {
        id: "VID-CAP",
        bytes: mp4Header,
        mime: "video/mp4",
        body: {
          device_id: TEST_DEVICE_ID,
          device_jid: "6285183340030@s.whatsapp.net",
          event: "message",
          payload: {
            id: "VID-CAP",
            body: "this is the caption of the video",
            chat_id: "6289604920030@s.whatsapp.net",
            from: "6289604920030@s.whatsapp.net",
            is_from_me: false,
            video: {
              caption: "this is the caption of the video",
              path: "statics/media/1798634041-video_20261230_123401.mp4"
            },
            media_info: {
              file_length: 2876960,
              file_sha256: "wt8MOpP0qSvqRxLc7G2DuZS2VX1TXVS0MxZtqcKdWSw=",
              height: 1080,
              mime_type: "video/mp4",
              seconds: 53,
              width: 1920
            }
          },
          timestamp: "2026-12-30T12:34:01Z"
        }
      }
    ];

    for (const c of cases) {
      senderRateLimiter.clear();
      messageDeduplicator.clear();
      fetchSpy.mockClear();
      fetchSpy.mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith(`/message/${c.id}/download`)) {
          return new Response(new Uint8Array(c.bytes), {
            status: 200,
            headers: { "Content-Type": c.mime }
          });
        }
        return new Response(JSON.stringify({ code: "SUCCESS" }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      });

      const rawBody = JSON.stringify(c.body);
      const res = await request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", signPayload(rawBody))
        .send(rawBody);

      expect(res.status).toBe(200);
      await vi.waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(2);
      });
      const sentReply = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body));
      expect(sentReply.message).toBe(GENERAL_FALLBACK_MESSAGE);
    }
  });

  it("replies TOO_BRIEF for private @lid chat and defaults omitted body to empty string", async () => {
    const rawBody = JSON.stringify({
      device_id: TEST_DEVICE_ID,
      event: "message",
      payload: {
        id: "MSG456",
        chat_id: "90366229401610@lid",
        from: "90366229401610@lid",
        is_from_me: false
      }
    });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(200);
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      phone: "90366229401610@lid",
      message: TOO_BRIEF_MESSAGE,
      reply_message_id: "MSG456"
    });
  });

  it("skips group chats (@g.us)", async () => {
    const rawBody = JSON.stringify({
      device_id: TEST_DEVICE_ID,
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
        device_id: TEST_DEVICE_ID,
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

  it("skips outgoing/self messages (is_from_me: true)", async () => {
    const rawBody = JSON.stringify({
      device_id: TEST_DEVICE_ID,
      event: "message",
      payload: {
        id: "SELF1",
        chat_id: "628123456789@s.whatsapp.net",
        from: "628123456789@s.whatsapp.net",
        is_from_me: true,
        body: "Hello"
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

  it("skips non-message events such as message.ack", async () => {
    const rawBody = JSON.stringify({
      device_id: TEST_DEVICE_ID,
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

  it("skips message payloads that fail zod schema validation", async () => {
    const invalidBodies = [
      {
        event: "message",
        payload: {
          id: "NO_DEV",
          chat_id: "628123456789@s.whatsapp.net",
          from: "628123456789@s.whatsapp.net",
          is_from_me: false,
          body: "missing device_id"
        }
      },
      {
        device_id: TEST_DEVICE_ID,
        event: "message",
        payload: {
          id: "NO_CHAT",
          from: "628123456789@s.whatsapp.net",
          is_from_me: false,
          body: "missing chat_id"
        }
      }
    ];

    for (const payload of invalidBodies) {
      const rawBody = JSON.stringify(payload);
      const res = await request(app)
        .post("/webhook/gowa")
        .set("Content-Type", "application/json")
        .set("X-Hub-Signature-256", signPayload(rawBody))
        .send(rawBody);

      expect(res.status).toBe(200);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("still returns 200 when outbound GOWA request fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchSpy.mockResolvedValueOnce(new Response("error", { status: 500 }));
    const rawBody = JSON.stringify({
      device_id: TEST_DEVICE_ID,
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
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  it("drops duplicate payload.id deliveries and replies only once", async () => {
    const rawBody = JSON.stringify({
      device_id: TEST_DEVICE_ID,
      event: "message",
      payload: {
        id: "DUP-1",
        chat_id: "628123456789@s.whatsapp.net",
        from: "628123456789@s.whatsapp.net",
        is_from_me: false,
        body: "ping"
      }
    });

    const res1 = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);
    const res2 = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("acknowledges 200 immediately before slow AI verification finishes", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.TAVILY_API_KEY = "tvly-test-key";

    let resolveReason: ((value: { text: string; usage: { inputTokens: number; outputTokens: number; totalTokens: number } }) => void) | undefined;
    const reasonStarted = new Promise<void>((resolve) => {
      setSearchClient({
        async search() {
          return [
            {
              title: "Sumber Resmi",
              url: "https://example.go.id/klarifikasi",
              content: "Penipuan berkedok bansos."
            }
          ];
        }
      });
      setAiClient({
        reason() {
          resolve();
          return new Promise((r) => {
            resolveReason = r;
          });
        },
        async extractStructuredVerdict() {
          return {
            text: JSON.stringify({
              kategori: "scam",
              risk_score: 92,
              alasan: "Penipuan bantuan sosial palsu.",
              confidence: "high"
            }),
            usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }
          };
        }
      });
    });

    const rawBody = JSON.stringify({
      device_id: TEST_DEVICE_ID,
      event: "message",
      payload: {
        id: "SLOW-AI-1",
        chat_id: "628123456789@s.whatsapp.net",
        from: "628123456789@s.whatsapp.net",
        is_from_me: false,
        body: "Selamat anda mendapatkan bantuan sosial pemerintah segera klik tautan ini."
      }
    });

    const res = await request(app)
      .post("/webhook/gowa")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", signPayload(rawBody))
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, receivedAt: expect.any(String) });

    await reasonStarted;
    expect(fetchSpy).not.toHaveBeenCalled();

    resolveReason?.({
      text: "Analisis selesai.",
      usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 }
    });
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    const sent = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(sent.reply_message_id).toBe("SLOW-AI-1");
    expect(sent.message).toContain("*Status:* Berbahaya");
    expect(sent.message).toContain("*Kategori:* scam");
    expect(sent.message).toContain("*Skor Risiko:* 92/100");
    expect(sent.message).toContain("*Confidence:* high");
    expect(sent.message).toContain("*Saran Tindakan:*");
  });
});
