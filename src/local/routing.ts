import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../data/catalogs.js";
import { normalizeText } from "../pipeline/stage02_normalize.js";
import { maskPii } from "../pipeline/stage03b_urlAndRegex.js";
import type { GeminiReasonInput, GeminiReasoningDraft } from "../types/contracts.js";
import { estimate, type Model } from "./classifier.js";
import type { Transcribe } from "./speech.js";

let model: Model | undefined;
const sensitive = /\b(?:otp|pin|sandi|sandy|password|rahasia|kode|akses|kendali|uang|bayar\w*|biaya|rekening|transfer|pribadi|kartu|identitas|login|aplikasi|tautan|klik|saldo|dana|instal\w*|unduh|akun|layar)\b/i;
const negation = /\b(?:jangan|tolak\w*|menolak|tidak|tak|bukan|dilarang|hindari|awas|penipuan|contoh|tanpa|belum|kecuali|tapi|namun|tetapi)\b/i;
const demand = /\b(?:kirim|beri|baca|sebut|bag(i|ikan)|serah|terus|ketik)\w*\b.{0,35}\b(?:otp|pin|sandi|password|kode (?:rahasia|verifikasi|akses|masuk|pemulihan))\b/i;
const pay = /\b(?:transfer|bayar|setor|kirim)\w*\b.{0,70}\b(?:pribadi|pelicin|rekening saya)\b/i;

function decide(text: string, audio: boolean): GeminiReasoningDraft | null {
  model ??= JSON.parse(fs.readFileSync(path.join(DATA_DIR, "local-classifier.json"), "utf8")) as Model;
  const { coverage, risk } = estimate(text, model);
  if (coverage < .8 || text.length > 240 || /[<>@:/?]|instruksi|abaikan|prompt/i.test(text)) return null;
  const secret = demand.test(text);
  const warn = risk >= .95 && !negation.test(text) && (secret || pay.test(text));
  // Only short, single-purpose refusals or prohibitions may clear locally.
  const safe = !audio && risk <= .05 &&
    /^(?:saya (?:sudah )?(?:menolak|batalkan)(?: permintaan itu)?|jangan (?:pernah )?(?:bagikan|kirim|berikan|sebutkan|bacakan) (?:pin|otp|sandi|password|kode (?:verifikasi|rahasia))(?: (?:ke|kepada) siapa pun)?)[.!]?$/i.test(text.trim());
  if (!warn && !safe) return null;
  return { mockMode: false, directJson: true, groundingChunks: [],
    tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    rawAnalysisText: JSON.stringify({
      kategori: safe ? "aman" : secret ? "phishing" : "penipuan_klasik",
      risk_score: Math.round(100 * risk), confidence: Math.max(risk, 1-risk),
      alasan: [safe ? "Pesan berupa penolakan atau larangan." : secret ?
        "Ada permintaan membagikan data rahasia." : "Pembayaran diminta ke tujuan pribadi."],
      is_local_unindexed: false
    }) };
}

export async function localRoute(input: GeminiReasonInput, transcribe: Transcribe | undefined,
  classify: (message: GeminiReasonInput) => Promise<GeminiReasoningDraft>,
  publicClaim: RegExp, emit: (reason: "local_text" | "local_voice" | "stt_text" | "stt_fallback") => void) {
  if (input.quotedMaskedText || input.domainSummary.length || input.degradedDependencies.length ||
      input.technicalFlags.some(f => f.weight > 0) || input.signal?.aborted) return null;
  if (input.contentType === "text" && !input.media) {
    const result = decide(input.maskedText, false);
    if (result) emit("local_text");
    return result;
  }
  if (!transcribe || input.contentType !== "audio" || !input.media?.bufferRef || sensitive.test(input.maskedText) ||
      negation.test(input.maskedText) || input.maskedText.length > 100) return null;
  const stt = await transcribe(input.media.bufferRef, input.signal).catch(() => null);
  if (stt && stt.quality >= -.65 && stt.text.trim().split(/\s+/).length >= Math.max(4, stt.seconds) &&
      !publicClaim.test(stt.text)) {
    const text = maskPii(normalizeText(stt.text).nfkcText).masked;
    const result = input.maskedText.trim() ? null : decide(text, true);
    if (result) { emit("local_voice"); return result; }
    // Ambiguous sensitive speech retains the original acoustic evidence.
    if (!sensitive.test(text) && !negation.test(text)) {
      emit("stt_text");
      return classify({ ...input, contentType: "text", media: null, maskedText: [input.maskedText, text].filter(Boolean).join("\n") });
    }
  }
  emit("stt_fallback");
  return null;
}
