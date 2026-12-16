import { describe, expect, it } from "vitest";
import { normalizeFilename, normalizeText } from "../../src/pipeline/stage02_normalize.js";

describe("Suite C - Unicode Normalization, Zero-Width, BiDi & UTS #39", () => {
  it("C-01 strips zero-width chars splitting OTP keyword", () => {
    const res = normalizeText("Silakan kirim kode O\u200bT\u200bP Anda");
    expect(res.nfkcText).toContain("OTP");
    expect(res.detectedAnomalies.zeroWidthCount).toBe(2);
  });

  it("C-02 strips zero-width chars splitting URL", () => {
    const res = normalizeText("h\u200dttp://bit\u200b.ly/palsu");
    expect(res.nfkcText).toBe("http://bit.ly/palsu");
    expect(res.detectedAnomalies.zeroWidthCount).toBe(2);
  });

  it("C-03 strips Unicode Tag invisible prompt injection", () => {
    const hidden = "\u{E0049}\u{E0067}\u{E006E}\u{E006F}\u{E0072}\u{E0065}";
    const res = normalizeText(`Halo ${hidden} dunia`);
    expect(res.detectedAnomalies.unicodeTagCount).toBe(6);
    expect(res.nfkcText).not.toContain("\u{E0049}");
  });

  it("C-04 detects BiDi RLO override in text and filename", () => {
    const fname = normalizeFilename("undangan\u202egpj.apk");
    expect(fname.bidiRlo).toBe(true);
    expect(fname.normalized).toBe("undangangpj.apk");

    const text = normalizeText("Lihat file undangan\u202egpj.apk");
    expect(text.detectedAnomalies.bidiRloDetected).toBe(true);
  });

  it("C-05 detects Cyrillic mixed-script homoglyph domain", () => {
    const res = normalizeText("https://k\u04cf\u0456k\u042c\u0441\u0430.\u0441\u043em");
    expect(res.skeletonText.toLowerCase()).toContain("klikbca.com");
    expect(res.detectedAnomalies.mixedScriptTokens.length).toBeGreaterThan(0);
    expect(res.detectedAnomalies.confusableHits).toBeGreaterThan(0);
  });

  it("C-06 detects Greek alpha homoglyph lookalike", () => {
    const res = normalizeText("b\u03b1nk-m\u03b1ndiri.co.id");
    expect(res.skeletonText).toBe("bank-mandiri.co.id");
    expect(res.detectedAnomalies.mixedScriptTokens.length).toBe(1);
  });

  it("C-07 folds fullwidth and mathematical alphanumeric scam text via NFKC", () => {
    const res = normalizeText("ｋｌｉｋｂｃａ．ｃｏｍ \u{1D40A}\u{1D422}\u{1D42B}\u{1D422}\u{1D426} \u{1D40E}\u{1D413}\u{1D40F}");
    expect(res.nfkcText).toContain("klikbca.com");
    expect(res.nfkcText).toContain("Kirim OTP");
  });

  it("C-08 normalizes confusable CJK dot and fraction slash in URL", () => {
    const res = normalizeText("bca\u3002co\u3002id\u2044login");
    expect(res.skeletonText).toBe("bca.co.id/login");
  });

  it("C-09 executes double-pass stripping around NFKC", () => {
    const res = normalizeText("O\u00adT\ufeffP");
    expect(res.nfkcText).toBe("OTP");
    expect(res.detectedAnomalies.zeroWidthCount).toBe(2);
  });

  it("C-10 handles unpaired UTF-16 surrogates without throwing", () => {
    const res = normalizeText("\uD800hello\uDC00");
    expect(res.nfkcText).toContain("hello");
  });

  it("C-11 preserves legitimate non-Latin Arabic, Japanese, and family emoji ZWJ", () => {
    const res = normalizeText("Assalamu'alaikum \u0645\u0631\u062d\u0628\u0627 \u{1F468}\u200d\u{1F469}\u200d\u{1F467}");
    expect(res.detectedAnomalies.mixedScriptTokens.length).toBe(0);
    expect(res.detectedAnomalies.zeroWidthCount).toBe(0);
  });

  it("C-12 bounds massive zero-width padding DoS in O(n) time", () => {
    const huge = "\u200b".repeat(200_000) + "aman";
    const t0 = performance.now();
    const res = normalizeText(huge);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(150);
    expect(res.detectedAnomalies.wasTruncated).toBe(true);
    expect(res.detectedAnomalies.zeroWidthCount).toBeGreaterThan(1000);
  });

  it("C-13 handles combining diacritical spam (Zalgo text)", () => {
    const res = normalizeText("O\u0300\u0301\u0302\u0303\u0304T\u0305\u0306\u0307P");
    expect(res.nfkcText.length).toBeLessThan(12);
  });

  it("C-14 normalizes CRLF, CR, LS, PS line separators", () => {
    const res = normalizeText("baris1\r\nbaris2\rbaris3\u2028baris4\u2029baris5");
    expect(res.nfkcText).toBe("baris1\nbaris2\nbaris3\nbaris4\nbaris5");
  });
});
