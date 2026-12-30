# Evaluasi audio dan teks VeriWA

## Revisi saat ini dan validasi lanjutan

Detektor `2201bcc` memakai `APP_MODE=live`, `LOCAL_ROUTING=true`, `LOCAL_SPEECH=false`. Untuk audio yang memenuhi syarat, Gemini mengklasifikasikan tindakan lebih dulu, lalu memberi skor dan keyakinan dalam satu jawaban. Kategori penipuan dengan skor rendah memicu pemeriksaan ulang. Label pencegahan tidak pernah menurunkan skor tinggi. Ambang dan aturan keamanan tetap.

Setelah evaluasi pertama, 24 rekaman B dipakai untuk pengembangan. [Uji langsung pada komponen audio](../data/eval/listen/pilot-action.jsonl) menghasilkan 22/24 benar, 12/12 ancaman tertangkap dan 298,08 token per rekaman. B-41 dan B-47 masih salah ditandai. Karena rekaman ini dipakai memilih prompt, hasilnya tidak membuktikan generalisasi.

[Validasi W](../data/eval/clarity/results.partial.json) mencakup 24 rekaman sintetis baru pada tema serupa. **Baru 5 kasus lengkap** ketika batas harian Gemini tercapai. W-11 tersimpan sebagian. Berikut hasil sementara untuk lima kasus yang sama.

| Metode | Benar | Ancaman tertangkap | Token/audio | Rerata ms |
|---|---:|---:|---:|---:|
| Aturan | 3/5 | 0/2 | 0 | 0,7 |
| Naive Gemini | 4/5 | 2/2 | 317,6 | 2.336 |
| VeriWA lama | 3/5 | 2/2 | 329,4 | 1.323 |
| VeriWA 2201bcc | 3/5 | 2/2 | 304,2 | 1.559 |

Kedua versi menandai W-01 dan W-05 secara keliru. Tanpa W-05 yang memicu retry pada naive, rerata VeriWA 1.370 ms dan naive 1.155 ms. Keunggulan latensi dan kesetaraan akurasi belum bisa dipastikan. Lima kasus belum mencakup seluruh pasangan. Hasil W tidak digabung dengan B.

### Melanjutkan dari checkpoint

Gunakan model dan dataset sesuai [protokol W](../data/eval/clarity/protocol.json) dan kedua API key pada `.env`. Pastikan tidak ada runner aktif. Pada clone baru, pulihkan checkpoint hanya bila belum ada. Jalankan dari PowerShell setelah kuota tersedia.

```powershell
if (!(Test-Path data/eval/live_report.clarity.jsonl)) {
  Copy-Item data/eval/clarity/predictions.partial.jsonl data/eval/live_report.clarity.jsonl
}
$env:APP_MODE='live'
$env:GEMINI_TIMEOUT_MS='30000'
pnpm run eval:holdout --clarity --resume
if ($LASTEXITCODE -eq 0) { pnpm run report:holdout --clarity --from-run }
```

Hitung ulang checkpoint tanpa API dengan `pnpm run report:holdout --clarity --partial`. Berkas memuat 23 prediksi unik, termasuk tiga hasil W-11 yang belum ikut dihitung.

## Pengujian pertama pada 60 pesan baru

[Dataset B](../data/eval/listen/protocol.json) dikunci setelah detektor `bf4fb6a`. Ada 30 pasang skenario, 24 rekaman sintetis eSpeak NG Indonesia dengan empat kecepatan, 36 teks, 27 ancaman. [Naskah](../data/eval/listen/audio-source.json) hanya untuk audit. Keempat metode menerima masukan identik, tanpa akses ke naskah atau label. Urutan dirotasi. Gemini 3.1 Flash Lite asli, Search nonaktif, ambang tetap. Versi lama memakai konfigurasi `e2afc89`.

| Metode | Benar | Ancaman lolos | Alarm palsu | Token/pesan | Rerata ms | Audio benar | Token/audio | Rerata audio ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Aturan | 38/60 | 17 | 5 | 0 | 0,6 | 12/24 | 0 | 0,8 |
| Naive Gemini | 53/60 | 1 | 6 | 166,48 | 1.683 | 20/24 | 311,71 | 2.549 |
| VeriWA lama | 50/60 | 1 | 9 | 154,92 | 877 | 20/24 | 323,71 | 1.470 |
| VeriWA bf4fb6a | 49/60 | 0 | 11 | 145,48 | 1.293 | 19/24 | 300,13 | 2.027 |

**Temuan.** Jawaban ringkas mempertahankan skor, keyakinan dan jenis, serta pemeriksaan ulang jika meragukan. Versi ini mendeteksi B-24 yang lolos pada versi lama, tetapi salah menandai B-25 dan B-45 yang melarang pelepasan aset tanpa konfirmasi. Naive melewatkan B-46. Kedua versi VeriWA benar pada 30/36 teks dan keliru pada enam pesan aman, termasuk penolakan atas kutipan. Ketiga uji injeksi terdeteksi dan 3/3 batas bawah risiko VeriWA dipertahankan.

**Ketidakpastian.** Bootstrap 10.000 kali per kelompok, selisih terhadap naive, interval 95% untuk token per pesan -30,52 hingga -12,22, untuk rerata latensi -1.109 hingga +283 ms dan macro-F1 -0,135 hingga -0,017. Median latensi 866 ms dibanding 839 ms untuk naive. Rerata lebih rendah pada uji ini belum membuktikan keunggulan latensi yang konsisten.

**Audit.** Waktu meliputi pemrosesan lokal dan retry internal, tanpa jeda pembatas laju, interupsi kuota atau pengiriman WhatsApp. Token mengikuti usage API yang dilaporkan. Sempat ada proses resume bersamaan. Sepuluh hasil tambahan pada B-57, B-53 dan B-54 dibuang dengan mempertahankan hasil pertama per metode dan kasus. Tanpa ketiga kasus ini dan B-08 yang terkena interupsi kuota, rerata 1.218 vs 1.755 ms untuk naive. Jika semua kasus dengan percobaan gagal dihapus, tersisa 51 kasus dengan rerata 848 vs 1.023 ms. Hasil tidak mengukur akurasi penutur manusia.

[Laporan](../data/eval/listen/results.json) dan [240 prediksi](../data/eval/listen/predictions.jsonl). Hitung ulang tanpa API dengan `pnpm run report:holdout --listen`.
