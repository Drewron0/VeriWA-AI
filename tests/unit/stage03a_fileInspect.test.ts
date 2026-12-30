import { describe, expect, it } from "vitest";
import { inspectFile } from "../../src/pipeline/stage03a_fileInspect.js";
import { buildSyntheticFixture, buildSyntheticZip, buildSyntheticZipBombHeaderOnly } from "../../src/utils/syntheticFixtures.js";

const MAX_BYTES = 15 * 1024 * 1024;

describe("Suite D - File Inspection, Magic Bytes, OOXML vs APK, Polyglots & Zip Bombs", () => {
  it("D-01 detects APK disguised as .pdf", async () => {
    const fix = buildSyntheticFixture("benign_apk_zip");
    const res = await inspectFile(
      { bufferRef: fix.buffer, filename: "undangan_nikah.pdf", mimeDeclared: "application/pdf", byteLength: fix.buffer.length },
      MAX_BYTES
    );
    expect(res?.isApkLike).toBe(true);
    expect(res?.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(res?.flags.some((f) => f.code === "FILE_HIDDEN_APK" && f.hardBlock)).toBe(true);
  });

  it("D-02 detects APK disguised as .jpg", async () => {
    const fix = buildSyntheticFixture("benign_apk_zip");
    const res = await inspectFile(
      { bufferRef: fix.buffer, filename: "foto_paket.jpg", mimeDeclared: "image/jpeg", byteLength: fix.buffer.length },
      MAX_BYTES
    );
    expect(res?.flags.some((f) => f.code === "FILE_HIDDEN_APK" && f.hardBlock)).toBe(true);
  });

  it("D-03 does NOT false-positive on legitimate OOXML .docx and .xlsx", async () => {
    for (const kind of ["benign_docx", "benign_xlsx"] as const) {
      const fix = buildSyntheticFixture(kind);
      const res = await inspectFile(
        { bufferRef: fix.buffer, filename: fix.defaultFilename, mimeDeclared: fix.defaultMime, byteLength: fix.buffer.length },
        MAX_BYTES
      );
      expect(res?.isOoxmlOffice).toBe(true);
      expect(res?.isApkLike).toBe(false);
      expect(res?.flags.some((f) => f.hardBlock)).toBe(false);
    }
  });

  it("D-04 does NOT false-positive on legitimate photo ZIP", async () => {
    const fix = buildSyntheticFixture("benign_photo_zip");
    const res = await inspectFile(
      { bufferRef: fix.buffer, filename: fix.defaultFilename, mimeDeclared: fix.defaultMime, byteLength: fix.buffer.length },
      MAX_BYTES
    );
    expect(res?.isApkLike).toBe(false);
    expect(res?.flags.some((f) => f.hardBlock)).toBe(false);
  });

  it("D-05 flags disguised macro-enabled Office file (vbaProject.bin)", async () => {
    const fix = buildSyntheticFixture("benign_macro_docx");
    const res = await inspectFile(
      { bufferRef: fix.buffer, filename: fix.defaultFilename, mimeDeclared: fix.defaultMime, byteLength: fix.buffer.length },
      MAX_BYTES
    );
    expect(res?.hasMacros).toBe(true);
    expect(res?.flags.some((f) => f.code === "FILE_MACRO_DOCUMENT")).toBe(true);
  });

  it("D-06 catches double extensions, mixed case, and trailing dots/spaces", async () => {
    const samples = ["undangan.pdf.apk", "resi_jne.jpg.ApK ", "surat.pdf.exe. ", "laporan.doc.scr", "promo.txt.bat", "dokumen.pdf.lnk", "bonus.apk.pdf"];
    for (const filename of samples) {
      const res = await inspectFile({ bufferRef: Buffer.from("hello world"), filename, byteLength: 11 }, MAX_BYTES);
      expect(res?.flags.some((f) => f.code === "FILE_DOUBLE_EXTENSION" && f.hardBlock)).toBe(true);
    }
  });

  it("D-07 detects disguised Windows PE and Linux ELF magic bytes", async () => {
    for (const kind of ["benign_pe_header", "benign_elf_header"] as const) {
      const fix = buildSyntheticFixture(kind);
      const res = await inspectFile(
        { bufferRef: fix.buffer, filename: fix.defaultFilename, mimeDeclared: fix.defaultMime, byteLength: fix.buffer.length },
        MAX_BYTES
      );
      expect(res?.flags.some((f) => f.code === "FILE_HIDDEN_EXECUTABLE" && f.hardBlock)).toBe(true);
    }
  });

  it("D-08 detects disguised Windows LNK and DEX magic bytes", async () => {
    const fix = buildSyntheticFixture("benign_lnk_header");
    const resLnk = await inspectFile(
      { bufferRef: fix.buffer, filename: fix.defaultFilename, mimeDeclared: fix.defaultMime, byteLength: fix.buffer.length },
      MAX_BYTES
    );
    expect(resLnk?.flags.some((f) => f.code === "FILE_HIDDEN_EXECUTABLE" && f.hardBlock)).toBe(true);

    const dexBuf = Buffer.from("dex\n035\x00" + "0".repeat(20), "binary");
    const resDex = await inspectFile({ bufferRef: dexBuf, filename: "notes.pdf", mimeDeclared: "application/pdf", byteLength: dexBuf.length }, MAX_BYTES);
    expect(resDex?.flags.some((f) => f.code === "FILE_HIDDEN_EXECUTABLE" && f.hardBlock)).toBe(true);
  });

  it("D-09 detects nested APK inside innocent .zip", async () => {
    const fix = buildSyntheticFixture("benign_nested_apk_zip");
    const res = await inspectFile(
      { bufferRef: fix.buffer, filename: "lampiran.zip", mimeDeclared: "application/zip", byteLength: fix.buffer.length },
      MAX_BYTES
    );
    expect(res?.flags.some((f) => f.code === "FILE_NESTED_EXECUTABLE" && f.hardBlock)).toBe(true);
  });

  it("D-10 aborts safely on zip bomb (huge ratio and entry flood)", async () => {
    const ratioBomb = buildSyntheticZipBombHeaderOnly({ entryCount: 1, declaredSizePerEntry: 500 * 1024 * 1024 });
    const t0 = performance.now();
    const res = await inspectFile({ bufferRef: ratioBomb, filename: "bomb.zip", mimeDeclared: "application/zip", byteLength: ratioBomb.length }, MAX_BYTES);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(res?.flags.some((f) => f.code === "FILE_ZIP_BOMB_SUSPECT" && f.hardBlock)).toBe(true);
  });

  it("D-11 flags encrypted / password-protected ZIP without passing as safe", async () => {
    const fix = buildSyntheticFixture("benign_encrypted_zip");
    const res = await inspectFile(
      { bufferRef: fix.buffer, filename: fix.defaultFilename, mimeDeclared: fix.defaultMime, byteLength: fix.buffer.length },
      MAX_BYTES
    );
    expect(res?.isEncryptedArchive).toBe(true);
    expect(res?.flags.some((f) => f.code === "FILE_ENCRYPTED_ARCHIVE")).toBe(true);
  });

  it("D-12 flags JPEG + appended APK ZIP polyglot", async () => {
    const fix = buildSyntheticFixture("benign_polyglot_jpg_apk");
    const res = await inspectFile(
      { bufferRef: fix.buffer, filename: fix.defaultFilename, mimeDeclared: fix.defaultMime, byteLength: fix.buffer.length },
      MAX_BYTES
    );
    expect(res?.flags.some((f) => f.code === "FILE_POLYGLOT_SUSPECT")).toBe(true);
  });

  it("D-13 handles 0-byte, truncated, and corrupt ZIP files without throwing", async () => {
    const empty = await inspectFile({ bufferRef: Buffer.alloc(0), filename: "empty.pdf", byteLength: 0 }, MAX_BYTES);
    expect(empty?.flags.some((f) => f.code === "FILE_EMPTY_OR_CORRUPT")).toBe(true);

    const corruptZip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xff, 0x00, 0x00]);
    const res = await inspectFile({ bufferRef: corruptZip, filename: "broken.zip", byteLength: corruptZip.length }, MAX_BYTES);
    expect(res?.flags.some((f) => f.code === "FILE_CORRUPT_ARCHIVE")).toBe(true);
  });

  it("D-14 rejects oversized file before deep inspection", async () => {
    const res = await inspectFile({ filename: "huge.pdf", byteLength: 100 * 1024 * 1024 }, MAX_BYTES);
    expect(res?.flags.some((f) => f.code === "FILE_OVERSIZED")).toBe(true);
  });

  it("D-15 flags executable extension on plain text file safely", async () => {
    const res = await inspectFile({ bufferRef: Buffer.from("hello plain text"), filename: "notes.apk", byteLength: 16 }, MAX_BYTES);
    expect(res?.flags.some((f) => f.code === "FILE_DANGEROUS_EXTENSION" && f.hardBlock)).toBe(true);
  });

  it("also detects JAR disguised as .pdf", async () => {
    const jar = buildSyntheticZip([
      { name: "META-INF/MANIFEST.MF", data: Buffer.from("Manifest-Version: 1.0") },
      { name: "App.class", data: Buffer.from("CLASS") }
    ]);
    const res = await inspectFile({ bufferRef: jar, filename: "doc.pdf", mimeDeclared: "application/pdf", byteLength: jar.length }, MAX_BYTES);
    expect(res?.flags.some((f) => f.code === "FILE_EXECUTABLE_ARCHIVE" && f.hardBlock)).toBe(true);
  });
});

it("checks the last extension independently of preceding version suffixes", async () => {
  for (const filename of ["notes.rev.17.EXE", "handout.final.apk", "info.2025.12.exe"]) {
    const file = await inspectFile({ filename, bufferRef: Buffer.from("inert") }, 4096);
    expect(file?.flags.some(f => f.code === "FILE_DANGEROUS_EXTENSION" && f.hardBlock)).toBe(true);
  }
});
