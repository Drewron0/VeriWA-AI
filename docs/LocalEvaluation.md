# Veriwa dengan klasifikasi dan transkripsi lokal

**Rekomendasi CPU** — gunakan `LOCAL_ROUTING=true` untuk teks dan biarkan `LOCAL_SPEECH=false`. Aktifkan keduanya untuk mencoba Whisper. Keduanya nonaktif secara default. Keuntungan teks terlihat pada subset teks, sementara pengujian gabungan belum membuktikan keunggulan konsisten atas naive Gemini.

## Uji API asli

Kandidat a403d99 dan versi sebelumnya ed3f4eb dibandingkan pada 40 kasus baru berbahasa Indonesia (17 ancaman, 23 aman, 20 kelompok). Dataset dan protokol dikunci di 59da151. Sebanyak 24 teks dan 16 klip eSpeak NG Ogg Opus memakai input identik, urutan metode bergilir, Gemini 3.1 Flash Lite, tanpa Search. Ini uji sintetis satu kali. Suara pengguna nyata, kebisingan, dan kapasitas banyak pengguna belum diuji.

| Metode | Akurasi | Macro F1 biner | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rerata | Median |
|---|---:|---:|---:|---:|---:|---:|---:|
| Aturan | 65% | 0,561 | 4/17 | 1/23 | 0 | 0,54 ms | 0,39 ms |
| Naive Gemini | 90% | 0,899 | 16/17 | 3/23 | 153,80 | 6,59 dtk | 1,38 dtk |
| Veriwa sebelumnya | 92,5% | 0,924 | 16/17 | 2/23 | 209,58 | 5,73 dtk | 1,61 dtk |
| Veriwa lokal | 92,5% | 0,924 | 16/17 | 2/23 | 166,08 | 5,03 dtk | 2,97 dtk |

- **Teks** — Veriwa 60,42 token dan 4,76 detik dibanding naive 68,54 dan 7,70 detik. Akurasi 22/24 vs 21/24. Dua larangan diputuskan tanpa Gemini oleh classifier, lima pesan lain oleh aturan.
- **Audio** — Veriwa 324,56 token dan 5,44 detik dibanding naive 281,69 dan 4,92 detik. Keduanya benar 15/16. Lima transkrip cukup untuk dikirim sebagai teks. Sebelas lainnya tetap mengirim audio. Pada L-03, konflik dua keputusan memicu pemeriksaan ketiga, total 1.492 token dibanding 302 untuk naive. Selisih kasus ini saja melebihi selisih token seluruh uji. Prioritas berikutnya adalah mengurangi pengiriman ulang audio saat konflik sambil mempertahankan verifikasi.
- **Ketidakpastian** — rata-rata token turun 20,8% dari versi lama, masih 8,0% di atas naive. Bootstrap berpasangan 10.000 kali per kelompok memberi interval 95% untuk selisih terhadap naive sebesar −36,5 hingga +85,8 token, −5,84 hingga +2,67 detik, dan −0,124 hingga +0,177 macro F1. Semua mencakup nol.
- **Jaringan** — waktu meliputi pemrosesan lokal dan percobaan ulang internal, di luar jeda kuota, startup worker (4,18 detik pertama), dan percobaan yang berhenti sebelum checkpoint. Token dihitung dari respons yang diterima. Setelah mengecualikan kasus dengan status selain 200 di salah satu metode atau penghentian proses (L-03, L-32, L-35), tersisa 28 kasus identik. Veriwa lokal 154,8 token dan 3,04 detik, naive 181,8 dan 3,19, versi lama 217,0 dan 2,08. Subset ini mengeluarkan L-03 dan lebih banyak teks daripada audio, sehingga hanya analisis sensitivitas.

## Keamanan dan perubahan setelah pengujian

Kedua versi Veriwa keliru memperingatkan pada edukasi L-29 dan larangan lisan L-09, serta melewatkan manipulasi instruksi L-32. Naive melewatkan pengalihan uang L-08. Veriwa mempertahankan 1/1 batas aturan yang ditandai untuk pengujian, tetapi gagal 1/2 kasus injeksi. Tidak ada kasus hard block di set ini.

Perbaikan 1a0e22f menambahkan deteksi pemaksaan hasil sebelum Gemini. Uji terpisah melalui pipeline live memberi peringatan skor 55 tanpa token pada L-32 dan satu variasi baru. Contoh edukasi berkutip tetap aman (skor 10, 69 token). Angka tabel tetap dari uji pertama. Perbaikan ini dan pemisahan opsi Whisper belum diuji ulang pada 40 kasus independen lain.

## Cara kerja dan batasannya

- `LOCAL_ROUTING=true` mengaktifkan jalur lokal di mode live. Model regresi logistik memakai kata dan trigram karakter dari 325 teks lama. Skor ekstrem (≤0,05 atau ≥0,95) dan cakupan fitur ≥80% masih harus cocok dengan pola tindakan. Hanya larangan atau penolakan utuh yang dapat dinilai aman secara lokal. Skor ini bukan probabilitas terkalibrasi. Data lama yang masuk pelatihan tidak lagi sah sebagai uji independen.
- Pesan berkutip, domain terdeteksi, sinyal teknis berbobot, dependensi terganggu, dan indikasi klaim publik melewati jalur biasa. Batas bawah risiko dari aturan tetap berlaku.
- Whisper Small multilingual CPU int8 membaca Ogg Opus 1–30 detik hingga 1 MiB di memori. Audio tidak pernah dinyatakan aman oleh model lokal saja. Permintaan berisiko kuat tanpa caption dapat memicu peringatan lokal. Transkrip yang lolos pemeriksaan kualitas dan tidak memuat penanda sensitif atau negasi dikirim sebagai teks bersama caption setelah penyamaran PII. Salah transkripsi tetap bisa menghilangkan negasi atau ancaman. Penyaringan PII juga tidak menjamin semua data pribadi hilang.
- Jika worker sibuk, gagal, transkrip meragukan, atau format tidak didukung, Gemini dapat menerima **audio asli**. Mode ini tetap memakai cloud. Worker tidak menyimpan transkrip atau menerima kunci API. Peladen memulai worker saat audio pertama diproses.

## Reproduksi di Windows

Untuk mengulang persis kode pengujian awal, gunakan commit 59da151 di direktori terpisah. Dari root repo dengan Node 22+, pnpm dan Python 3.12. Gunakan kunci API dari `.env` untuk evaluasi live. Bobot teks tersedia di repo. `pnpm train:local` melatih ulang dari korpus lama.

```powershell
pnpm install --frozen-lockfile
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r local/requirements.txt
.venv\Scripts\python.exe local/download.py
$env:APP_MODE="live"
$env:GEMINI_TIMEOUT_MS="30000"
pnpm eval:holdout --local
pnpm report:holdout --local --from-run
```

Runner mengaktifkan mode lokal hanya untuk kandidat. Gunakan `--resume` jika evaluasi terputus. Untuk menghitung ulang dari [prediksi](../data/eval/local/predictions.jsonl) tanpa API, cukup jalankan `pnpm report:holdout --local`. Lihat [protokol](../data/eval/local/protocol.json) dan [hasil lengkap](../data/eval/local/results.json).
