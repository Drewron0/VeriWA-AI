import { LIMITS } from "../config/thresholds.js";
import type { FinalVerdict } from "../types/contracts.js";

function truncateByLines(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const lines = text.split("\n");
  const out: string[] = [];
  let len = 0;
  for (const line of lines) {
    const addition = (out.length === 0 ? 0 : 1) + line.length;
    if (len + addition > maxChars - 30) {
      break;
    }
    out.push(line);
    len += addition;
  }
  out.push("_Sebagian rincian dipersingkat._");
  return out.join("\n");
}

export function formatRateLimitedReply(retryAfterMs = 60_000): string {
  const seconds = Math.max(5, Math.ceil(retryAfterMs / 1000));
  return [
    "*VeriWA - Batas Permintaan*",
    `Terlalu banyak pesan dalam waktu singkat. Mohon tunggu sekitar ${seconds} detik lalu kirim kembali pesan yang ingin diperiksa.`
  ].join("\n\n");
}

export function formatNeedContextReply(): string {
  return [
    "*VeriWA - Perlu Konteks Tambahan*",
    "Mohon teruskan teks pesan lengkap, link, gambar/screenshot, file, atau voice note yang ingin diperiksa (atau balas/quote pesan tersebut)."
  ].join("\n\n");
}

// WhatsApp-native formatting only: single *bold*, _italic_, zero HTML, zero **double asterisks**.
export function formatWhatsAppReply(verdict: FinalVerdict): string {
  if (verdict.routeTaken === "need_context") {
    return formatNeedContextReply();
  }

  const lines: string[] = [];
  lines.push(`*Status VeriWA: ${verdict.status}*`);
  lines.push(`Skor risiko: ${verdict.finalScore}/100`);

  lines.push("");
  lines.push("*Alasan utama:*");
  for (const reason of verdict.reasons.slice(0, LIMITS.MAX_REASONS)) {
    lines.push(`- ${reason}`);
  }

  if (verdict.verifiedLinks.length > 0) {
    lines.push("");
    lines.push("*Sumber terverifikasi:*");
    for (const link of verdict.verifiedLinks.slice(0, LIMITS.MAX_VERIFIED_LINKS)) {
      const targetUri = link.resolvedUri ?? link.originalUri;
      lines.push(`- ${link.title}: ${targetUri}`);
    }
  }

  lines.push("");
  lines.push(`*Saran:* ${verdict.actionAdvice}`);

  if (verdict.degradedNotice) {
    lines.push("");
    lines.push(`_${verdict.degradedNotice}_`);
  }

  if (verdict.status === "Tidak ditemukan indikasi") {
    lines.push("");
    lines.push("_Pemeriksaan otomatis tidak menjamin keamanan mutlak; tetap verifikasi lewat sumber resmi._");
  }

  if (verdict.mockMode) {
    lines.push("_Mode simulasi offline (data fixture lokal)._");
  }

  return truncateByLines(lines.join("\n"), LIMITS.MAX_WHATSAPP_CHARS);
}
