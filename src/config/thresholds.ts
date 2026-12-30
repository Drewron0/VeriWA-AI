export interface FlagRuleConfig {
  readonly code: string;
  readonly severity: "info" | "low" | "medium" | "high" | "critical";
  readonly weight: number;
  readonly hardBlock: boolean;
  readonly maxOccurrences: number;
  readonly summary: string;
}

export interface ClassificationThresholds {
  readonly suspiciousThreshold: number;
  readonly dangerousThreshold: number;
  readonly status: "DEFAULT_PENDING_VAL_LOCK" | "LOCKED_FROM_VALIDATION";
  readonly version: string;
}

// Initial defaults prior to locking from the 30% validation split in runEval.ts.
export const DEFAULT_THRESHOLDS: ClassificationThresholds = Object.freeze({
  suspiciousThreshold: 40,
  dangerousThreshold: 75,
  status: "DEFAULT_PENDING_VAL_LOCK",
  version: "veriwa-thresholds-v1.0.0"
});

export const LIMITS = Object.freeze({
  HARD_BLOCK_FLOOR: 95,
  MIN_MEANINGFUL_TEXT_CHARS: 8,
  SHORTLINK_MAX_HOPS: 5,
  SHORTLINK_TOTAL_BUDGET_MS: 3000,
  MAX_URLS_PER_MESSAGE: 10,
  MAX_VERIFIED_LINKS: 3,
  MAX_REASONS: 4,
  MAX_WHATSAPP_CHARS: 3500,
  MAX_RAW_TEXT_CHARS: 12000,
  MAX_NORMALIZE_SCAN_CHARS: 48000,
  POLYGLOT_TAIL_SCAN_BYTES: 65536,
  ZIP_MAX_ENTRIES: 2000,
  ZIP_MAX_UNCOMPRESSED_BYTES: 100 * 1024 * 1024,
  ZIP_MAX_COMPRESSION_RATIO: 100,
  ZIP_MIN_RATIO_BYTES: 1024 * 1024,
  MAX_INLINE_MEDIA_BYTES: 15 * 1024 * 1024,
  MAX_GEMINI_AUDIO_BYTES: 12 * 1024 * 1024,
  CIRCUIT_BREAKER_THRESHOLD: 3,
  CIRCUIT_BREAKER_COOLDOWN_MS: 30000
});

export const RISK_TLDS: ReadonlySet<string> = new Set([
  "xyz",
  "top",
  "click",
  "tk",
  "ml",
  "ga",
  "cf",
  "gq",
  "zip",
  "mov",
  "icu",
  "vip",
  "shop",
  "buzz",
  "loan",
  "rest",
  "monster",
  "sbs",
  "cfd",
  "work",
  "cyou",
  "live",
  "support"
]);

export const DANGEROUS_EXTENSIONS: ReadonlySet<string> = new Set([
  "apk",
  "xapk",
  "apks",
  "aab",
  "exe",
  "msi",
  "bat",
  "cmd",
  "scr",
  "ps1",
  "vbs",
  "vbe",
  "js",
  "jse",
  "wsf",
  "wsh",
  "jar",
  "dex",
  "so",
  "elf",
  "lnk",
  "hta",
  "iso",
  "img",
  "dmg",
  "pkg",
  "pif",
  "com",
  "cpl"
]);

export const DECEPTIVE_DOC_EXTENSIONS: ReadonlySet<string> = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "txt",
  "zip",
  "rar",
  "mp4",
  "mp3"
]);

export const FLAG_RULES: Readonly<Record<string, FlagRuleConfig>> = Object.freeze({
  FILE_BIDI_FILENAME_SPOOF: {
    code: "FILE_BIDI_FILENAME_SPOOF",
    severity: "critical",
    weight: 95,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "Nama file memakai karakter BiDi override (RLO) untuk menyamarkan ekstensi."
  },
  FILE_HIDDEN_APK: {
    code: "FILE_HIDDEN_APK",
    severity: "critical",
    weight: 95,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "Isi file terdeteksi sebagai paket aplikasi Android (APK/bundle) yang disamarkan."
  },
  FILE_EXECUTABLE_ARCHIVE: {
    code: "FILE_EXECUTABLE_ARCHIVE",
    severity: "critical",
    weight: 95,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "Arsip terdeteksi memuat bytecode eksekusi (JAR/DEX)."
  },
  FILE_HIDDEN_EXECUTABLE: {
    code: "FILE_HIDDEN_EXECUTABLE",
    severity: "critical",
    weight: 95,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "Magic bytes file menunjukkan program eksekusi (PE/ELF/Mach-O/LNK/DEX)."
  },
  FILE_NESTED_EXECUTABLE: {
    code: "FILE_NESTED_EXECUTABLE",
    severity: "critical",
    weight: 95,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "Arsip ZIP memuat file eksekusi berbahaya di dalamnya."
  },
  FILE_DOUBLE_EXTENSION: {
    code: "FILE_DOUBLE_EXTENSION",
    severity: "critical",
    weight: 90,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "Nama file memakai ekstensi ganda yang menipu (mis. .pdf.apk atau .jpg.exe)."
  },
  FILE_DANGEROUS_EXTENSION: {
    code: "FILE_DANGEROUS_EXTENSION",
    severity: "high",
    weight: 85,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "File memiliki ekstensi program/installer berbahaya."
  },
  FILE_MACRO_DOCUMENT: {
    code: "FILE_MACRO_DOCUMENT",
    severity: "high",
    weight: 70,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Dokumen Office memuat macro (vbaProject.bin) yang berisiko menjalankan kode."
  },
  FILE_POLYGLOT_SUSPECT: {
    code: "FILE_POLYGLOT_SUSPECT",
    severity: "high",
    weight: 78,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Header media diikuti struktur arsip/eksekusi mencurigakan (indikasi polyglot)."
  },
  FILE_ZIP_BOMB_SUSPECT: {
    code: "FILE_ZIP_BOMB_SUSPECT",
    severity: "high",
    weight: 82,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "Struktur arsip melebihi batas rasio kompresi atau jumlah entri (indikasi zip bomb)."
  },
  FILE_ENCRYPTED_ARCHIVE: {
    code: "FILE_ENCRYPTED_ARCHIVE",
    severity: "medium",
    weight: 45,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Arsip terenkripsi/berkata sandi sehingga isinya tidak dapat diperiksa otomatis."
  },
  FILE_MIME_MISMATCH: {
    code: "FILE_MIME_MISMATCH",
    severity: "medium",
    weight: 30,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Format asli file berbeda dari ekstensi atau tipe MIME yang dinyatakan."
  },
  FILE_OVERSIZED: {
    code: "FILE_OVERSIZED",
    severity: "medium",
    weight: 30,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Ukuran file melebihi batas pemindaian aman."
  },
  FILE_EMPTY_OR_CORRUPT: {
    code: "FILE_EMPTY_OR_CORRUPT",
    severity: "low",
    weight: 15,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "File kosong, terpotong, atau tidak dapat dibaca dengan normal."
  },
  FILE_CORRUPT_ARCHIVE: {
    code: "FILE_CORRUPT_ARCHIVE",
    severity: "medium",
    weight: 35,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Struktur arsip rusak sehingga isi di dalamnya tidak dapat diverifikasi."
  },
  URL_SAFE_BROWSING_MALWARE: {
    code: "URL_SAFE_BROWSING_MALWARE",
    severity: "critical",
    weight: 98,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "Link terdaftar sebagai malware/software berbahaya di Google Safe Browsing."
  },
  URL_SAFE_BROWSING_PHISHING: {
    code: "URL_SAFE_BROWSING_PHISHING",
    severity: "critical",
    weight: 95,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "Link terdaftar sebagai phishing/social engineering di Google Safe Browsing."
  },
  URL_EXECUTABLE_DOWNLOAD: {
    code: "URL_EXECUTABLE_DOWNLOAD",
    severity: "critical",
    weight: 88,
    hardBlock: true,
    maxOccurrences: 1,
    summary: "Link mengarah langsung ke unduhan file eksekusi (.apk/.exe)."
  },
  URL_DANGEROUS_SCHEME: {
    code: "URL_DANGEROUS_SCHEME",
    severity: "high",
    weight: 70,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Link memakai skema berisiko (javascript:, data:, file:, intent:, dll.)."
  },
  URL_SSRF_BLOCKED: {
    code: "URL_SSRF_BLOCKED",
    severity: "high",
    weight: 60,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Link mengarah ke alamat jaringan internal/privat yang diblokir demi keamanan."
  },
  URL_USERINFO_SPOOF: {
    code: "URL_USERINFO_SPOOF",
    severity: "high",
    weight: 65,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Link memakai pola kredensial '@' untuk menyamarkan domain tujuan asli."
  },
  URL_BRAND_SUBDOMAIN_SPOOF: {
    code: "URL_BRAND_SUBDOMAIN_SPOOF",
    severity: "high",
    weight: 65,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Nama merek resmi disisipkan pada subdomain/path domain asing."
  },
  URL_TYPOSQUAT: {
    code: "URL_TYPOSQUAT",
    severity: "high",
    weight: 60,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Domain menyerupai merek resmi (indikasi typosquatting)."
  },
  URL_HOMOGLYPH_DOMAIN: {
    code: "URL_HOMOGLYPH_DOMAIN",
    severity: "high",
    weight: 65,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Domain memakai karakter mirip (homoglyph/mixed-script UTS #39) untuk meniru merek."
  },
  URL_PUNYCODE_HOMOGLYPH: {
    code: "URL_PUNYCODE_HOMOGLYPH",
    severity: "medium",
    weight: 45,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Domain memakai encoding Punycode (xn--) yang patut diwaspadai sebagai tiruan."
  },
  URL_IP_LITERAL: {
    code: "URL_IP_LITERAL",
    severity: "medium",
    weight: 35,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Link mengarah langsung ke alamat IP alih-alih nama domain resmi."
  },
  URL_NON_STANDARD_PORT: {
    code: "URL_NON_STANDARD_PORT",
    severity: "low",
    weight: 18,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Link memakai port non-standar yang tidak lazim untuk layanan resmi."
  },
  URL_RISKY_TLD: {
    code: "URL_RISKY_TLD",
    severity: "low",
    weight: 20,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Link memakai TLD murah yang sering disalahgunakan untuk phishing."
  },
  URL_SHORTLINK_SUSPICIOUS_REDIRECT: {
    code: "URL_SHORTLINK_SUSPICIOUS_REDIRECT",
    severity: "medium",
    weight: 25,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Shortlink melakukan banyak lompatan redirect, loop, atau turun dari HTTPS ke HTTP."
  },
  URL_SHORTLINK_PRESENT: {
    code: "URL_SHORTLINK_PRESENT",
    severity: "info",
    weight: 8,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Pesan memuat shortlink sehingga tujuan asli perlu diverifikasi."
  },
  URL_SUSPICIOUS_QUERY_REDIRECT: {
    code: "URL_SUSPICIOUS_QUERY_REDIRECT",
    severity: "medium",
    weight: 28,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Parameter query URL menyematkan redirect atau file eksekusi eksternal."
  },
  URL_EXCESS_COUNT: {
    code: "URL_EXCESS_COUNT",
    severity: "low",
    weight: 15,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Pesan memuat terlalu banyak link sekaligus (melebihi batas pemindaian penuh)."
  },
  TEXT_BIDI_RLO_SPOOF: {
    code: "TEXT_BIDI_RLO_SPOOF",
    severity: "high",
    weight: 60,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Teks mengandung karakter BiDi override yang dapat membalik tampilan tulisan/link."
  },
  TEXT_UNICODE_TAG_INJECTION: {
    code: "TEXT_UNICODE_TAG_INJECTION",
    severity: "high",
    weight: 55,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Teks memuat karakter Unicode Tag tersembunyi (indikasi prompt injection)."
  },
  TEXT_ZERO_WIDTH_OBFUSCATION: {
    code: "TEXT_ZERO_WIDTH_OBFUSCATION",
    severity: "medium",
    weight: 28,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Teks disisipi karakter tak terlihat (zero-width) untuk mengaburkan kata kunci."
  },
  TEXT_MIXED_SCRIPT_HOMOGLYPH: {
    code: "TEXT_MIXED_SCRIPT_HOMOGLYPH",
    severity: "medium",
    weight: 30,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Kata/token mencampur skrip huruf berbeda (Cyrillic/Greek dengan Latin)."
  },
  TEXT_OTP_SOLICITATION: {
    code: "TEXT_OTP_SOLICITATION",
    severity: "high",
    weight: 55,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Pesan meminta kode OTP, PIN, CVV, kata sandi, atau kode verifikasi pribadi."
  },
  TEXT_PRIVATE_PAYMENT: {
    code: "TEXT_PRIVATE_PAYMENT",
    severity: "high",
    weight: 45,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Permintaan pembayaran ke akun pribadi perlu dikonfirmasi lewat jalur resmi."
  },
  TEXT_FAMILY_AIRTIME_REQUEST: {
    code: "TEXT_FAMILY_AIRTIME_REQUEST",
    severity: "high",
    weight: 45,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Pengirim mengaku keluarga berganti nomor dan meminta pembelian pulsa atau voucher beserta bukti."
  },
  TEXT_PAYMENT_OR_TRANSFER_LURE: {
    code: "TEXT_PAYMENT_OR_TRANSFER_LURE",
    severity: "medium",
    weight: 30,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Pesan mendorong transfer uang, biaya admin, atau iming-iming hadiah/bansos."
  },
  TEXT_APK_LURE: {
    code: "TEXT_APK_LURE",
    severity: "medium",
    weight: 38,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Pesan memakai modus undangan/resi/surat berformat APK untuk memancing instalasi."
  },
  TEXT_JOB_OR_INVESTMENT_SCAM: {
    code: "TEXT_JOB_OR_INVESTMENT_SCAM",
    severity: "medium",
    weight: 35,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Pesan cocok dengan pola penipuan kerja sampingan atau investasi cepat untung."
  },
  TEXT_URGENCY_PRESSURE: {
    code: "TEXT_URGENCY_PRESSURE",
    severity: "low",
    weight: 16,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Pesan memberi tekanan waktu atau ancaman pemblokiran akun secara mendesak."
  },
  TEXT_PROMPT_INJECTION_CUE: {
    code: "TEXT_PROMPT_INJECTION_CUE",
    severity: "high",
    weight: 55,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Pesan memuat pola instruksi manipulatif yang mencoba memengaruhi keputusan AI."
  },
  TEXT_NEGATED_SECURITY_ADVISORY: {
    code: "TEXT_NEGATED_SECURITY_ADVISORY",
    severity: "info",
    weight: 0,
    hardBlock: false,
    maxOccurrences: 1,
    summary: "Terdeteksi kalimat peringatan edukatif (negasi) mengenai keamanan OTP/PIN."
  },
  DEP_DEGRADED: {
    code: "DEP_DEGRADED",
    severity: "info",
    weight: 0,
    hardBlock: false,
    maxOccurrences: 3,
    summary: "Salah satu layanan verifikasi eksternal sedang tidak tersedia sementara."
  }
});

export function buildFlag(
  code: keyof typeof FLAG_RULES,
  evidence: string,
  options?: { degraded?: boolean }
): {
  code: string;
  severity: FlagRuleConfig["severity"];
  weight: number;
  hardBlock: boolean;
  evidence: string;
  degraded?: boolean;
} {
  const rule = FLAG_RULES[code];
  if (!rule) {
    throw new Error(`Unknown flag code: ${String(code)}`);
  }
  const base = {
    code: rule.code,
    severity: rule.severity,
    weight: rule.weight,
    hardBlock: rule.hardBlock,
    evidence: evidence.slice(0, 220)
  };
  return options?.degraded ? { ...base, degraded: true } : base;
}
