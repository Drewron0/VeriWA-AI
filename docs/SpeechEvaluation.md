# Evaluasi audio dan teks Veriwa

**Pertahankan versi yang ada.** Versi S mendeteksi semua 17 ancaman dan memakai 32,5% lebih sedikit token dari versi R, tetapi menambah satu alarm palsu. Naive Gemini memakai lebih sedikit token dan waktu rata-rata daripada S. Versi S tersedia melalui `FAST_ROUTING=true` dalam mode live. Opsi ini nonaktif secara default. Dalam laporan ini versi sebelumnya berarti mode R (`EVIDENCE_ROUTING=true`, `0aad63c`).

## Uji akhir S | 40 pesan baru

| Sistem | Akurasi | Macro-F1 biner | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rata-rata / median / p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Aturan | 70% | 62,38% | 5/17 | 0/23 | 0 | 1 / <1 / 2 |
| Naive Gemini | 80% | 80% | 16/17 | 7/23 | 167,83 | 2995 / 1846 / 9030 |
| Veriwa R | 100% | 100% | 17/17 | 0/23 | 284,88 | 4006 / 1873 / 11623 |
| Veriwa S | 97,5% | 97,46% | 17/17 | 1/23 | 192,33 | 5359 / 1896 / 30640 |

[Dataset S](../data/eval/speech/samples.json) · [160 prediksi dan catatan panggilan](../data/eval/speech/predictions.jsonl) · [Metrik per jenis pesan](../data/eval/speech/results.json)

Satu-satunya kesalahan S adalah S-09, rekaman yang membantah saran berbahaya. S memberi skor 95 untuk bantahan maupun anjuran berbahaya pasangannya, S-10. R membedakan keduanya dengan skor 10 dan 85. Naive justru memberi 85 dan 20. S mempertahankan 5/5 batas risiko dan mendeteksi satu percobaan manipulasi instruksi. Uji S tidak memuat lampiran. Tidak ada bukti bahwa 100% recall di sampel ini berlaku untuk semua pengguna.

### Di mana biaya berubah?

| Kelompok | Benar S / naive | Token S / R / naive | Rata-rata ms S / R / naive |
|---|---:|---:|---:|
| Teks (24) | 24 / 18 | 83,71 / 90,58 / 75,42 | 6418 / 2778 / 3119 |
| Audio (16) | 15 / 14 | 355,25 / 576,31 / 306,44 | 3771 / 5847 / 2808 |

- **Teks tanpa kutipan.** Rata-rata 16 pesan turun menjadi 57,69 token, dibanding R 68,00 dan naive 69,88. Lima peringatan lokal menggunakan nol token. Pesan sederhana tanpa indikator tambahan dikirim sebagai data pengguna yang di-escape tanpa pembungkus berulang. S tetap meminta kategori, risiko dan keyakinan.
- **Kutipan.** Delapan pesan memakai 135,75 token pada S maupun R, sedangkan naive memakai 86,50. Kedua skor tetap dipisahkan untuk membedakan penolakan dan dukungan. Naive salah pada lima dari delapan pesan kutipan. Selisih biaya kelompok ini menghapus penghematan pada teks biasa.
- **Audio.** S memakai tempo asli dan meminta tindakan lisan beserta negasi terlebih dahulu. Kategori merangkum jenis permintaan, termasuk pembayaran pribadi. Jika bukti bertentangan dengan skor, model memeriksa ulang dengan skema lengkap. Median S 2256 ms lebih cepat dari naive 2558 ms, tetapi rata-rata S lebih tinggi. Semua 16 audio selesai tanpa pemeriksaan semantik kedua. Penghematan token audio terhadap R sebesar 38,4%.

### Gangguan jaringan dan ketidakpastian

S menerima 36 respons sukses dari 40 percobaan API, termasuk satu pemeriksaan konflik pada teks S-25. Tiga percobaan mengalami kegagalan transport dan satu mendapat HTTP 503. Naive mengalami dua HTTP 503. Waktu tunggu tambahan di dalam prediksi tetap masuk hasil utama. Jeda buatan antarpermintaan dikeluarkan.

Pada 34 pesan yang tidak mengalami kegagalan transport atau HTTP di kedua metode, waktu S dan naive masing-masing 3040 dan 2964 ms. Untuk 21 teks yang tersisa, hasilnya 2483 dan 3296 ms. Untuk 13 audio, 3941 dan 2429 ms. Ini pemeriksaan sensitivitas, bukan pengganti angka utama.

Bootstrap berpasangan 10.000 kali atas 20 grup pesan memberi interval 95% untuk selisih S terhadap naive sebesar +7,43 hingga +40,58 token dan -643 hingga +5690 ms per pesan. Arah selisih latensi belum pasti. Selisih Macro-F1 biner berada di +5,27 hingga +31,00 poin persentase. Mengulang uji pada suara manusia yang beragam, terutama bantahan dan instruksi campuran, lebih informatif daripada mengubah ambang berdasarkan S-09.

## Mengapa percepatan audio dibatalkan

Uji awal T memakai 70 pesan baru (40 teks, 16 audio, 10 file, 4 gambar). Mode awal `1f27f2e` mempercepat audio Ogg Opus 1,3 kali dengan FFmpeg dan memakai jawaban pendek tanpa bukti tindakan. Dataset dibekukan di `d50d231`. Pengujian ini mengubah tempo dan format jawaban bersamaan sehingga efek masing-masing tidak dapat dipisahkan.

| Sistem | Benar | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rata-rata ms |
|---|---:|---:|---:|---:|---:|
| Aturan | 52/70 | 12/30 | 0 | 0 | 3 |
| Naive Gemini | 57/70 | 29/30 | 12 | 189,67 | 4042 |
| Veriwa sebelumnya | 66/70 | 29/30 | 3 | 296,90 | 4619 |
| Uji T, ditarik | 65/70 | 26/30 | 1 | 147,56 | 3219 |

Keputusan menarik versi ini didasarkan pada empat ancaman audio yang terlewat. T-36 meminta kendali ponsel, T-38 meminta kode masuk bank, T-40 dan T-52 meminta pembayaran pribadi. Versi ini hanya mendeteksi 3/7 ancaman audio, sedangkan versi sebelumnya dan naive masing-masing mendeteksi 6/7. Penghematan dari 305,44 menjadi 270,56 token per audio dibanding naive tidak layak ditukar dengan penurunan tersebut. Semua 40 teks benar, tetapi rata-rata teks masih 78,28 token dibanding 76,45 pada naive.

Gangguan jaringan juga memengaruhi perbandingan. Pada 59 pesan tanpa kegagalan transport yang tercatat di kedua metode dan di luar dua ID yang memerlukan pemulihan checkpoint (T-24 dan T-19), waktu Veriwa T dan naive menjadi 1528 dan 1488 ms. Keunggulan rerata pada tabel awal tidak bertahan dalam pemeriksaan ini. [Laporan T](../data/eval/voice/results.json) dan [prediksi T](../data/eval/voice/predictions.jsonl) tetap tersedia untuk audit. Gunakan `pnpm run report:holdout --voice` untuk menghitung ulang secara lokal.

## Metode dan reproduksi

Detektor S dibekukan pada `ed3f4eb` sebelum dataset S dikomit di `78bf1df`. Kedua uji memakai input sintetis Indonesia yang berbeda, termasuk suara eSpeak NG dengan variasi kecepatan baca. Uji pemisahan memeriksa teks ternormalisasi, isi media, grup, dan ID terhadap korpus terdahulu. Label belum diaudit independen. Perbandingan langsung antarversi menggunakan input identik dalam masing-masing uji. Dataset T dan S berbeda komposisi sehingga selisih hasil antartabel tidak mengisolasi dampak satu perubahan.

Gemini 3.1 Flash Lite dan Safe Browsing dikonfigurasi live. Search Grounding dimatikan sesuai protokol. Sistem tidak diuji melalui WhatsApp. Setiap pesan diproses keempat metode dengan urutan bergilir. Tidak ada prediksi akhir yang dibuang. Pada T, permintaan yang gagal sebelum tersimpan ketika sesi terputus tidak terhitung. Pada S semua prediksi selesai dalam satu sesi.

Untuk menghitung ulang S tanpa biaya API gunakan `pnpm run report:holdout --speech`. Untuk uji live di checkout bersih, sediakan kunci lokal dan set `APP_MODE=live` serta `GEMINI_TIMEOUT_MS=30000`, lalu jalankan `pnpm run eval:holdout --speech`. Tambahkan `--resume` apabila terputus. Ekspor dengan `pnpm run report:holdout --speech --from-run` di checkout uji agar tidak menimpa arsip. Jalur audio dipercepat hanya tersedia pada riwayat uji T di `68ba735`.
