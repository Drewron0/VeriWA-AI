import { createHash } from "node:crypto";
import { fileTypeFromBuffer } from "file-type";
import yauzl from "yauzl";
import { buildFlag, DANGEROUS_EXTENSIONS, DECEPTIVE_DOC_EXTENSIONS, LIMITS } from "../config/thresholds.js";
import { normalizeFilename } from "./stage02_normalize.js";
import type { FileInspectionResult, IncomingMedia, TechnicalFlag } from "../types/contracts.js";

function getExtensions(filename: string): string[] {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const parts = base.split(".").filter((p) => p.length > 0);
  if (parts.length <= 1) return [];
  return parts.slice(1).map((p) => p.toLowerCase());
}

function detectBinaryMagic(buffer: Buffer): { mime: string; ext: string; isExec: boolean } | null {
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return { mime: "application/vnd.microsoft.portable-executable", ext: "exe", isExec: true };
  }
  if (buffer.length >= 4 && buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) {
    return { mime: "application/x-elf", ext: "elf", isExec: true };
  }
  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0xfe && buffer[1] === 0xed && buffer[2] === 0xfa && (buffer[3] === 0xce || buffer[3] === 0xcf)) ||
      (buffer[0] === 0xcf && buffer[1] === 0xfa && buffer[2] === 0xed && buffer[3] === 0xfe) ||
      (buffer[0] === 0xce && buffer[1] === 0xfa && buffer[2] === 0xed && buffer[3] === 0xfe))
  ) {
    return { mime: "application/x-mach-binary", ext: "macho", isExec: true };
  }
  if (buffer.length >= 4 && buffer[0] === 0xca && buffer[1] === 0xfe && buffer[2] === 0xba && buffer[3] === 0xbe) {
    return { mime: "application/java-vm", ext: "class", isExec: true };
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x4c &&
    buffer[1] === 0x00 &&
    buffer[2] === 0x00 &&
    buffer[3] === 0x00 &&
    buffer[4] === 0x01 &&
    buffer[5] === 0x14 &&
    buffer[6] === 0x02 &&
    buffer[7] === 0x00
  ) {
    return { mime: "application/x-ms-shortcut", ext: "lnk", isExec: true };
  }
  if (buffer.length >= 4 && buffer[0] === 0x64 && buffer[1] === 0x65 && buffer[2] === 0x78 && buffer[3] === 0x0a) {
    return { mime: "application/vnd.android.dex", ext: "dex", isExec: true };
  }
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
    return { mime: "application/zip", ext: "zip", isExec: false };
  }
  if (buffer.length >= 4 && buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) {
    return { mime: "application/pdf", ext: "pdf", isExec: false };
  }
  return null;
}

interface ZipInspectionSummary {
  entryCount: number;
  totalUncompressedBytes: number;
  isApkLike: boolean;
  isJarLike: boolean;
  isOoxmlOffice: boolean;
  hasMacros: boolean;
  isEncryptedArchive: boolean;
  hasNestedExecutable: boolean;
  nestedExecName: string | null;
  zipBombSuspect: boolean;
  corrupt: boolean;
}

// Inspect ZIP central directory strictly lazily without decompressing any entry payload.
function inspectZipCentralDirectory(buffer: Buffer): Promise<ZipInspectionSummary> {
  return new Promise((resolve) => {
    const summary: ZipInspectionSummary = {
      entryCount: 0,
      totalUncompressedBytes: 0,
      isApkLike: false,
      isJarLike: false,
      isOoxmlOffice: false,
      hasMacros: false,
      isEncryptedArchive: false,
      hasNestedExecutable: false,
      nestedExecName: null,
      zipBombSuspect: false,
      corrupt: false
    };

    let hasContentTypes = false;
    let hasOfficeFolder = false;
    let hasManifestMf = false;
    let hasClassEntry = false;
    let settled = false;

    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (hasContentTypes && hasOfficeFolder && !summary.isApkLike) {
        summary.isOoxmlOffice = true;
      }
      if (hasManifestMf && hasClassEntry) {
        summary.isJarLike = true;
      }
      resolve(summary);
    };

    yauzl.fromBuffer(buffer, { lazyEntries: true, decodeStrings: true, validateEntrySizes: false }, (err, zipFile) => {
      if (err || !zipFile) {
        summary.corrupt = true;
        finish();
        return;
      }

      zipFile.on("error", () => {
        summary.corrupt = true;
        try {
          zipFile.close();
        } catch {
          // ignore close error
        }
        finish();
      });

      zipFile.on("end", () => {
        try {
          zipFile.close();
        } catch {
          // ignore close error
        }
        finish();
      });

      zipFile.on("entry", (entry: yauzl.Entry) => {
        summary.entryCount += 1;
        const uncompressed = Math.max(0, entry.uncompressedSize ?? 0);
        const compressed = Math.max(1, entry.compressedSize ?? 1);
        summary.totalUncompressedBytes += uncompressed;

        const ratio = uncompressed / compressed;
        if (
          summary.entryCount > LIMITS.ZIP_MAX_ENTRIES ||
          summary.totalUncompressedBytes > LIMITS.ZIP_MAX_UNCOMPRESSED_BYTES ||
          (uncompressed >= LIMITS.ZIP_MIN_RATIO_BYTES && ratio > LIMITS.ZIP_MAX_COMPRESSION_RATIO)
        ) {
          summary.zipBombSuspect = true;
          try {
            zipFile.close();
          } catch {
            // ignore
          }
          finish();
          return;
        }

        if (((entry.generalPurposeBitFlag ?? 0) & 0x0001) !== 0) {
          summary.isEncryptedArchive = true;
        }

        const lowerName = entry.fileName.toLowerCase();
        if (
          lowerName === "androidmanifest.xml" ||
          lowerName === "classes.dex" ||
          lowerName === "resources.arsc" ||
          /^meta-inf\/.*\.(rsa|dsa|ec)$/.test(lowerName)
        ) {
          summary.isApkLike = true;
        }
        if (lowerName === "meta-inf/manifest.mf") {
          hasManifestMf = true;
        }
        if (lowerName.endsWith(".class")) {
          hasClassEntry = true;
        }
        if (lowerName === "[content_types].xml") {
          hasContentTypes = true;
        }
        if (lowerName.startsWith("word/") || lowerName.startsWith("xl/") || lowerName.startsWith("ppt/")) {
          hasOfficeFolder = true;
        }
        if (lowerName.endsWith("vbaproject.bin")) {
          summary.hasMacros = true;
        }

        const entryExts = getExtensions(lowerName);
        const lastExt = entryExts[entryExts.length - 1];
        if (lastExt && DANGEROUS_EXTENSIONS.has(lastExt)) {
          summary.hasNestedExecutable = true;
          summary.nestedExecName = entry.fileName.slice(0, 80);
        }

        zipFile.readEntry();
      });

      zipFile.readEntry();
    });
  });
}

function hasPolyglotTrailer(buffer: Buffer, detectedMime: string | null): boolean {
  if (!detectedMime) return false;
  const isMedia =
    detectedMime.startsWith("image/jpeg") ||
    detectedMime.startsWith("image/gif") ||
    detectedMime.startsWith("image/png") ||
    detectedMime.startsWith("image/webp");
  if (!isMedia) return false;

  const startOffset = Math.max(0, buffer.length - LIMITS.POLYGLOT_TAIL_SCAN_BYTES);
  const tail = buffer.subarray(startOffset);
  const pkIdx = tail.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (pkIdx <= 0) return false;
  const textTail = tail.subarray(pkIdx).toString("latin1").toLowerCase();
  return textTail.includes("androidmanifest.xml") || textTail.includes("classes.dex") || textTail.includes("pk\x01\x02");
}

export async function inspectFile(
  media: IncomingMedia | null,
  maxFileBytes: number
): Promise<FileInspectionResult | null> {
  if (!media) return null;

  const flags: TechnicalFlag[] = [];
  const fnameInfo = normalizeFilename(media.filename);
  const normalizedName = fnameInfo.normalized ?? "";

  if (fnameInfo.bidiRlo) {
    flags.push(buildFlag("FILE_BIDI_FILENAME_SPOOF", "Karakter U+202E terdeteksi pada nama file."));
  }

  const exts = normalizedName ? getExtensions(normalizedName) : [];
  const finalExt = exts.length > 0 ? exts[exts.length - 1] ?? null : null;

  if (exts.length >= 2) {
    const prevExt = exts[exts.length - 2] ?? "";
    if (finalExt && ((DANGEROUS_EXTENSIONS.has(finalExt) && DECEPTIVE_DOC_EXTENSIONS.has(prevExt)) || (DANGEROUS_EXTENSIONS.has(prevExt) && DECEPTIVE_DOC_EXTENSIONS.has(finalExt)))) {
      flags.push(buildFlag("FILE_DOUBLE_EXTENSION", `Ekstensi ganda terdeteksi: .${prevExt}.${finalExt}`));
    }
  }
  if (finalExt && DANGEROUS_EXTENSIONS.has(finalExt)) {
    flags.push(buildFlag("FILE_DANGEROUS_EXTENSION", `Ekstensi berbahaya terdeteksi: .${finalExt}`));
  }

  const declaredSize = media.byteLength ?? media.bufferRef?.length ?? 0;
  if (declaredSize > maxFileBytes) {
    flags.push(buildFlag("FILE_OVERSIZED", `Ukuran ${declaredSize} bytes melebihi batas ${maxFileBytes} bytes.`));
    return {
      detectedMime: null,
      detectedExt: null,
      isArchive: false,
      isApkLike: false,
      isOoxmlOffice: false,
      hasMacros: false,
      isEncryptedArchive: false,
      entryCount: 0,
      totalUncompressedBytes: 0,
      flags
    };
  }

  const buffer = media.bufferRef;
  if (!buffer) {
    return {
      detectedMime: null,
      detectedExt: null,
      isArchive: false,
      isApkLike: false,
      isOoxmlOffice: false,
      hasMacros: false,
      isEncryptedArchive: false,
      entryCount: 0,
      totalUncompressedBytes: 0,
      flags
    };
  }

  if (buffer.length === 0 || buffer.length < 4) {
    flags.push(buildFlag("FILE_EMPTY_OR_CORRUPT", `Ukuran file tidak wajar (${buffer.length} bytes).`));
    return {
      detectedMime: null,
      detectedExt: null,
      isArchive: false,
      isApkLike: false,
      isOoxmlOffice: false,
      hasMacros: false,
      isEncryptedArchive: false,
      entryCount: 0,
      totalUncompressedBytes: 0,
      flags
    };
  }

  const sha256 = createHash("sha256").update(buffer).digest("hex");

  const customMagic = detectBinaryMagic(buffer);
  let detectedMime = customMagic?.mime ?? null;
  let detectedExt = customMagic?.ext ?? null;

  try {
    const ft = await fileTypeFromBuffer(buffer.subarray(0, Math.min(buffer.length, 4100)));
    if (ft && !customMagic?.isExec) {
      detectedMime = ft.mime;
      detectedExt = ft.ext;
    }
  } catch {
    flags.push(buildFlag("FILE_EMPTY_OR_CORRUPT", "Header file gagal dipindai."));
  }

  if (customMagic?.isExec) {
    flags.push(buildFlag("FILE_HIDDEN_EXECUTABLE", `Magic bytes menunjukkan format ${customMagic.ext.toUpperCase()}.`));
  }

  // Flag disguised MIME/extension mismatches cleanly (allow OOXML zip internals).
  const isZipMagic = buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  const isOoxmlDeclaredExt = finalExt === "docx" || finalExt === "xlsx" || finalExt === "pptx" || finalExt === "odt";

  if (detectedMime && media.mimeDeclared) {
    const declaredLower = media.mimeDeclared.toLowerCase();
    const isBenignZipAlias = isZipMagic && (isOoxmlDeclaredExt || declaredLower.includes("openxmlformats") || declaredLower.includes("zip"));
    const isSameGroup = declaredLower.startsWith(detectedMime.split("/")[0] ?? "");
    if (!isBenignZipAlias && !isSameGroup && !customMagic?.isExec) {
      flags.push(buildFlag("FILE_MIME_MISMATCH", `Deklarasi ${declaredLower} berbeda dari magic bytes ${detectedMime}.`));
    }
  }

  if (hasPolyglotTrailer(buffer, detectedMime)) {
    flags.push(buildFlag("FILE_POLYGLOT_SUSPECT", "Header media mengandung struktur arsip ZIP/APK tambahan di bagian akhir."));
  }

  if (!isZipMagic) {
    return {
      detectedMime,
      detectedExt,
      isArchive: false,
      isApkLike: false,
      isOoxmlOffice: false,
      hasMacros: false,
      isEncryptedArchive: false,
      entryCount: 0,
      totalUncompressedBytes: 0,
      sha256,
      flags
    };
  }

  const zipSummary = await inspectZipCentralDirectory(buffer);
  if (zipSummary.zipBombSuspect) {
    flags.push(
      buildFlag(
        "FILE_ZIP_BOMB_SUSPECT",
        `Entri=${zipSummary.entryCount}, totalUncompressed=${zipSummary.totalUncompressedBytes} bytes.`
      )
    );
  } else if (zipSummary.corrupt) {
    flags.push(buildFlag("FILE_CORRUPT_ARCHIVE", "Central directory ZIP tidak valid atau rusak."));
  }
  if (zipSummary.isApkLike) {
    flags.push(buildFlag("FILE_HIDDEN_APK", "Ditemukan marker AndroidManifest.xml/classes.dex di dalam arsip."));
  }
  if (zipSummary.isJarLike) {
    flags.push(buildFlag("FILE_EXECUTABLE_ARCHIVE", "Ditemukan struktur archive JAR executable."));
  }
  if (zipSummary.hasMacros) {
    flags.push(buildFlag("FILE_MACRO_DOCUMENT", "Dokumen Office memuat file macro vbaProject.bin."));
  }
  if (zipSummary.isEncryptedArchive) {
    flags.push(buildFlag("FILE_ENCRYPTED_ARCHIVE", "Arsip memakai enkripsi password sehingga isi internal tidak dapat diverifikasi."));
  }
  if (zipSummary.hasNestedExecutable && !zipSummary.isApkLike && !zipSummary.isJarLike) {
    flags.push(
      buildFlag("FILE_NESTED_EXECUTABLE", `Arsip memuat file eksekusi internal: ${zipSummary.nestedExecName ?? "executable"}.`)
    );
  }

  return {
    detectedMime: zipSummary.isApkLike ? "application/vnd.android.package-archive" : zipSummary.isOoxmlOffice ? "application/vnd.openxmlformats-officedocument" : detectedMime,
    detectedExt: zipSummary.isApkLike ? "apk" : zipSummary.isOoxmlOffice ? (finalExt ?? "docx") : detectedExt,
    isArchive: true,
    isApkLike: zipSummary.isApkLike,
    isOoxmlOffice: zipSummary.isOoxmlOffice,
    hasMacros: zipSummary.hasMacros,
    isEncryptedArchive: zipSummary.isEncryptedArchive,
    entryCount: zipSummary.entryCount,
    totalUncompressedBytes: zipSummary.totalUncompressedBytes,
    sha256,
    flags
  };
}
