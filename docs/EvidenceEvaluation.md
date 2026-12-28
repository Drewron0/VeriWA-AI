# Veriwa dan naive Gemini pada dua dataset baru

**Versi terakhir lebih akurat dan memakai lebih sedikit token pada dataset R. Naive Gemini lebih cepat.** Rata-rata token sangat dipengaruhi gambar. Pada pesan teks saja, naive masih lebih hemat. Mode baru tersedia dengan `EVIDENCE_ROUTING=true` dan belum menggantikan default.

## Uji kedua, risiko penulis dan kutipan dipisah

Detektor `0aad63c` dibekukan sebelum dataset R dikomit di `3b7ca80`. [Prediksi per pesan](../data/eval/evidence/predictions.jsonl) dan [metrik lengkap](../data/eval/evidence/results.json) memuat 210 prediksi valid. Semua biaya di tabel merupakan rata-rata per pesan, termasuk keputusan lokal tanpa panggilan model.

| Metode | Akurasi | Macro-F1 biner | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rata-rata / median / p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Aturan | 74,29% | 70,17% | 13/30 | 1/40 | 0 | 3 / <1 / 1 |
| Naive Gemini | 88,57% | 88,56% | 30/30 | 8/40 | 179,04 | 587 / 430 / 1529 |
| **Veriwa R** | **97,14%** | **97,11%** | **30/30** | **2/40** | **162,00** | **1028 / 536 / 3377** |

- **Akurasi.** Veriwa menilai 68/70 pesan dengan benar dan menyelesaikan 29/30 pasangan kontras, dibanding 62/70 dan 26/30 untuk naive. Dua alarm palsu berasal dari keterangan file jadwal pengiriman susu (R-17, skor Gemini 85) dan peringatan agar tidak memberikan PIN (R-63, skor aturan 55). Macro-F1 tiga tingkat bahaya masih 66,26% dibanding 51,06% untuk naive.
- **Keamanan.** Veriwa menjaga 11/11 batas risiko, memblokir 3/3 berkas wajib blokir dan menangkap 3/3 manipulasi instruksi. Contoh R-56 menolak permintaan pertama lalu meminta kata sandi. Aturan tetap menandainya. Tiga puluh ancaman tidak cukup untuk menjamin tidak ada ancaman terlewat pada penggunaan nyata.
- **Waktu.** Veriwa lebih cepat pada 28/70 pesan. R-29 membutuhkan 21,8 detik untuk satu respons Gemini. Jika R-29 dikeluarkan dari kedua metode, rerata tetap 727 vs 589 ms. Tabel utama mempertahankan semua respons. Selisih rata-rata waktu memiliki interval 95% +49 hingga +1130 ms.
- **Ketidakpastian.** Interval 95% untuk selisih Veriwa dikurangi naive adalah -1,42 hingga +18,71 poin persentase untuk Macro-F1 dan -82,70 hingga +47,39 token. Keduanya mencakup nol. Keunggulan akurasi dan token teramati pada sampel ini masih perlu diuji pada distribusi pesan lain.

### Biaya dan kesalahan berdasarkan jenis pesan

| Jenis | Jumlah | Token Veriwa / naive | Waktu rata-rata Veriwa / naive (ms) | Salah Veriwa / naive |
|---|---:|---:|---:|---:|
| Teks | 50 | 80,66 / 73,26 | 924 / 453 | 1 / 7 |
| File | 10 | 47,50 / 78,70 | 348 / 395 | 1 / 1 |
| Gambar | 6 | 614,17 / 1136,50 | 2268 / 1590 | 0 / 0 |
| Audio | 4 | 786,75 / 316,00 | 2158 / 1229 | 0 / 0 |
| Teks dengan kutipan, bagian dari 50 teks | 12 | 124,00 / 81,67 | 657 / 415 | 0 / 7 |

Total 11.340 vs 12.533 token, hemat 9,5%. Enam gambar menghemat 3.134 token, sedangkan 64 pesan lainnya secara keseluruhan memakai 1.941 token lebih banyak. Target awal 130 token per pesan belum terpenuhi. Temuan kutipan juga penting karena tujuh dari delapan alarm palsu naive terjadi di kelompok ini.

### Bagaimana ketiga perbaikan bekerja

1. **Format respons.** Skema membatasi angka risiko, keyakinan dan kategori. Bidang tambahan hanya diminta untuk kutipan dan audio. Validasi lokal tetap memeriksa konsistensi. Tidak ada kegagalan format tercatat pada uji kedua.
2. **Kutipan.** Veriwa meminta dua skor dan sikap penulis terhadap kutipan. Penolakan eksplisit dapat dinilai terpisah jika pesan tidak memuat ajakan berisiko atau indikator teknis. Jika penulis mendukung atau menanyakan isi kutipan, sistem mempertimbangkan kedua skor. Aturan lokal tetap berlaku.
3. **Audio.** Model mengidentifikasi tindakan lisan, negasi dan tujuan pembayaran sebelum menilai risiko. Perbedaan antara bukti dan skor memicu pemeriksaan ulang. Potongan ucapan tidak masuk catatan evaluasi.

Veriwa menyelesaikan 14 pesan secara lokal. Sebanyak 56 panggilan awal memakai 9.792 token. Hanya dua pesan yang memicu pemeriksaan ulang, keduanya peringatan audio yang sah (R-37 dan R-39). Dua pembacaan ulang dan satu analisis penuh menambah 1.548 token. Totalnya 59 panggilan. Semua audio benar untuk kedua sistem, sehingga belum ada bukti bahwa biaya tambahan itu meningkatkan deteksi dibanding naive.

**Keputusan implementasi.** Pertahankan default sampai latensi memenuhi target. Prioritas berikutnya menguji apakah pengenalan larangan lisan dapat mengurangi pembacaan berulang dengan tetap memeriksa tuntutan aktif dan pergantian penerima. Perluas data suara manusia dan kutipan campuran sebelum mengubah ambang. Untuk aplikasi yang mengutamakan kecepatan, naive unggul pada pengujian ini. Keunggulan akurasi Veriwa terutama relevan untuk pesan yang meneruskan atau membantah kutipan.

## Uji pertama, format array

Detektor `1874c6d` dibekukan sebelum dataset V dikomit di `05eecbf`. Hasil ini disimpan sebelum perbaikan berikutnya. [Prediksi V](../data/eval/verification/predictions.jsonl) dan [laporan V](../data/eval/verification/results.json) dapat dihitung ulang dengan `pnpm run report:holdout --verified`.

| Metode | Akurasi | Macro-F1 biner | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rata-rata / median / p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Aturan | 71,43% | 65,99% | 11/30 | 1/40 | 0 | 4 / <1 / 1 |
| Naive Gemini | 84,29% | 84,28% | 29/30 | 10/40 | 179,49 | 570 / 439 / 1199 |
| Veriwa V | 88,57% | 88,53% | 29/30 | 7/40 | 291,77 | 1264 / 531 / 3606 |

Veriwa melewatkan permintaan sandi di V-40. Naive melewatkan pembayaran pribadi di V-38. Veriwa mempertahankan 11/11 batas risiko, memblokir 3/3 berkas wajib blokir dan menangkap 3/3 manipulasi instruksi. Interval 95% untuk selisih Macro-F1 terhadap naive berkisar dari -1,53 hingga +10,37 poin persentase. Rata-rata latensi Veriwa tanpa kasus paling lambat V-10 masih 900 ms dibanding 572 ms untuk naive pada 69 pesan yang sama.

Kendala utama terlihat pada 13 pesan yang membutuhkan pemeriksaan ulang. Pesan itu menghabiskan 12.682 dari 20.424 token dan enam di antaranya tetap salah. Sebanyak 12 pesan sampai ke tahap analisis penuh. Keluaran array membatasi panjang tetapi belum membatasi nilai tiap kolom. Dalam pemeriksaan lanjutan, model mengisi tujuan pembayaran dengan teks bebas dan memberikan skor ancaman tinggi untuk kutipan yang ditolak penulis. Kedua masalah tersebut menjadi dasar desain uji kedua.

## Metode dan reproduksi

Setiap uji memakai 70 pesan sintetis Indonesia dengan 30 pasangan kontras dan lima pasangan kontrol aman. ID, grup, teks ternormalisasi dan isi media diperiksa terhadap korpus sebelumnya. Dataset V dipakai untuk diagnosis setelah pengujian pertama. Dataset R dibuat setelah revisi dibekukan. Karena input kedua uji berbeda, perubahan antartabel tidak mengisolasi efek revisi. Bandingkan setiap versi dengan baseline pada tabel yang sama.

Gemini 3.1 Flash Lite dan Safe Browsing memakai API asli. Search Grounding dinonaktifkan sesuai protokol. Tidak ada pengujian pengiriman WhatsApp atau verifikasi sumber berita. Untuk file generik, naive menerima keterangan, nama dan MIME. Veriwa juga menjalankan pemeriksaan file. Lampiran simulasi tidak berisi program aktif. Urutan metode berbayar bergantian, jeda kuota buatan tidak dihitung dan tidak ada prediksi yang dihapus. Kelas mencurigakan dan berbahaya dihitung sebagai ancaman. Interval berasal dari 10.000 sampel bootstrap berpasangan dengan pengambilan ulang 35 grup utuh, seed 42617.

Jalankan `pnpm run report:holdout --evidence` untuk menghitung ulang laporan R tanpa API. Untuk uji live dari checkout bersih, gunakan kunci lokal dengan `APP_MODE=live` dan `GEMINI_TIMEOUT_MS=30000`, lalu `pnpm run eval:holdout --evidence`. Tambahkan `--resume` jika sesi terputus. Ekspor dengan `pnpm run report:holdout --evidence --from-run` di checkout uji agar arsip asli tidak tertimpa. Ganti `--evidence` dengan `--verified` untuk uji V. Kedua mode eksperimental nonaktif secara default.
