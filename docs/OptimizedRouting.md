# Uji routing berbasis risiko

Versi `13b5cac` tersedia melalui `OPTIMIZED_ROUTING=true` dalam mode live. Default tetap menggunakan versi sebelumnya sampai akurasi, keamanan, token, dan latensi terukur. [Hasil sementara 52 pesan](EfficiencyEvaluation.md) berasal dari eksperimen lama.

## Perubahan

- Pesan sederhana meminta tiga nilai berupa skor, keyakinan dan kode. Kode menentukan kategori dan alasan lokal tanpa menyalin isi pesan.
- Format alternatif yang lengkap seperti objek dengan kunci s, c, k atau JSON berpagar dapat dipulihkan lokal. Nilai yang hilang, kunci ganda, skor di luar batas atau kategori asing tidak diterka. Keluaran ringkas yang gagal validasi, bertentangan, dekat ambang atau kurang meyakinkan menjalani pemeriksaan kontekstual. Jika masih ambigu, analisis lengkap tetap tersedia.
- Lampiran berbahaya dan peringatan wajib tetap ditangani aturan. Gambar, audio, kutipan, domain, indikator teknis berbobot, istilah sensitif dan dependensi yang bermasalah memakai jalur kontekstual. Tidak ada aturan yang menganggap pesan aman hanya karena tanpa indikator. Blokir model menghentikan percobaan lanjutan.
- Peristiwa `gemini_decision` memuat tahap, nomor percobaan, status HTTP, waktu permintaan dalam ms dan token jika tersedia, atau kode alasan. Tanpa pesan mentah atau keluaran model. Dalam prediksi uji, hitung objek bertanda `stage` di `events` untuk jumlah panggilan. Pisahkan percobaan jaringan berulang dari pemeriksaan ulang semantik. Waktu API tidak mencakup jeda kuota yang disengaja.

## Reproduksi

Dengan kunci Gemini dan Safe Browsing lokal, jalankan `pnpm run eval:optimized`. Perintah ini memakai API asli dan dapat menghabiskan kuota. Kedua eksperimen menggunakan Gemini 3.1 Flash Lite tanpa Search sesuai protokol lama.

1. Lanjutkan checkpoint `live_report.efficiency.jsonl`. Pada instalasi baru, mulai dari prediksi parsial yang tersimpan. Buat laporan lengkap setelah empat metode selesai pada semua 70 pesan.
2. Jalankan kembali aturan, naive Gemini dan versi baru pada pesan yang sama dengan urutan bergantian. Hasil masuk ke `data/eval/efficiency/predictions.optimized.jsonl` dan `results.optimized.json`. Checkpoint baru memakai nama dan sidik data berbeda.
3. Jika kuota habis, perintah berhenti. Jalankan perintah yang sama untuk melanjutkan. Setelah laporan tersedia, `pnpm run report:holdout --optimized` menghitung ulang tanpa API.

Periksa kesalahan per kasus, recall, alarm palsu, Macro-F1, blokir, batas risiko dan serangan manipulasi. Bandingkan rerata token dan waktu dengan naive Gemini yang diukur bersamaan, termasuk interval bootstrap, median dan p95. Target awal maksimal 130 token per pesan, akurasi minimal setara default, recall minimal setara naive serta semua blokir dan batas risiko terjaga. Perbandingan terhadap default lintas sesi rentan variasi jaringan. Dataset ini sudah dipakai untuk diagnosis, sehingga perlu set baru sebelum menyimpulkan generalisasi.
