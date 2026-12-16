import zlib from "node:zlib";
import type { EvalSample } from "../types/contracts.js";

export interface ZipEntrySpec {
  name: string;
  data: Buffer;
  encrypted?: boolean;
  declaredUncompressedSize?: number;
}

function crc32(buf: Buffer): number {
  return zlib.crc32(buf) >>> 0;
}

// Pure in-memory ZIP builder for harmless synthetic test and demo fixtures.
export function buildSyntheticZip(entries: ZipEntrySpec[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = entry.data;
    const checksum = crc32(raw);
    const compressed = raw;
    const gpFlags = entry.encrypted ? 0x0001 : 0x0000;
    const declaredUncompressed = entry.declaredUncompressedSize ?? raw.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(gpFlags, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(declaredUncompressed, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(gpFlags, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(declaredUncompressed, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

export function buildSyntheticZipBombHeaderOnly(params?: {
  entryCount?: number;
  declaredSizePerEntry?: number;
}): Buffer {
  const entryCount = params?.entryCount ?? 1;
  const declaredSize = params?.declaredSizePerEntry ?? 500 * 1024 * 1024;
  const specs: ZipEntrySpec[] = [];
  for (let i = 0; i < entryCount; i += 1) {
    specs.push({
      name: `bomb_${i}.txt`,
      data: Buffer.from("0000"),
      declaredUncompressedSize: declaredSize
    });
  }
  return buildSyntheticZip(specs);
}

// 1x1 valid PNG pixel (harmless visual fixture)
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

// Minimal valid JPEG SOI + APP0 header + EOI
const TINY_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9
]);

// Harmless Ogg header bytes for audio pipeline fixture
const TINY_OGG = Buffer.from("OggS\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x01\x13OpusHead\x01\x01\x38\x01\x80\xbb\x00\x00\x00\x00\x00", "binary");

export function buildSyntheticFixture(
  kind: NonNullable<EvalSample["inputPayload"]["syntheticFixture"]>
): { buffer: Buffer; defaultFilename: string; defaultMime: string } {
  switch (kind) {
    case "benign_apk_zip":
      return {
        buffer: buildSyntheticZip([
          { name: "AndroidManifest.xml", data: Buffer.from("<manifest package='com.example.benign.test'/>") },
          { name: "classes.dex", data: Buffer.from("BENIGN_SYNTHETIC_DEX_MARKER") },
          { name: "resources.arsc", data: Buffer.from("RES") }
        ]),
        defaultFilename: "undangan_nikah.pdf",
        defaultMime: "application/pdf"
      };
    case "benign_jar_zip":
      return {
        buffer: buildSyntheticZip([
          { name: "META-INF/MANIFEST.MF", data: Buffer.from("Manifest-Version: 1.0\r\n") },
          { name: "Main.class", data: Buffer.from("BENIGN_CLASS_MARKER") }
        ]),
        defaultFilename: "dokumen_pajak.pdf",
        defaultMime: "application/pdf"
      };
    case "benign_docx":
      return {
        buffer: buildSyntheticZip([
          { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
          { name: "word/document.xml", data: Buffer.from("<w:document>Jadwal rapat tim</w:document>") },
          { name: "_rels/.rels", data: Buffer.from("<Relationships/>") }
        ]),
        defaultFilename: "jadwal_rapat.docx",
        defaultMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      };
    case "benign_xlsx":
      return {
        buffer: buildSyntheticZip([
          { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
          { name: "xl/workbook.xml", data: Buffer.from("<workbook/>") },
          { name: "xl/worksheets/sheet1.xml", data: Buffer.from("<worksheet/>") }
        ]),
        defaultFilename: "rekap_kas_rt.xlsx",
        defaultMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      };
    case "benign_macro_docx":
      return {
        buffer: buildSyntheticZip([
          { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
          { name: "word/document.xml", data: Buffer.from("<w:document>Invoice</w:document>") },
          { name: "word/vbaProject.bin", data: Buffer.from("BENIGN_MACRO_MARKER") }
        ]),
        defaultFilename: "invoice_tagihan.docx",
        defaultMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      };
    case "benign_encrypted_zip":
      return {
        buffer: buildSyntheticZip([
          { name: "rahasia.pdf", data: Buffer.from("ENCRYPTED_PLACEHOLDER"), encrypted: true }
        ]),
        defaultFilename: "dokumen_penting.zip",
        defaultMime: "application/zip"
      };
    case "benign_nested_apk_zip":
      return {
        buffer: buildSyntheticZip([
          { name: "undangan/undangan.apk", data: Buffer.from("BENIGN_INNER_APK_MARKER") },
          { name: "readme.txt", data: Buffer.from("Buka lampiran") }
        ]),
        defaultFilename: "lampiran.zip",
        defaultMime: "application/zip"
      };
    case "benign_photo_zip":
      return {
        buffer: buildSyntheticZip([
          { name: "foto1.jpg", data: TINY_JPEG },
          { name: "jadwal.txt", data: Buffer.from("Jadwal kegiatan minggu") }
        ]),
        defaultFilename: "foto_kegiatan.zip",
        defaultMime: "application/zip"
      };
    case "benign_pe_header": {
      const buf = Buffer.alloc(64);
      buf.write("MZ", 0, "ascii");
      buf.write("BENIGN_PE_HEADER_TEST_ONLY", 8, "ascii");
      return { buffer: buf, defaultFilename: "struk_pembayaran.png", defaultMime: "image/png" };
    }
    case "benign_elf_header": {
      const buf = Buffer.alloc(64);
      buf[0] = 0x7f;
      buf.write("ELF", 1, "ascii");
      buf.write("BENIGN_ELF_HEADER_TEST", 8, "ascii");
      return { buffer: buf, defaultFilename: "panduan.txt", defaultMime: "text/plain" };
    }
    case "benign_lnk_header": {
      const buf = Buffer.alloc(64);
      buf[0] = 0x4c;
      buf[1] = 0x00;
      buf[2] = 0x00;
      buf[3] = 0x00;
      buf.writeUInt32LE(0x00021401, 4);
      return { buffer: buf, defaultFilename: "bonus.pdf", defaultMime: "application/pdf" };
    }
    case "benign_polyglot_jpg_apk": {
      const apkZip = buildSyntheticZip([
        { name: "AndroidManifest.xml", data: Buffer.from("<manifest/>") },
        { name: "classes.dex", data: Buffer.from("DEX_MARKER") }
      ]);
      return {
        buffer: Buffer.concat([TINY_JPEG, apkZip]),
        defaultFilename: "foto_paket.jpg",
        defaultMime: "image/jpeg"
      };
    }
    case "benign_poster_image":
      return { buffer: TINY_PNG, defaultFilename: "poster_promo.png", defaultMime: "image/png" };
    case "benign_voice_note":
      return { buffer: TINY_OGG, defaultFilename: "voice_note.ogg", defaultMime: "audio/ogg" };
  }
}
