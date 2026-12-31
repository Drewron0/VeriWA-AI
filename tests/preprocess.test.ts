import crypto from "node:crypto";
import dns from "node:dns/promises";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashAndInspectStream } from "../src/features/preprocess/fileInspector.js";
import { runPreProcess } from "../src/features/preprocess/preprocess.service.js";
import type { PreProcessOutput } from "../src/features/preprocess/preprocess.types.js";
import { decideRoute } from "../src/features/preprocess/decisionRoute.js";
import { decodeSafeBrowsingV5Protobuf } from "../src/features/preprocess/urlInspector.js";

function buildStoredZip(entryName: string, content: Buffer = Buffer.from("synthetic")): Buffer {
  const nameBuf = Buffer.from(entryName, "utf8");
  const crc = zlib.crc32(content);

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(0, 8);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(content.length, 18);
  localHeader.writeUInt32LE(content.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(localHeader, 30);

  const cdOffset = localHeader.length + content.length;
  const cdHeader = Buffer.alloc(46 + nameBuf.length);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt32LE(crc, 16);
  cdHeader.writeUInt32LE(content.length, 20);
  cdHeader.writeUInt32LE(content.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42);
  nameBuf.copy(cdHeader, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, content, cdHeader, eocd]);
}

function bufferToStream(chunks: Buffer[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new Uint8Array(chunk));
      }
      controller.close();
    }
  });
}

let prevGsbKey: string | undefined;
let prevMbKey: string | undefined;

beforeEach(() => {
  prevGsbKey = process.env.GOOGLE_SAFE_BROWSING_API_KEY;
  prevMbKey = process.env.MALWAREBAZAAR_AUTH_KEY;
  delete process.env.GOOGLE_SAFE_BROWSING_API_KEY;
  delete process.env.MALWAREBAZAAR_AUTH_KEY;
});

afterEach(() => {
  vi.restoreAllMocks();
  if (prevGsbKey === undefined) delete process.env.GOOGLE_SAFE_BROWSING_API_KEY;
  else process.env.GOOGLE_SAFE_BROWSING_API_KEY = prevGsbKey;
  if (prevMbKey === undefined) delete process.env.MALWAREBAZAAR_AUTH_KEY;
  else process.env.MALWAREBAZAAR_AUTH_KEY = prevMbKey;
});

describe("Pre-processing text normalization", () => {
  it("strips targeted invisible chars, applies NFKC, collapses whitespace, and preserves compound emojis", async () => {
    const out = await runPreProcess({
      text: "  Cek\u200b   \u202eＨｅｌｌｏ\uFEFF\u00AD\u2060  👨‍👩‍👧‍👦  ",
      hasAttachment: false
    });

    expect(out.sanitizedText).toBe("Cek Hello 👨‍👩‍👧‍👦");
    expect(out.sanitizedText).toContain("👨‍👩‍👧‍👦");
    expect(out.technicalFlags).toEqual([]);
    expect(out.ruleFloor).toBe(0);
    expect(out.hardBlock).toBe(false);
  });

  it("does not flag plain prose containing xn-- or mixed scripts without a URL", async () => {
    const out = await runPreProcess({
      text: "Contoh teks xn--bcaa-123 dan k\u0456k\u0441\u0430 tanpa tautan.",
      hasAttachment: false
    });

    expect(out.technicalFlags).toEqual([]);
    expect(out.ruleFloor).toBe(0);
    expect(out.hardBlock).toBe(false);
  });
});

describe("Streaming SHA-256 & file inspection", () => {
  it("computes SHA-256 incrementally across multiple chunks and captures 8KB header only", async () => {
    const chunkA = Buffer.alloc(6_000, 0x41);
    const chunkB = Buffer.alloc(6_000, 0x42);
    const expectedHash = crypto
      .createHash("sha256")
      .update(chunkA)
      .update(chunkB)
      .digest("hex");

    const streamed = await hashAndInspectStream(bufferToStream([chunkA, chunkB]), {
      filename: "notes.txt",
      mimeDeclared: "text/plain"
    });

    expect(streamed.byteLength).toBe(12_000);
    expect(streamed.sha256).toBe(expectedHash);
    expect(streamed.headerBytes.length).toBe(8_192);
    expect(streamed.zipBuffer).toBeUndefined();
  });

  it("aborts immediately when streamed attachment exceeds maxBytes", async () => {
    const bigChunk = Buffer.alloc(2_048, 0x55);
    await expect(
      hashAndInspectStream(bufferToStream([bigChunk]), {
        filename: "huge.bin",
        maxBytes: 1_024
      })
    ).rejects.toThrow("ATTACHMENT_TOO_LARGE");
  });

  it("flags disguised APK (.pdf) as magic_bytes_mismatch with hardBlock=true", async () => {
    const apkBuf = buildStoredZip("AndroidManifest.xml");
    const streamed = await hashAndInspectStream(bufferToStream([apkBuf]), {
      filename: "undangan_nikah.pdf",
      mimeDeclared: "application/pdf"
    });

    const out = await runPreProcess({
      text: "Silakan buka file ini",
      hasAttachment: true,
      attachment: streamed
    });

    expect(out.technicalFlags).toContain("magic_bytes_mismatch");
    expect(out.ruleFloor).toBe(85);
    expect(out.hardBlock).toBe(true);
    expect(decideRoute(out)).toBe("HARD_BLOCK");
  });

  it("flags double extension (.pdf.exe) as double_extension_exec with hardBlock=true", async () => {
    const peBuf = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    const streamed = await hashAndInspectStream(bufferToStream([peBuf]), {
      filename: "invoice.pdf.exe"
    });

    const out = await runPreProcess({
      text: "Invoice terbaru",
      hasAttachment: true,
      attachment: streamed
    });

    expect(out.technicalFlags).toContain("double_extension_exec");
    expect(out.ruleFloor).toBe(85);
    expect(out.hardBlock).toBe(true);
    expect(decideRoute(out)).toBe("HARD_BLOCK");
  });

  it("flags plain app.apk as plain_executable with ruleFloor=50 (not hardBlock)", async () => {
    const apkBuf = buildStoredZip("AndroidManifest.xml");
    const streamed = await hashAndInspectStream(bufferToStream([apkBuf]), {
      filename: "installer.apk"
    });

    const out = await runPreProcess({
      text: "Aplikasi undangan",
      hasAttachment: true,
      attachment: streamed
    });

    expect(out.technicalFlags).toContain("plain_executable");
    expect(out.technicalFlags).not.toContain("double_extension_exec");
    expect(out.technicalFlags).not.toContain("magic_bytes_mismatch");
    expect(out.ruleFloor).toBe(50);
    expect(out.hardBlock).toBe(false);
    expect(decideRoute(out)).toBe("AI_ANALYSIS");
  });

  it("does not flag plain text (.txt) as magic_bytes_mismatch", async () => {
    const streamed = await hashAndInspectStream(
      bufferToStream([Buffer.from("Ini catatan biasa tanpa format biner.", "utf8")]),
      { filename: "catatan.txt", mimeDeclared: "text/plain" }
    );

    const out = await runPreProcess({
      text: "Catatan rapat",
      hasAttachment: true,
      attachment: streamed
    });

    expect(out.technicalFlags).toEqual([]);
    expect(out.ruleFloor).toBe(0);
    expect(out.hardBlock).toBe(false);
  });

  it("queries MalwareBazaar with Auth-Key and SHA-256 only and hard-blocks matches", async () => {
    process.env.MALWAREBAZAAR_AUTH_KEY = "mb-test-key";
    const peBuf = Buffer.from([0x4d, 0x5a, 0x00, 0x00]);
    const streamed = await hashAndInspectStream(bufferToStream([peBuf]), {
      filename: "app.exe"
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          query_status: "ok",
          data: [{ signature: "AgentTesla" }]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const out = await runPreProcess({
      text: "Cek file",
      hasAttachment: true,
      attachment: streamed
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("https://mb-api.abuse.ch/api/v1/");
    expect(init?.headers).toEqual({
      "Content-Type": "application/x-www-form-urlencoded",
      "Auth-Key": "mb-test-key"
    });
    expect(String(init?.body)).toBe(`query=get_info&hash=${streamed.sha256}`);

    expect(out.technicalFlags).toContain("malwarebazaar_match");
    expect(out.ruleFloor).toBe(85);
    expect(out.hardBlock).toBe(true);
    expect(decideRoute(out)).toBe("HARD_BLOCK");
  });
});

describe("URL shortlink SSRF, Safe Browsing v5, and Punycode check", () => {
  it("decodes binary application/x-protobuf threat responses from Safe Browsing v5", async () => {
    process.env.GOOGLE_SAFE_BROWSING_API_KEY = "gsb-test-key";

    const urlBytes = Buffer.from("testsafebrowsing.appspot.com/s/phishing.html", "utf8");
    // ThreatUrl { field 1 (url) = urlBytes, field 2 (packed threat_types) = [2 (SOCIAL_ENGINEERING)] }
    const threatMsg = Buffer.concat([
      Buffer.from([0x0a, urlBytes.length]),
      urlBytes,
      Buffer.from([0x12, 0x01, 0x02])
    ]);
    // SearchUrlsResponse { field 1 (threats) = threatMsg, field 2 (cache_duration) = { seconds: 300 } }
    const protoResponse = Buffer.concat([
      Buffer.from([0x0a, threatMsg.length]),
      threatMsg,
      Buffer.from([0x12, 0x03, 0x08, 0xac, 0x02])
    ]);

    expect(decodeSafeBrowsingV5Protobuf(protoResponse)).toEqual([
      {
        url: "testsafebrowsing.appspot.com/s/phishing.html",
        threatTypes: ["SOCIAL_ENGINEERING"]
      }
    ]);

    vi.spyOn(dns, "lookup").mockResolvedValue([
      { address: "93.184.216.34", family: 4 }
    ] as unknown as Awaited<ReturnType<typeof dns.lookup>>);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).startsWith("https://safebrowsing.googleapis.com/v5/urls:search")) {
        return new Response(new Uint8Array(protoResponse), {
          status: 200,
          headers: { "Content-Type": "application/x-protobuf" }
        });
      }
      return new Response(null, { status: 200 });
    });

    const out = await runPreProcess({
      text: "https://testsafebrowsing.appspot.com/s/phishing.html bro tadi aku nyoba dapet uang 3 juta",
      hasAttachment: false
    });

    expect(out.technicalFlags).toEqual(["safe_browsing_match"]);
    expect(out.evidence.some((e) => e.includes("SOCIAL_ENGINEERING"))).toBe(true);
    expect(out.ruleFloor).toBe(85);
    expect(out.hardBlock).toBe(true);
    expect(decideRoute(out)).toBe("HARD_BLOCK");
  });

  it("handles empty/safe application/x-protobuf Safe Browsing v5 responses without errors", async () => {
    process.env.GOOGLE_SAFE_BROWSING_API_KEY = "gsb-test-key";
    // SearchUrlsResponse with only field 2 (cache_duration) and no threats.
    const safeProto = Buffer.from([0x12, 0x03, 0x08, 0x90, 0x1c]);

    vi.spyOn(dns, "lookup").mockResolvedValue([
      { address: "93.184.216.34", family: 4 }
    ] as unknown as Awaited<ReturnType<typeof dns.lookup>>);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).startsWith("https://safebrowsing.googleapis.com/v5/urls:search")) {
        return new Response(new Uint8Array(safeProto), {
          status: 200,
          headers: { "Content-Type": "application/x-protobuf" }
        });
      }
      return new Response(null, { status: 200 });
    });

    const out = await runPreProcess({
      text: "Info resmi di https://example.com/berita hari ini",
      hasAttachment: false
    });

    expect(out.technicalFlags).toEqual([]);
    expect(out.ruleFloor).toBe(0);
    expect(out.hardBlock).toBe(false);
    expect(decideRoute(out)).toBe("AI_ANALYSIS");
  });

  it("resolves shortlinks safely and checks Google Safe Browsing v5 without emitting shortlink_resolved", async () => {
    process.env.GOOGLE_SAFE_BROWSING_API_KEY = "gsb-test-key";
    vi.spyOn(dns, "lookup").mockResolvedValue([
      { address: "93.184.216.34", family: 4 }
    ] as unknown as Awaited<ReturnType<typeof dns.lookup>>);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://bit.ly/abc123") {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://evil-login.example/auth" }
        });
      }
      if (url === "https://evil-login.example/auth") {
        return new Response(null, { status: 200 });
      }
      if (url.startsWith("https://safebrowsing.googleapis.com/v5/urls:search")) {
        return new Response(
          JSON.stringify({
            threats: [
              {
                url: "https://evil-login.example/auth",
                threatTypes: ["SOCIAL_ENGINEERING"]
              }
            ]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(null, { status: 404 });
    });

    const out = await runPreProcess({
      text: "Klik https://bit.ly/abc123 sekarang",
      hasAttachment: false
    });

    expect(out.resolvedUrls).toEqual(["https://evil-login.example/auth"]);
    expect(out.technicalFlags).toEqual(["safe_browsing_match"]);
    expect(out.ruleFloor).toBe(85);
    expect(out.hardBlock).toBe(true);
    expect(decideRoute(out)).toBe("HARD_BLOCK");
  });

  it("expands branded shortlinks not in shortlink_domains.json safely", async () => {
    vi.spyOn(dns, "lookup").mockResolvedValue([
      { address: "93.184.216.34", family: 4 }
    ] as unknown as Awaited<ReturnType<typeof dns.lookup>>);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "http://bima-3.co/TukarBons") {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://bimaplus.app.link/TukarBons" }
        });
      }
      return new Response(null, { status: 200 });
    });

    const out = await runPreProcess({
      text: "Yuk tukar poin di http://bima-3.co/TukarBons sebelum hangus",
      hasAttachment: false
    });

    expect(out.resolvedUrls).toEqual(["https://bimaplus.app.link/TukarBons"]);
    expect(out.technicalFlags).toEqual([]);
    expect(out.ruleFloor).toBe(0);
    expect(out.hardBlock).toBe(false);
    expect(decideRoute(out)).toBe("AI_ANALYSIS");
  });

  it("blocks SSRF redirects to loopback and link-local metadata IPs", async () => {
    vi.spyOn(dns, "lookup").mockImplementation(async (host) =>
      (host === "bit.ly"
        ? [{ address: "93.184.216.34", family: 4 }]
        : [{ address: "127.0.0.1", family: 4 }]) as unknown as Awaited<ReturnType<typeof dns.lookup>>
    );

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://bit.ly/ssrf") {
        return new Response(null, {
          status: 302,
          headers: { Location: "http://169.254.169.254/latest/meta-data/" }
        });
      }
      throw new Error(`SSRF request should never be fetched: ${url}`);
    });

    const out = await runPreProcess({
      text: "Cek link https://bit.ly/ssrf ini",
      hasAttachment: false
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(out.resolvedUrls).toEqual(["http://169.254.169.254/latest/meta-data/"]);
  });

  it("flags Punycode URLs with ruleFloor=50 and keeps tier scoring non-additive", async () => {
    const apkBuf = buildStoredZip("AndroidManifest.xml");
    const streamed = await hashAndInspectStream(bufferToStream([apkBuf]), {
      filename: "update.apk"
    });

    const out = await runPreProcess({
      text: "Buka hxxps://xn--bcaa-123[.]com/login",
      hasAttachment: true,
      attachment: streamed
    });

    expect(out.technicalFlags).toContain("plain_executable");
    expect(out.technicalFlags).toContain("punycode_domain");
    // Tier Math.max: 50 + 50 stays 50, never 100.
    expect(out.ruleFloor).toBe(50);
    expect(out.hardBlock).toBe(false);
    expect(decideRoute(out)).toBe("AI_ANALYSIS");
  });
});

describe("PII masking and decideRoute", () => {
  it("masks OTP digits, NIK, account, phone, and email without emitting flags or corrupting URLs", async () => {
    vi.spyOn(dns, "lookup").mockRejectedValue(new Error("ENOTFOUND"));
    const out = await runPreProcess({
      text: "Kirim kode OTP 482913 NIK 3578012345670001 ke rek 1234567890 atau WA 081234567890 email user@example.com info https://example.com/081234567890",
      hasAttachment: false
    });

    expect(out.technicalFlags).toEqual([]);
    expect(out.ruleFloor).toBe(0);
    expect(out.hardBlock).toBe(false);
    expect(out.sanitizedText).toContain("[REDACTED_OTP]");
    expect(out.sanitizedText).toContain("[REDACTED_NIK]");
    expect(out.sanitizedText).toContain("[REDACTED_ACCOUNT]");
    expect(out.sanitizedText).toContain("[REDACTED_PHONE]");
    expect(out.sanitizedText).toContain("[REDACTED_EMAIL]");
    expect(out.sanitizedText).toContain("https://example.com/081234567890");
    expect(out.sanitizedText).not.toContain("482913");
    expect(out.sanitizedText).not.toContain("3578012345670001");
  });

  it("routes short text without signals to TOO_BRIEF and empty text with attachment to AI_ANALYSIS", () => {
    const brief: PreProcessOutput = {
      sanitizedText: "halo",
      hasAttachment: false,
      resolvedUrls: [],
      technicalFlags: [],
      evidence: [],
      ruleFloor: 0,
      hardBlock: false
    };
    expect(decideRoute(brief)).toBe("TOO_BRIEF");

    const mediaOnly: PreProcessOutput = {
      ...brief,
      sanitizedText: "",
      hasAttachment: true
    };
    expect(decideRoute(mediaOnly)).toBe("AI_ANALYSIS");

    const blocked: PreProcessOutput = {
      ...brief,
      technicalFlags: ["malwarebazaar_match"],
      ruleFloor: 85,
      hardBlock: true
    };
    expect(decideRoute(blocked)).toBe("HARD_BLOCK");
  });
});
