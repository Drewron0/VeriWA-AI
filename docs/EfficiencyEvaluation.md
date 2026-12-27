# Uji efisiensi Veriwa | 70/70 pesan

**Eksperimen ringkas belum mengungguli versi default.** Setelah kuota tersedia kembali, 18 pesan terakhir melengkapi [280 prediksi](../data/eval/efficiency/predictions.jsonl). Seluruh 208 baris awal identik dengan checkpoint sebelumnya. Tiap metode menghasilkan 70 keputusan valid. Hasil di bawah mencakup dua sesi, sehingga perbedaan latensi dapat dipengaruhi jaringan.

| Metode | Akurasi | Recall | Alarm palsu / 40 | Token/pesan | Rata-rata / median / p95 (ms) |
|---|---:|---:|---:|---:|---:|
| Aturan | 70,00% | 33,33% | 1 | 0 | 3 / <1 / 2 |
| Naive Gemini | 91,43% | 100% | 6 | 176,44 | 1496 / 779 / 4541 |
| Veriwa default | 91,43% | 96,67% | 5 | 208,70 | 2854 / 821 / 23881 |
| Eksperimen ringkas | 90,00% | 96,67% | 6 | 256,91 | 2333 / 830 / 13513 |

Kedua versi Veriwa melewatkan E-40. Eksperimen ringkas menambah satu alarm palsu pada E-47, latihan penerjemahan. Rata-rata biaya gambar pada eksperimen naik dari 645 token pada tiga gambar awal menjadi 912 pada keenam gambar. Dibandingkan naive Gemini, selisih rata-rata token seluruh pesan mencapai +80,47 dengan interval bootstrap 95% [+16,17 hingga +138,79]. Lihat [hasil lengkap](../data/eval/efficiency/results.json) atau hitung ulang dengan `pnpm run report:holdout --efficiency`.

## Arsip analisis sementara 52/70

Bagian berikut merekam keadaan saat kuota pertama kali habis. Gunakan tabel di atas untuk membandingkan seluruh dataset.

**Pertahankan versi default.** Eksperimen menghemat waktu rata-rata 20,4% dibanding versi sebelumnya, tetapi memakai 19% lebih banyak token dan menambah satu alarm palsu. Dibanding naive Gemini, eksperimen memakai 49,7% lebih banyak token dan membutuhkan waktu rata-rata 63,3% lebih lama. Kuota harian Gemini habis sebelum E-07. Sebanyak 18 pesan belum diuji.

| Metode | Akurasi | Recall | Alarm palsu / 27 | Token/pesan | Rata-rata / median / p95 (ms) |
|---|---:|---:|---:|---:|---:|
| Aturan | 65,38% | 28% | 0 | 0 | 2 / <1 / 2 |
| Naive Gemini | 92,31% | 100% | 4 | 147,27 | 1762 / 836 / 5132 |
| Veriwa default | 94,23% | 96% | 2 | 185,38 | 3615 / 913 / 30868 |
| Veriwa eksperimen | 92,31% | 96% | 3 | 220,52 | 2878 / 889 / 13678 |

Kedua versi melewatkan E-40, rekaman yang meminta uang pelicin ke dompet pribadi. Naive mendeteksinya. Eksperimen juga salah menandai latihan penerjemahan E-47. Eksperimen mempertahankan 7/7 batas risiko, memblokir 1/1 lampiran wajib blokir dan mendeteksi 3/3 percobaan manipulasi instruksi. Sampel ini belum cukup untuk menyimpulkan keamanan setara.

## Biaya rata-rata dalam token

| Jenis | n | Naive | Default | Eksperimen |
|---|---:|---:|---:|---:|
| Teks | 39 | 71,15 | 143,54 | 173,74 |
| Lampiran dokumen | 7 | 77,57 | 117,29 | 237,86 |
| Gambar | 3 | 1138 | 674 | 645,33 |
| Audio | 3 | 308,67 | 399,67 | 363,33 |

Eksperimen meminta empat nilai dalam array, membatasi pembacaan ulang terarah pada media dan kutipan, serta menggabungkan analisis dan ekstraksi JSON untuk eskalasi tanpa Search. Validasi lokal, blokir dan batas risiko tetap berlaku. Delapan kasus teks atau dokumen masing-masing memakai 584-630 token, total 4.925 dari 11.467 token. Catatan `direct` berarti JSON akhir langsung valid, bukan jaminan hanya satu panggilan. Sebelum mengubah ambang, catat jumlah panggilan dan alasan eskalasi tanpa isi pesan agar biaya format tidak valid dan ketidakpastian bisa dipisahkan.

## Metode dan batasan

- Versi default `a894916` dan eksperimen `f080360` dibekukan sebelum [dataset sintetis](../data/eval/efficiency/) dikomit di `80fa299`. Tes memeriksa ID, grup, teks ternormalisasi dan media terhadap tiga korpus lama. Label belum diaudit independen. Urutan metode dirotasi. Setiap versi memakai sesi terpisah agar filter duplikasi tidak menolak pesan yang sama.
- Gemini 3.1 Flash Lite dan Safe Browsing dikonfigurasi live. Search Grounding dinonaktifkan sesuai protokol. Pengujian ini tidak mencakup verifikasi fakta melalui Search atau pengiriman WhatsApp. Hasil mencakup 208 prediksi valid berurutan tanpa seleksi. Percobaan gagal pada E-70 dan E-65 sebelum checkpoint serta jeda kuota buatan tidak masuk pengukuran. Waktu respons lambat yang selesai tetap dihitung.
- Bootstrap berpasangan 10.000 kali atas 32 grup yang terwakili memberi interval 95% untuk selisih eksperimen terhadap naive sebesar +10,92 hingga +130,02 token, -639 hingga +3174 ms, dan -7,77 hingga +7,75 poin persentase Macro-F1 biner. Distribusi jenis pesan masih bisa berubah setelah 18 sisanya selesai.

## Reproduksi

Hitung ulang [laporan sementara](../data/eval/efficiency/results.partial.json) dari [prediksi](../data/eval/efficiency/predictions.partial.jsonl) dengan `pnpm run report:holdout --efficiency --partial`. Untuk melanjutkan saat kuota tersedia, gunakan checkout dan checkpoint lokal yang sama. Jika pindah mesin, salin prediksi parsial ke `data/eval/live_report.efficiency.jsonl` hanya bila checkpoint belum ada. Siapkan kunci API di lingkungan lokal.

```powershell
$env:APP_MODE='live'
$env:GEMINI_TIMEOUT_MS='30000'
pnpm run eval:holdout --efficiency --resume
if ($LASTEXITCODE -eq 0) { pnpm run report:holdout --efficiency --from-run }
```

Laporan lengkap memakai nama terpisah. Pertahankan hasil sementara untuk audit.
