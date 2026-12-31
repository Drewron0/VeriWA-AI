import type { PreProcessOutput } from "../preprocess/preprocess.types.js";
import { ReplyMessage } from "./verification.types.js";

export const TOO_BRIEF_MESSAGE: ReplyMessage = [
  "Pesan yang Anda kirim masih terlalu singkat untuk diperiksa.",
  "",
  "Silakan teruskan (forward) pesan lengkap, tautan, gambar, atau file yang ingin Anda cek agar kami dapat membantu memeriksanya."
].join("\n");

export const HARD_BLOCK_MESSAGE: ReplyMessage = [
  "Peringatan: Pesan atau file ini terdeteksi berbahaya dan sangat berisiko (indikasi penipuan, tautan berbahaya, atau file/aplikasi berbahaya).",
  "",
  "Jangan membuka tautan, jangan mengunduh atau memasang file tersebut, dan jangan membagikan data pribadi maupun kode OTP/PIN kepada siapa pun."
].join("\n");

export const HIGH_DEMAND_FALLBACK_MESSAGE: ReplyMessage = [
  "Maaf, layanan pemeriksaan sedang ramai saat ini sehingga pesan Anda belum dapat diperiksa.",
  "",
  "Silakan kirim ulang beberapa saat lagi. Sambil menunggu, tetap berhati-hati dan jangan klik tautan mencurigakan atau membagikan kode OTP/PIN kepada siapa pun."
].join("\n");

export const GENERAL_FALLBACK_MESSAGE: ReplyMessage = [
  "Maaf, kami belum dapat menyelesaikan pemeriksaan pesan ini saat ini.",
  "",
  "Mohon tetap berhati-hati: jangan mengklik tautan yang tidak jelas, mengunduh file asing, atau membagikan kode OTP/PIN. Silakan coba kirim ulang beberapa saat lagi."
].join("\n");

export const SUSPICIOUS_SIGNAL_WARNING: ReplyMessage =
  "Catatan: Pemeriksaan awal sudah menemukan tanda mencurigakan pada tautan atau file di pesan ini. Sebaiknya hindari membukanya dulu.";

const HIGH_DEMAND_ERROR_PATTERN =
  /(?:503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|try again later)/i;

export function formatDegradedFallback(error: unknown, preProcess: PreProcessOutput): string {
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const base = HIGH_DEMAND_ERROR_PATTERN.test(message)
    ? HIGH_DEMAND_FALLBACK_MESSAGE
    : GENERAL_FALLBACK_MESSAGE;

  return preProcess.ruleFloor >= 50 ? `${base}\n\n${SUSPICIOUS_SIGNAL_WARNING}` : base;
}
