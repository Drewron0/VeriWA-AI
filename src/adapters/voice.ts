import { spawn } from "node:child_process";
import type { IncomingMedia } from "../types/contracts.js";

// Only accept one complete logical Ogg stream with consecutive pages.
function durationSeconds(data: Buffer) {
  let offset = 0, page = 0;
  while (offset + 27 <= data.length) {
    if (data.toString("latin1", offset, offset + 4) !== "OggS" || data[offset + 4] !== 0 ||
        data.readUInt32LE(offset + 14) !== data.readUInt32LE(14) ||
        data.readUInt32LE(offset + 18) !== page++ || !!(data[offset + 5]! & 2) !== (offset === 0)) return 0;
    const count = data[offset + 26]!;
    const header = offset + 27;
    let next = header + count;
    if (next > data.length) return 0;
    for (let i = 0; i < count; i++) next += data[header + i]!;
    if (data[offset + 5]! & 4) return next === data.length ? Number(data.readBigUInt64LE(offset + 6)) / 48000 : 0;
    offset = next;
  }
  return 0;
}

let running = 0;

// Only speed up intact WhatsApp-style Opus voice notes. Never cut the ending
// or remove pauses. A failed conversion leaves the original buffer in place.
export async function prepareVoice(media: IncomingMedia | null, signal?: AbortSignal) {
  const source = media?.bufferRef;
  if (!source || signal?.aborted || media.mimeDeclared?.split(";")[0] !== "audio/ogg" ||
      source.length < 4096 || source.length > 2 * 1024 * 1024 ||
      source.toString("ascii", 0, 4) !== "OggS" || source.toString("ascii", 28, 36) !== "OpusHead" ||
      source[37] !== 1) return media;
  const seconds = durationSeconds(source);
  if (seconds < 6 || seconds > 120 || running >= 2) return media;
  running++;
  const encoded = await new Promise<Buffer | null>(resolve => {
    const child = spawn("ffmpeg", [
      "-nostdin", "-loglevel", "error", "-xerror", "-protocol_whitelist", "pipe",
      "-f", "ogg", "-c:a", "opus", "-i", "pipe:0", "-map_metadata", "-1", "-vn",
      "-af", "atempo=1.30", "-c:a", "libopus", "-b:a", "32k", "-f", "ogg", "pipe:1"
    ], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: 2000,
      ...(signal ? { signal } : {}), env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
    const chunks: Buffer[] = [];
    let size = 0;
    child.on("error", () => resolve(null));
    child.stdin.on("error", () => resolve(null));
    child.stdout.on("error", () => resolve(null));
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1024 * 1024) child.kill();
      else chunks.push(chunk);
    });
    child.on("close", code => resolve(code === 0 ? Buffer.concat(chunks) : null));
    child.stdin.end(source);
  }).catch(() => null).finally(() => { running--; });
  if (!encoded) return media;
  const duration = durationSeconds(encoded);
  if (Math.abs(duration - seconds / 1.30) > 0.12) return media;
  return { ...media, bufferRef: encoded, byteLength: encoded.length };
}
