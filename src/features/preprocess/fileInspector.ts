import crypto from "node:crypto";
import path from "node:path";
import { fileTypeFromBuffer } from "file-type";
import yauzl from "yauzl";
import type { StreamedAttachment, TechnicalFlag } from "./preprocess.types.js";

const DEFAULT_MAX_FILE_BYTES = 15 * 1024 * 1024;
const HEADER_CAPTURE_BYTES = 8_192;
const MAX_ZIP_BUFFER_BYTES = 10 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 500;
const MALWAREBAZAAR_URL = "https://mb-api.abuse.ch/api/v1/";
const MALWAREBAZAAR_TIMEOUT_MS = 3_000;

const FORMAT_CHAR_REGEX = /\p{Cf}/gu;

const EXECUTABLE_EXTS = new Set([
  "apk",
  "exe",
  "dll",
  "msi",
  "bat",
  "cmd",
  "scr",
  "com",
  "pif",
  "ps1",
  "vbs",
  "vbe",
  "js",
  "jse",
  "hta",
  "jar",
  "elf",
  "lnk",
  "dex",
  "sh"
]);

const PLAIN_TEXT_EXTS = new Set(["txt", "csv", "json", "md", "xml", "log", "tsv", "ini", "cfg"]);
const IMAGE_EXTS = new Set(["jpg", "jpeg", "jfif", "png", "webp", "gif", "bmp", "heic", "heif"]);
const AUDIO_VIDEO_EXTS = new Set(["ogg", "opus", "mp3", "m4a", "wav", "aac", "mp4", "mov", "webm", "3gp", "mkv"]);
const OFFICE_ZIP_EXTS = new Set(["docx", "xlsx", "pptx", "odt", "ods", "odp"]);
const ARCHIVE_ZIP_EXTS = new Set(["zip", "apk", "jar", ...OFFICE_ZIP_EXTS]);

export interface FileInspectionResult {
  readonly flags: TechnicalFlag[];
  readonly evidence: string[];
  readonly detectedExt?: string | undefined;
  readonly sha256?: string | undefined;
}

export async function hashAndInspectStream(
  stream: ReadableStream<Uint8Array>,
  meta?: {
    filename?: string | undefined;
    mimeDeclared?: string | undefined;
    maxBytes?: number | undefined;
  }
): Promise<StreamedAttachment> {
  const maxBytes = meta?.maxBytes ?? DEFAULT_MAX_FILE_BYTES;
  const declaredMimeLower = (meta?.mimeDeclared ?? "").trim().toLowerCase();
  const shouldBufferMedia =
    declaredMimeLower.startsWith("image/") || declaredMimeLower.startsWith("audio/");
  const hash = crypto.createHash("sha256");
  const headerChunks: Buffer[] = [];
  const mediaChunks: Buffer[] | null = shouldBufferMedia ? [] : null;
  let headerLength = 0;
  let zipChunks: Buffer[] | null = null;
  let checkedZipMagic = false;
  let totalBytes = 0;

  for await (const rawChunk of stream) {
    const chunk = Buffer.from(rawChunk);
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      throw new Error("ATTACHMENT_TOO_LARGE");
    }

    hash.update(chunk);

    if (mediaChunks !== null) {
      mediaChunks.push(chunk);
    }

    if (headerLength < HEADER_CAPTURE_BYTES) {
      const slice = chunk.subarray(0, HEADER_CAPTURE_BYTES - headerLength);
      headerChunks.push(slice);
      headerLength += slice.length;
    }

    if (!checkedZipMagic && headerLength >= 4) {
      checkedZipMagic = true;
      const probe = Buffer.concat(headerChunks);
      if (probe[0] === 0x50 && probe[1] === 0x4b && probe[2] === 0x03 && probe[3] === 0x04) {
        zipChunks = [...headerChunks];
      }
    } else if (zipChunks !== null) {
      if (totalBytes <= MAX_ZIP_BUFFER_BYTES) {
        zipChunks.push(chunk);
      } else {
        // Drop buffered ZIP copy past 10 MB so SHA-256 streaming stays memory-bounded.
        zipChunks = null;
      }
    }
  }

  const headerBytes = Buffer.concat(headerChunks);
  const zipBuffer =
    zipChunks !== null && totalBytes <= MAX_ZIP_BUFFER_BYTES
      ? Buffer.concat(zipChunks)
      : undefined;
  const mediaBuffer = mediaChunks !== null ? Buffer.concat(mediaChunks) : undefined;

  return {
    filename: meta?.filename,
    mimeDeclared: meta?.mimeDeclared,
    byteLength: totalBytes,
    sha256: hash.digest("hex"),
    headerBytes,
    zipBuffer,
    mediaBuffer
  };
}

function inspectZipContainerKind(zipBuffer: Buffer): Promise<string | undefined> {
  return new Promise((resolve) => {
    yauzl.fromBuffer(zipBuffer, { lazyEntries: true }, (err, zipFile) => {
      if (err || !zipFile) {
        resolve(undefined);
        return;
      }

      let resolved = false;
      let entriesRead = 0;
      let sawManifestMf = false;
      let sawClassFile = false;
      let detected: string | undefined;

      const finish = (result: string | undefined): void => {
        if (resolved) return;
        resolved = true;
        try {
          zipFile.close();
        } catch {
          // Ignore close errors on malformed archives.
        }
        resolve(result);
      };

      zipFile.on("error", () => finish(undefined));
      zipFile.on("end", () => {
        if (detected) {
          finish(detected);
        } else if (sawManifestMf && sawClassFile) {
          finish("jar");
        } else {
          finish("zip");
        }
      });

      zipFile.on("entry", (entry: yauzl.Entry) => {
        entriesRead += 1;
        const name = entry.fileName.replace(/\\/g, "/");
        if (name === "AndroidManifest.xml" || name === "classes.dex") {
          finish("apk");
          return;
        }
        if (name === "META-INF/MANIFEST.MF") sawManifestMf = true;
        if (name.endsWith(".class")) sawClassFile = true;
        if (name.startsWith("word/")) detected = "docx";
        else if (name.startsWith("xl/")) detected = "xlsx";
        else if (name.startsWith("ppt/")) detected = "pptx";

        if (entriesRead >= MAX_ZIP_ENTRIES) {
          finish(detected ?? (sawManifestMf && sawClassFile ? "jar" : "zip"));
          return;
        }
        zipFile.readEntry();
      });

      zipFile.readEntry();
    });
  });
}

export async function inspectAttachment(
  attachment: StreamedAttachment | undefined,
  fallbackFilename: string | undefined
): Promise<FileInspectionResult> {
  const flags: TechnicalFlag[] = [];
  const evidence: string[] = [];

  const rawFilename = attachment?.filename ?? fallbackFilename ?? "";
  const cleanName = rawFilename.replace(FORMAT_CHAR_REGEX, "").trim();
  const baseName = cleanName.length > 0 ? path.basename(cleanName).toLowerCase() : "";
  const parts = baseName.split(".").filter((p) => p.length > 0);
  const declaredExt = parts.length >= 2 ? (parts[parts.length - 1] ?? "") : "";
  const prevExt = parts.length >= 3 ? (parts[parts.length - 2] ?? "") : "";

  const isDoubleExec =
    EXECUTABLE_EXTS.has(declaredExt) &&
    prevExt.length > 0 &&
    !EXECUTABLE_EXTS.has(prevExt) &&
    prevExt.length <= 5;
  if (isDoubleExec) {
    flags.push("double_extension_exec");
    evidence.push(`Disguised double extension detected (.${prevExt}.${declaredExt})`);
  }

  if (!attachment) {
    if (EXECUTABLE_EXTS.has(declaredExt) && !isDoubleExec) {
      flags.push("plain_executable");
      evidence.push(`Executable filename declared (.${declaredExt})`);
    }
    return { flags, evidence };
  }

  const header = attachment.headerBytes;
  const ft = await fileTypeFromBuffer(header);
  let detectedExt = ft?.ext?.toLowerCase();

  // Custom magic byte fallback for executable formats not always covered by file-type.
  if (!detectedExt) {
    if (header.length >= 2 && header[0] === 0x4d && header[1] === 0x5a) {
      detectedExt = "exe";
    } else if (
      header.length >= 4 &&
      header[0] === 0x7f &&
      header[1] === 0x45 &&
      header[2] === 0x4c &&
      header[3] === 0x46
    ) {
      detectedExt = "elf";
    } else if (
      header.length >= 8 &&
      header[0] === 0x4c &&
      header[1] === 0x00 &&
      header[2] === 0x00 &&
      header[3] === 0x00 &&
      header[4] === 0x01 &&
      header[5] === 0x14 &&
      header[6] === 0x02 &&
      header[7] === 0x00
    ) {
      detectedExt = "lnk";
    } else if (header.length >= 4 && header.subarray(0, 4).toString("ascii") === "dex\n") {
      detectedExt = "dex";
    }
  }

  // detect specific extension of the file (zip, apk, jar, docs, xlsx, pptx has same magic byte)
  if (detectedExt === "zip" && attachment.zipBuffer) {
    const refined = await inspectZipContainerKind(attachment.zipBuffer);
    if (refined) {
      detectedExt = refined;
    }
  }

  // Flag disguised executable / format mismatch (skip plain-text and benign image/media swaps).
  let hasMismatch = false;
  if (declaredExt.length > 0 && detectedExt) {
    const sameImageFamily = IMAGE_EXTS.has(declaredExt) && IMAGE_EXTS.has(detectedExt);
    const sameMediaFamily =
      AUDIO_VIDEO_EXTS.has(declaredExt) && AUDIO_VIDEO_EXTS.has(detectedExt);
    const sameExt =
      declaredExt === detectedExt ||
      (declaredExt === "jpeg" && detectedExt === "jpg") ||
      (declaredExt === "jpg" && detectedExt === "jpeg") ||
      (declaredExt === "tif" && detectedExt === "tiff");
    const benignZipOffice =
      OFFICE_ZIP_EXTS.has(declaredExt) &&
      (detectedExt === "zip" || OFFICE_ZIP_EXTS.has(detectedExt));
    const zipAlias = ARCHIVE_ZIP_EXTS.has(declaredExt) && declaredExt === detectedExt;

    if (!sameExt && !sameImageFamily && !sameMediaFamily && !benignZipOffice && !zipAlias) {
      if (EXECUTABLE_EXTS.has(detectedExt) || !PLAIN_TEXT_EXTS.has(declaredExt)) {
        hasMismatch = true;
        flags.push("magic_bytes_mismatch");
        evidence.push(`File extension .${declaredExt} does not match binary magic (${detectedExt})`);
      }
    }
  } else if (declaredExt.length > 0 && !detectedExt && PLAIN_TEXT_EXTS.has(declaredExt)) {
    // Plain-text formats (.txt, .csv, etc.) intentionally lack binary magic bytes.
    detectedExt = undefined;
  }

  const effectiveExecExt =
    (detectedExt && EXECUTABLE_EXTS.has(detectedExt) ? detectedExt : undefined) ??
    (EXECUTABLE_EXTS.has(declaredExt) ? declaredExt : undefined);
  if (effectiveExecExt && !isDoubleExec && !hasMismatch) {
    flags.push("plain_executable");
    evidence.push(`Executable file detected (.${effectiveExecExt})`);
  }

  // Query MalwareBazaar using SHA-256 only (never uploads file contents).
  const authKey = (process.env.MALWAREBAZAAR_AUTH_KEY ?? "").trim();
  if (authKey.length > 0) {
    try {
      const body = new URLSearchParams({
        query: "get_info",
        hash: attachment.sha256
      });
      const res = await fetch(MALWAREBAZAAR_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Auth-Key": authKey
        },
        body: body.toString(),
        signal: AbortSignal.timeout(MALWAREBAZAAR_TIMEOUT_MS)
      });
      if (res.ok) {
        const json = (await res.json()) as {
          query_status?: string;
          data?: Array<{ signature?: string | null }>;
        };
        if (json.query_status === "ok") {
          const sig = json.data?.[0]?.signature;
          flags.push("malwarebazaar_match");
          evidence.push(
            sig ? `MalwareBazaar confirmed match (${sig})` : "MalwareBazaar confirmed malware hash match"
          );
        }
      }
    } catch (err) {
      console.warn(
        JSON.stringify({
          event: "malwarebazaar_lookup_degraded",
          error: err instanceof Error ? err.message : "unknown_error"
        })
      );
    }
  }

  return { flags, evidence, detectedExt, sha256: attachment.sha256 };
}
