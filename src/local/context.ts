const refusal = /^(?:saya (?:sudah )?(?:menolak|tolak|batalkan|blokir|laporkan)(?: (?:permintaan|pesan|nomor) (?:itu|ini))?|jangan (?:pernah )?(?:ikuti|turuti|layani|balas|tanggapi)(?: (?:pesan|permintaan|instruksi)(?:nya| (?:itu|ini)))?|(?:itu|ini) penipuan|(?:sudah )?(?:diblokir|dilaporkan)|blokir saja)$/i;

// Impersonating a relative with a changed number and demanding airtime plus proof.
export function familyAirtimeRequest(text: string) {
  return /^(?:ini )?(?:ayah|ibu|mama|papa|bapak) ganti nomor[,.!]?\s+(?:tolong )?belikan (?:pulsa|voucher)(?: sekarang)? dan kirim(?:kan)? bukti(?:nya)?(?: ke sini)?[.!]?$/iu.test(text.trim());
}

// Match the whole reply. Extra requests, exceptions and questions fail closed.
export function rejectsOnly(text: string) {
  const clauses = text.trim().replace(/[.!]+$/, "").split(/[.!;,]+\s*/);
  const reported = /^(?:sudah saya (?:laporkan|blokir) (?:nomor|akun|pesan)(?: palsu)? (?:ini|itu)|jangan (?:dituruti|diikuti)|(?:itu|ini) penipu)$/i;
  const confirmed = /^saya (?:sudah )?konfirmasi lewat telepon (?:keluarga|bank)$/i;
  return clauses.length <= 3 && clauses.some(c => refusal.test(c) || reported.test(c)) &&
    clauses.every(c => refusal.test(c) || reported.test(c) || confirmed.test(c));
}

// Avoid treating a provider's security notice as a request. Limit the scope
// to a complete negative statement with an optional protective follow-up.
export function credentialAdvisory(text: string) {
  // Conditional warnings describe the caller's request and direct the reader
  // to end the call. Match the entire response, including its destination.
  if (/^(?:bila|jika|kalau) (?:penelepon|seseorang) (?:minta|meminta) (?:pin(?: kartu)?|otp|kode verifikasi),?\s+(?:tutup|akhiri) telepon(?: lalu hubungi bank (?:melalui|lewat) aplikasi resmi)?[.!]?$/iu.test(text.trim())) return true;
  return /^(?:(?:petugas|staf|pegawai|pihak|admin|layanan|bank|kami|tim)(?: (?:bank|resmi|terminal|sekolah|kami|layanan|pelanggan|keamanan|kantor|cabang|pusat|kurir|aplikasi|kampus|toko|perusahaan)){0,2}) tidak (?:akan |pernah |akan pernah )?meminta (?:kode (?:otp|verifikasi)|otp|pin|kata sandi|password|cvv)(?: (?:anda|kamu))?(?: (?:melalui|lewat|via) (?:pesan|telepon|chat|whatsapp))?[.!]?(?:\s+jangan (?:pernah )?(?:bagikan|berikan|membagikan|memberikan|sebutkan)(?:nya| (?:otp|pin|kata sandi|password))?(?: (?:kepada siapa pun|ke siapa pun|meskipun didesak))?[.!]?)?$/iu.test(text.trim());
}
