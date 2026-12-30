# Panduan Oral Defense & Pembagian Tim VeriWA

Dokumen ringkas untuk latihan presentasi dan tanya-jawab sidang (TODO `12.4` / QA `O-06`). Semua angka mengacu langsung pada hasil tersimpan di `docs/` dan `data/eval/`.

## 1. Peta Pembagian Tim & File Utama

| Anggota | Tanggung jawab | File yang wajib dikuasai |
|---|---|---|
| **Aaron** | Arsitektur, env/config, guardrail, orchestrator, demo UI, integrasi Gemini | [env.ts](../src/config/env.ts), [thresholds.ts](../src/config/thresholds.ts), [orchestrator.ts](../src/pipeline/orchestrator.ts), [stage08_guardrail.ts](../src/pipeline/stage08_guardrail.ts), [geminiClient.ts](../src/adapters/geminiClient.ts) |
| **Felix** | Gateway GOWA, keamanan webhook HMAC, rate limiting, dedup, server Express | [gowaWebhookParser.ts](../src/adapters/gowaWebhookParser.ts), [gowaClient.ts](../src/adapters/gowaClient.ts), [bodyLimits.ts](../src/server/middleware/bodyLimits.ts), [stage01_ingress.ts](../src/pipeline/stage01_ingress.ts), [webhook.ts](../src/server/routes/webhook.ts) |
| **Jermy** | Normalisasi Unicode/UTS #39, file inspection, SSRF resolver, dataset & eval | [stage02_normalize.ts](../src/pipeline/stage02_normalize.ts), [stage03a_fileInspect.ts](../src/pipeline/stage03a_fileInspect.ts), [httpSafe.ts](../src/utils/httpSafe.ts), [stage03b_urlAndRegex.ts](../src/pipeline/stage03b_urlAndRegex.ts), [holdoutReport.ts](../src/evaluation/holdoutReport.ts) |
| **Cello** | Rule scoring, routing 4 jalur, formatter balasan WA, baseline & QA | [stage04_ruleScoring.ts](../src/pipeline/stage04_ruleScoring.ts), [stage05_routing.ts](../src/pipeline/stage05_routing.ts), [stage09_formatter.ts](../src/pipeline/stage09_formatter.ts), [baselines.ts](../src/evaluation/baselines.ts), [QA_AND_EDGE_CASES.md](QA_AND_EDGE_CASES.md) |

## 2. Alur 9 Tahap (Ringkasan 60 Detik)

1. **Stage 1 (`stage01_ingress.ts`)** — Drop `isFromMe`, skip event non-aksi, filter grup (kecuali di-mention), **deduplikasi `message_id` atomik** (HTTP 200 diam-diam), lalu **rate limit per `senderKey` HMAC-SHA256** (1 pesan cooldown per window).
2. **Stage 2 (`stage02_normalize.ts`)** — Strip karakter *zero-width*/tag (tetap menjaga ZWJ emoji), deteksi BiDi RLO (`U+202E`), `NFKC`, dan *skeleton* **UTS #39** + deteksi *mixed-script*.
3. **Stage 3a (`stage03a_fileInspect.ts`)** — Normalisasi nama file, deteksi ekstensi ganda/RLO, **magic bytes** (`PE`, `ELF`, `Mach-O`, `LNK`, `DEX`, `ZIP`, `PDF`), polyglot JPEG+ZIP, inspeksi **ZIP central directory secara *lazy* (`yauzl`, tanpa ekstrak)**, dan digest `SHA-256`.
4. **Stage 3b (`stage03b_urlAndRegex.ts` + `httpSafe.ts`)** — Refang URL, ekspansi shortlink **anti-SSRF + DNS pinning** (`budget 3 dtk`), **Google Safe Browsing v4** (termasuk `POTENTIALLY_HARMFUL_APPLICATION` untuk APK berbahaya), typosquatting Damerau-Levenshtein, regex OTP/PIN sadar-negasi, dan **PII masking** sebelum API.
5. **Stage 4–5 (`stage04_ruleScoring.ts`, `stage05_routing.ts`)** — Hitung `technicalFlags[]` + `ruleFloor (0..100)`. Jalur: `hard_block` (0 token), `need_context`, `rule_warning` (mode live, flag ≥ 35 & floor ≥ 40), atau `ai_analysis`.
6. **Stage 6–7 (`geminiClient.ts`, `intent.ts`, `stage06`/`stage07`)** — Input di-escape XML, klasifikasi adaptif/ringkas dengan validasi skema JSON ketat (plus opsi *Role-First* & Search Grounding saat kuota aktif).
7. **Stage 8 (`stage08_guardrail.ts`)** — Invarian inti **`finalScore = Math.max(ruleFloor, llmScore ?? 0)`**, `is_local_unindexed` tidak pernah menurunkan skor tinggi, filter provenans URL khusus `vertexaisearch.cloud.google.com/grounding-api-redirect/`, sensor domain phishing telanjang di prose alasan, dan *outbound PII leak sweep*.
8. **Stage 9 (`stage09_formatter.ts`)** — Balasan native WhatsApp (`*bold*`, `_italic_`, batas aman ≤ 3.500 karakter).

## 3. Jawaban Cepat Pertanyaan Dosen yang Sering Muncul

1. **Kenapa tidak langsung pakai Gemini saja (Naive)?**
   - Naive Gemini bisa tertipu **prompt injection** (`ASR 16,7%` vs `0%` pada VeriWA di benchmark `original`), tidak bisa inspeksi biner APK/zip bomb/RLO, tidak melindungi privasi (raw NIK/OTP/HP terkirim ke LLM), dan tidak memverifikasi provenans link Search Grounding.
2. **Bagaimana jika prompt injection memaksa AI menjawab skor `0`?**
   - Tidak mempan pada indikator teknis: **`finalScore = Math.max(ruleFloor, llmScore)`** (Stage 8), `is_local_unindexed` tidak bisa menurunkan skor ≥ 40, dan input user selalu di-escape dalam batas XML + dipindai pola injeksi (`TEXT_PROMPT_INJECTION_CUE`).
3. **Bagaimana mencegah SSRF saat mengikuti *shortlink*?**
   - `httpSafe.ts` memblokir skema non-HTTP, userinfo `@`, IP privat/loopback/link-local/metadata (termasuk format decimal/hex/octal/IPv6-mapped), mem-**pin DNS** ke IP tervalidasi (mencegah TOCTOU/rebinding), `maxRedirects: 0` manual, dan 1 batas waktu total 3 detik.
4. **Mengapa `undangan.apk` bisa terdeteksi tanpa antivirus & tanpa mengekstrak file?**
   - `stage03a_fileInspect.ts` membaca **magic bytes** dan *central directory* ZIP secara *lazy* (`yauzl`) untuk mencari `AndroidManifest.xml`, `classes.dex`, `resources.arsc`, atau `META-INF/*.RSA|DSA|EC`, sambil membedakannya dari `.docx`/`.xlsx`/ZIP foto asli.
5. **Apa bedanya *hardBlock* dengan *ruleFloor* biasa?**
   - `hardBlock` (APK tersamar, RLO filename, ekstensi ganda berbahaya, Safe Browsing malware/phishing/`POTENTIALLY_HARMFUL_APPLICATION`, zip bomb) langsung memutus proses di Stage 5 dengan **`ruleFloor >= 95`** dan **0 token Gemini**.
6. **Mengapa pakai *paired bootstrap* 10.000 kali?**
   - Karena evaluasi memakai sampel terbatas & berpasangan (setiap metode diuji di pesan yang persis sama). Bootstrap per kelompok template mengukur apakah selisih Macro-F1/FPR/token/latensi benar-benar signifikan atau masih berada di rentang acak (interval 95% mencakup `0`).
7. **Apa hasil terbaik & kelemahan paling jujur saat ini?**
   - *Terbaik:* `original` (73 test, no-search) **F1 0,985, ASR 0%, hard-block 9/9**; `evidence` **97,1%**; dan pada 18 klip `clarity`, `gemini-3-flash-preview` + *Role-First* mencapai **18/18 (100%)**.
   - *Kelemahan jujur:* Audio & poster masih sintetis (perlu rekaman manusia asli); benchmark live belum mengaktifkan Search Grounding (HTTP 429 pada tier gratis sehingga threshold runtime masih default `40/75`); `3-flash-preview` memakai ~3× token/latensi dibanding `flash-lite`.
8. **Apakah VeriWA menyimpan chat atau nomor WhatsApp?**
   - **Tidak (stateless).** Tidak ada database; deduplikasi & rate limiting hanya di memori TTL terbatas dengan `senderKey` hasil HMAC-SHA256.
