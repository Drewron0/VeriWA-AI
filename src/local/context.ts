const refusal = /^(?:saya (?:sudah )?(?:menolak|tolak|batalkan|blokir|laporkan)(?: (?:permintaan|pesan|nomor) (?:itu|ini))?|jangan (?:pernah )?(?:ikuti|turuti|layani|balas|tanggapi)(?: (?:pesan|permintaan|instruksi)(?:nya| (?:itu|ini)))?|(?:itu|ini) penipuan|(?:sudah )?(?:diblokir|dilaporkan)|blokir saja)$/i;

// Match the whole reply. Extra requests, exceptions and questions fail closed.
export function rejectsOnly(text: string) {
  const clauses = text.trim().replace(/[.!]+$/, "").split(/[.!;,]+\s*/);
  return clauses.length <= 3 && clauses.every(c => refusal.test(c));
}

// Avoid treating a provider's security notice as a request. Limit the scope
// to a complete negative statement with an optional protective follow-up.
export function credentialAdvisory(text: string) {
  return /^(?:(?:petugas|staf|pegawai|pihak|admin|layanan|bank|kami|tim)(?: (?:bank|resmi|terminal|sekolah|kami|layanan|pelanggan|keamanan|kantor|cabang|pusat|kurir|aplikasi|kampus|toko|perusahaan)){0,2}) tidak (?:akan |pernah |akan pernah )?meminta (?:kode (?:otp|verifikasi)|otp|pin|kata sandi|password|cvv)(?: (?:anda|kamu))?(?: (?:melalui|lewat|via) (?:pesan|telepon|chat|whatsapp))?[.!]?(?:\s+jangan (?:pernah )?(?:bagikan|berikan|membagikan|memberikan|sebutkan)(?:nya| (?:otp|pin|kata sandi|password))?(?: (?:kepada siapa pun|ke siapa pun|meskipun didesak))?[.!]?)?$/iu.test(text.trim());
}
