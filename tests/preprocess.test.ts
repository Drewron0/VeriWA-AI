import crypto from "node:crypto";
import zlib from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  decideRoute,
  hashAndInspectStream,
  runPreProcess,
  type PreProcessOutput
} from "../src/features/preprocess/index.js";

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

describe("Pre-processing text normalization", () => {
  it("strips \\p{Cf} chars, applies NFKC, and detects mixed-script & Punycode", async () => {
    const out = await runPreProcess({
      text: "Cek \u200bＨｅｌｌｏ di hxxps://xn--bcaa-123[.]xyz dan k\u0456k\u0441\u0430",
      hasAttachment: false
    });

    expect(out.sanitizedText).not.toContain("\u200b");
    expect(out.sanitizedText).toContain("Hello");
    expect(out.technicalFlags).toContain("text_obfuscated");
    expect(out.technicalFlags).toContain("suspicious_tld");
    expect(out.ruleFloor).toBe(0);
    expect(out.hardBlock).toBe(false);
    expect(decideRoute(out)).toBe("AI_ANALYSIS");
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

    const out = await runPreProcess(
      { text: "Silakan buka file ini", hasAttachment: true, attachment: streamed },
      { malwareBazaarAuthKey: "" }
    );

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

    const out = await runPreProcess(
      { text: "Invoice terbaru", hasAttachment: true, attachment: streamed },
      { malwareBazaarAuthKey: "" }
    );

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

    const out = await runPreProcess(
      { text: "Aplikasi undangan", hasAttachment: true, attachment: streamed },
      { malwareBazaarAuthKey: "" }
    );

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

    const out = await runPreProcess(
      { text: "Catatan rapat", hasAttachment: true, attachment: streamed },
      { malwareBazaarAuthKey: "" }
    );

    expect(out.technicalFlags).toEqual([]);
    expect(out.ruleFloor).toBe(0);
    expect(out.hardBlock).toBe(false);
  });

  it("queries MalwareBazaar with Auth-Key and SHA-256 only and hard-blocks matches", async () => {
    const peBuf = Buffer.from([0x4d, 0x5a, 0x00, 0x00]);
    const streamed = await hashAndInspectStream(bufferToStream([peBuf]), {
      filename: "app.exe"
    });

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          query_status: "ok",
          data: [{ signature: "AgentTesla" }]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const out = await runPreProcess(
      { text: "Cek file", hasAttachment: true, attachment: streamed },
      { fetchImpl: fetchMock, malwareBazaarAuthKey: "mb-test-key" }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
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

describe("URL shortlink SSRF, Safe Browsing v5, and domain spoofing", () => {
  it("resolves shortlinks safely and checks Google Safe Browsing v5", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://bit.ly/abc123") {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://evil-login.xyz/auth" }
        });
      }
      if (url === "https://evil-login.xyz/auth") {
        return new Response(null, { status: 200 });
      }
      if (url.startsWith("https://safebrowsing.googleapis.com/v5/urls:search")) {
        return new Response(
          JSON.stringify({
            threats: [
              {
                url: "https://evil-login.xyz/auth",
                threatTypes: ["SOCIAL_ENGINEERING"]
              }
            ]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(null, { status: 404 });
    });

    const out = await runPreProcess(
      { text: "Klik https://bit.ly/abc123 sekarang", hasAttachment: false },
      {
        fetchImpl: fetchMock,
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        safeBrowsingApiKey: "gsb-test-key"
      }
    );

    expect(out.resolvedUrls).toEqual(["https://evil-login.xyz/auth"]);
    expect(out.technicalFlags).toContain("shortlink_resolved");
    expect(out.technicalFlags).toContain("suspicious_tld");
    expect(out.technicalFlags).toContain("safe_browsing_match");
    expect(out.ruleFloor).toBe(85);
    expect(out.hardBlock).toBe(true);
    expect(decideRoute(out)).toBe("HARD_BLOCK");
  });

  it("blocks SSRF redirects to loopback and link-local metadata IPs", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://bit.ly/ssrf") {
        return new Response(null, {
          status: 302,
          headers: { Location: "http://169.254.169.254/latest/meta-data/" }
        });
      }
      throw new Error(`SSRF request should never be fetched: ${url}`);
    });

    const out = await runPreProcess(
      { text: "Cek link https://bit.ly/ssrf ini", hasAttachment: false },
      {
        fetchImpl: fetchMock,
        dnsLookup: async (host) =>
          host === "bit.ly"
            ? [{ address: "93.184.216.34", family: 4 }]
            : [{ address: "127.0.0.1", family: 4 }],
        safeBrowsingApiKey: ""
      }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(out.resolvedUrls).toEqual(["http://169.254.169.254/latest/meta-data/"]);
  });

  it("flags brand impersonation & typosquatting and keeps ruleFloor non-additive (50)", async () => {
    const apkBuf = buildStoredZip("AndroidManifest.xml");
    const streamed = await hashAndInspectStream(bufferToStream([apkBuf]), {
      filename: "update.apk"
    });

    const out = await runPreProcess(
      {
        text: "Buka https://bca.co.id.verify-login.xyz/auth atau https://klikbcaa.com",
        hasAttachment: true,
        attachment: streamed
      },
      { malwareBazaarAuthKey: "", safeBrowsingApiKey: "" }
    );

    expect(out.technicalFlags).toContain("plain_executable");
    expect(out.technicalFlags).toContain("typosquat_domain");
    expect(out.technicalFlags).toContain("suspicious_tld");
    // Tier Math.max: 50 + 50 stays 50, never 100.
    expect(out.ruleFloor).toBe(50);
    expect(out.hardBlock).toBe(false);
    expect(decideRoute(out)).toBe("AI_ANALYSIS");
  });

  it("does not flag allowlisted official domains or short-token unrelated domains", async () => {
    const out = await runPreProcess(
      {
        text: "Kunjungi https://mybca.bca.co.id dan https://bar.com untuk info.",
        hasAttachment: false
      },
      { safeBrowsingApiKey: "" }
    );

    expect(out.technicalFlags).not.toContain("typosquat_domain");
  });
});

describe("Regex OTP detection, PII masking, and decideRoute", () => {
  it("flags OTP solicitation and masks OTP, NIK, account, phone, and email", async () => {
    const out = await runPreProcess({
      text: "Kirim kode OTP 482913 NIK 3578012345670001 ke rek 1234567890 atau WA 081234567890 email user@example.com",
      hasAttachment: false
    });

    expect(out.technicalFlags).toContain("otp_pin_mention");
    expect(out.sanitizedText).toContain("[REDACTED_OTP]");
    expect(out.sanitizedText).toContain("[REDACTED_NIK]");
    expect(out.sanitizedText).toContain("[REDACTED_ACCOUNT]");
    expect(out.sanitizedText).toContain("[REDACTED_PHONE]");
    expect(out.sanitizedText).toContain("[REDACTED_EMAIL]");
    expect(out.sanitizedText).not.toContain("482913");
    expect(out.sanitizedText).not.toContain("3578012345670001");
    expect(out.sanitizedText).not.toContain("081234567890");
    expect(out.ruleFloor).toBe(0);
    expect(out.hardBlock).toBe(false);
  });

  it("does not flag negation-aware bank security advisories", async () => {
    const out = await runPreProcess({
      text: "Waspada penipuan! Bank tidak pernah meminta kode OTP atau PIN Anda. Jangan bagikan OTP kepada siapa pun.",
      hasAttachment: false
    });

    expect(out.technicalFlags).not.toContain("otp_pin_mention");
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
