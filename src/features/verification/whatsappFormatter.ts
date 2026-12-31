import type { FinalVerdict } from "./verification.types.js";

export const MAX_WHATSAPP_REPLY_LENGTH = 3_500;

export function formatVerdictForWhatsApp(verdict: FinalVerdict): string {
  const lines = [
    `*Status:* ${verdict.status}`,
    `*Kategori:* ${verdict.kategori}`,
    `*Skor Risiko:* ${verdict.finalScore}/100`,
    `*Confidence:* ${verdict.confidence}`,
    "",
    `*Alasan:* ${verdict.alasan}`,
    "",
    `*Saran Tindakan:* ${verdict.saranTindakan}`
  ];

  if (verdict.verifiedSources.length > 0) {
    lines.push("", "*Sumber Terverifikasi:*");
    for (const src of verdict.verifiedSources) {
      lines.push(`- ${src.title}: ${src.url}`);
    }
  }

  const fullText = lines.join("\n");
  if (fullText.length <= MAX_WHATSAPP_REPLY_LENGTH) {
    return fullText;
  }
  return `${fullText.slice(0, MAX_WHATSAPP_REPLY_LENGTH - 3).trimEnd()}...`;
}
