# Rencana Validasi Lanjutan & Audit Efisiensi VeriWA

Dokumen ini mencatat hasil audit biaya eskalasi (0 panggilan API), status kuota live Google Search Grounding, aturan anti-overfitting, serta daftar uji nyata yang memerlukan perangkat atau suara manusia.

## 1. Audit Akar Masalah Token Eskalasi (0 API Calls)

Analisis seluruh `data/eval/*/predictions.jsonl` pada metode `adaptive` menunjukkan bahwa sebagian besar pemborosan token berasal dari **kasus multi-tahap** akibat `conflict` dan `invalid_format` pada format lama, bukan dari jalur ringkas terbaru:

| Suite | N | Total token | Kasus multi-tahap (token / porsi) | Penyebab utama (`events[].reason`) |
|---|---:|---:|---:|---|
| `verification` | 70 | 20.424 | 13 (12.682t / **62,1%**) | `conflict`: 17, `invalid_format`: 6, `low_confidence`: 2 |
| `speaker` | 40 | 10.448 | 7 (6.751t / **64,6%**) | `conflict`: 7 |
| `audio` | 40 | 8.717 | 4 (2.883t / **33,1%**) | `conflict`: 6 |
| `evidence` | 70 | 11.340 | 2 (2.324t / **20,5%**) | `conflict`: 3 |
| `local` | 40 | 6.643 | 1 (1.492t / 22,5%) | `conflict`: 2 |
| `intent` | 40 | 6.588 | 1 (1.008t / 15,3%) | `conflict`: 1 |
| `speech` | 40 | 7.693 | 1 (165t / **2,1%**) | `conflict`: 1 |
| `listen` | 60 | 8.729 | 1 (165t / **1,9%**) | `conflict`: 1 |
| `clarity` | 24 | 6.969 | 0 (**0,0%**) | Tidak ada eskalasi |
| `notes` | 48 | 14.087 | 0 (**0,0%**) | Tidak ada eskalasi |

**Temuan penting:**
- Kasus termahal terpusat di format lama yang gagal validasi JSON atau berulang kali memicu `conflict` (`V-37`: 1.727t, `V-40`: 1.712t, `V-39`: 1.632t, `R-37`: 1.512t).
- Format tuple ringkas terbaru (`voiceTupleFormat`) sudah memangkas eskalasi multi-tahap menjadi **0%–2,1%**.
- Penghematan berikutnya untuk teks/dokumen sebaiknya berfokus pada stabilitas skema JSON dan kejelasan alasan `conflict` — **bukan** menambah panjang prompt.

## 2. Status Live Google Search Grounding

Uji coba 1 panggilan langsung ke `gemini-3.1-flash-lite` dengan `tools: [{ googleSearch: {} }]` (30 Des 2026) menghasilkan:

- **HTTP `429` (`RESOURCE_EXHAUSTED`)**, `groundingChunks` kosong, `0` token terpakai.
- Artinya akun/tier API saat ini **belum memiliki kuota Search Grounding aktif**, sehingga threshold runtime di [thresholds.ts](../src/config/thresholds.ts) tetap berstatus `DEFAULT_PENDING_VAL_LOCK` (`40` / `75`).

**Saat kuota Search Grounding sudah tersedia:**
1. Set `APP_MODE=live`, `GEMINI_API_KEY`, dan `GOOGLE_SAFE_BROWSING_API_KEY` di `.env` lokal.
2. Jalankan `pnpm run eval` sekali untuk mengunci threshold dari `samples_val.json` (32 kasus) dan menguji `samples_test.json` (73 kasus).
3. Isi file `data/eval/review-*.csv` secara manual (`yes`/`no`/`na`) untuk memisahkan *URL provenance* dari relevansi semantik (`N-07` di [QA_AND_EDGE_CASES.md](QA_AND_EDGE_CASES.md)).

## 3. Status Uji Suara Manusia Asli (Anti-Overfitting)

- **FPR ucapan aman manusia asli — SELESAI (30 Des 2026):** Diuji pada **18 klip Mozilla Common Voice Indonesian v27.0 (`CC0`)** via `Sparkplugx1904/Indonesian-Speech-Dataset` ([data/eval/human_cv/](../data/eval/human_cv/)):
  - **V3 aktif (`gemini-3.1-flash-lite`):** **17/18 aman (`FPR = 5,6%`, 197,4t, 1.961 ms)**. Bug skala `yakin: 1` pada 17/17 klip aman sudah diperbaiki di `253b9ac` (`" Keyakinan 0-10."`).
  - ***Role-First* (`gemini-3.1-flash-lite`):** **16/16 aman (`FPR = 0,0%`, 218,4t, 2.957 ms)** dengan `yakin: 9–10` bersih.
  - Kesimpulan: FPR `87,5%–100%` sebelumnya **didominasi artefak robotik eSpeak NG**.
- **Yang masih tersisa — *Recall* ancaman suara manusia asli:** Common Voice hanya berisi *read speech* aman. Dataset `notes` dan `clarity` **sudah dipakai untuk tuning** — jangan dipakai lagi untuk mengklaim generalisasi.

Protokol untuk rekaman manusia bertema ancaman/kontras:
1. **Kumpulkan 12–20 voice note manusia Indonesia asli** (dengan persetujuan pembicara, tanpa data pribadi/nomor asli):
   - Minimal 6–10 pasangan kontras (*threat* vs *warning/refusal/normal*) dengan tema berbeda dari `notes` dan `clarity`.
   - Variasikan pembicara (minimal 3 orang), kecepatan bicara, dan kondisi (hening, ruang bergema, kebisingan latar ringan).
   - Simpan sebagai `.ogg` (Opus) tanpa menaruh transkrip, label, atau ID bermakna ke input detektor.
2. **Bekukan (*freeze*) dataset dan protokol di Git sebelum inferensi.**
3. **Jalankan 1 kali evaluasi** membandingkan **V3 aktif**, ***Role-First*** (`gemini-3-flash-preview` bila kuota memadai), dan `naive` Gemini dengan urutan bergilir.
4. **Laporkan paired bootstrap 95% CI** untuk selisih Macro-F1, Recall, FPR, token, dan latensi. Anggap belum terbukti unggul bila interval kepercayaan masih mencakup `0`.

## 4. Uji Lapangan WhatsApp & File Jinak (Memerlukan Perangkat)

1. **WhatsApp GOWA nyata:** Ikuti [WhatsApp.md](WhatsApp.md) menggunakan nomor uji khusus. Catat `webhook_to_gowa` (mean & p95) dan ukur *send-to-reply* langsung di ponsel.
2. **URL berbahaya aman:** **Safe Browsing v4 live sudah terverifikasi (`HTTP 200 OK`)** pada `https://testsafebrowsing.appspot.com/s/phishing.html` (`SOCIAL_ENGINEERING`) dan `.../malware.html` (`MALWARE`). Tipe `POTENTIALLY_HARMFUL_APPLICATION` juga sudah aktif di `bff2669`.
3. **APK asli jinak:** Gunakan APK *open-source* sederhana yang aman (build sendiri atau F-Droid), lalu *rename* menjadi `undangan_nikah.pdf`, `undangan.pdf.apk`, dan masukkan ke `lampiran.zip`. Uji melalui Web UI (`http://localhost:3000` → tab **Simulasi** → **File**) — bukan disebar lewat WhatsApp.

## 5. Arahan Eksekusi Sampai Semua Selesai

1. ~~**Verifikasi cepat perbaikan V3:**~~ **SELESAI (30 Des 2026)** — Uji ulang 18 klip Common Voice CC0 menghasilkan **`16/16` aman (`FPR = 0,0%`, `197,1t`)**, dengan **12/16** klip kini mengembalikan `yakin: 8–10` (naik dari `0/17` sebelumnya; `CV-09`, `CV-13` timeout).
2. **Lengkapi evaluasi *recall* suara manusia asli:** Rekam & bekukan 12–20 klip pasangan ancaman/peringatan sesuai Bagian 3, lalu uji V3 vs *Role-First* vs `naive`.
3. **Sinyal deterministik non-LLM (0 token Gemini):** **Cek umur domain RDAP** ([rdapCheck.ts](../src/utils/rdapCheck.ts)) sudah tersambung penuh (`ENABLE_RDAP_CHECK=true` di mode live, `URL_NEWLY_REGISTERED_DOMAIN`, 0 token) dan terverifikasi live pada `google.com` & `bca.co.id`. Digest **`SHA-256`** ([stage03a_fileInspect.ts](../src/pipeline/stage03a_fileInspect.ts)) juga sudah dihitung otomatis; opsional ke depan bila ingin disambungkan ke API reputasi hash read-only (VirusTotal/MalwareBazaar).
4. **Opsional — bila billing Search Grounding diaktifkan:** Jalankan `pnpm run eval` live penuh untuk mengunci threshold di [thresholds.ts](../src/config/thresholds.ts) dan isi review manual `N-07` (`review-*.csv`).
5. **Uji perangkat nyata & sidang:** Selesaikan uji GOWA WhatsApp (Bagian 4), lakukan *oral defense walkthrough* 4 anggota menggunakan [OralDefenseGuide.md](OralDefenseGuide.md) (`12.4` / `O-06`), dan buat ZIP final hanya saat diminta.

## 6. Lima Aturan Keras Anti-Overfitting

1. **Dilarang menambal per kasus:** Jangan menambahkan kata kunci/contoh cerita spesifik hanya untuk memperbaiki 1 ID gagal (seperti `W-14` atau `Y-01`). Perbaiki prinsip umumnya saja.
2. **Pisah 3 peran data secara ketat:** *dev/tuning* → *validation* → *held-out test* sekali pakai. Set yang sudah diintip untuk mengubah prompt otomatis turun status menjadi *dev*.
3. **Kurangi tuning pada eSpeak NG:** Pada `notes`, 7/8 alarm palsu V3 berada di suara robotik eSpeak NG (dibanding 1/32 di Piper). Prioritaskan rekaman manusia asli.
4. **Wajib *paired bootstrap 95% CI*:** Jangan menyimpulkan peningkatan hanya dari selisih 1–2 sampel acak.
5. **Wajib cek regresi lintas modalitas:** Pastikan perubahan di jalur suara/teks tidak merusak deteksi file berbahaya, link phishing, prompt injection, maupun pengumuman lokal (`pnpm test`).
