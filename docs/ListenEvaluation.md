# Evaluasi audio dan teks VeriWA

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
