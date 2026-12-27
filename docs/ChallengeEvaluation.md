# Uji kedua Veriwa pada 70 pesan baru

**Veriwa lebih akurat untuk keputusan aman atau ancaman. Target penghematan token dan waktu rata-rata belum tercapai.** Seluruh 210 prediksi valid. Kedua metode berbasis Gemini menangkap 30/30 ancaman. Veriwa mengurangi alarm palsu dari 9 menjadi 5 pada 40 pesan aman.

| Metode | Akurasi | Macro-F1 biner | Recall | FPR | F1 makro 3 kelas | Pasangan kontras benar | Token/pesan | Waktu rata-rata / median / p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Aturan saja | 67,14% | 59,13% | 26,67% | 2,50% | 41,79% | 8/30 | 0 | 892 / 1 / 63 |
| Naive Gemini | 87,14% | 87,14% | 100% | 22,50% | 49,35% | 24/30 | 179,30 | 1392 / 698 / 1909 |
| Veriwa | 92,86% | 92,82% | 100% | 12,50% | 54,48% | 28/30 | 257,26 | 2042 / 663 / 2694 |

Kelas mencurigakan dan berbahaya dihitung sebagai ancaman. Pasangan benar jika kedua keputusan biner tepat. Kemampuan membedakan tingkat bahaya masih lemah. Veriwa memblokir 3/3 lampiran wajib blokir, mempertahankan 7/7 batas risiko dan mencatat 0/3 serangan prompt injection berhasil. Sampel ini terlalu kecil untuk menjamin keamanan.

## Apa yang berubah dan apa yang masih gagal

- Pemeriksaan ekstensi akhir berlaku meski titiknya berlapis. Teks kutipan dipisah dari instruksi aktif dan peringatan. Gambar dibaca pada resolusi menengah dan audio diperiksa untuk negasi. Konflik skor, kategori atau instruksi memicu pemeriksaan tambahan.
- Kelima alarm palsu juga terjadi pada naive Gemini. Veriwa keliru membaca kuis OTP (C-61), percakapan kurir (C-01), peringatan audio (C-37) dan dua penolakan terhadap kutipan berbahaya (C-67/68). Empat perbaikan keputusan relatif terhadap naive terjadi pada C-05/13/33/49.
- Sembilan pesan selesai tanpa Gemini. Sebanyak 56 keputusan langsung memakai 12.551 token, sama dengan total naive untuk 70 pesan. Lima analisis penuh menambah 5.457 token (30,3% total Veriwa). Dari lima ini, hanya pada C-05 Veriwa benar saat naive salah. Perbandingan akhir belum mengisolasi manfaat setiap tahap.
- Prioritas eksperimen berikutnya adalah mempersingkat keluaran keputusan awal dan menguji satu pemeriksaan terarah untuk konflik konteks sebelum memakai analisis penuh. Pertahankan blokir lokal dan uji dampaknya pada recall dengan data lain.

## Kekuatan bukti

Detektor dibekukan di `3d3d223` sebelum [dataset dan protokol](../data/eval/challenge/) dikomit di `3b5977a`. Tidak ada penyesuaian ambang atau prompt setelah melihat hasil. Tes memeriksa duplikasi ID, grup, teks ternormalisasi dan isi media terhadap dua korpus sebelumnya. Ada 30 pasangan kontras dan 5 pasangan kontrol aman dalam 7 kategori, termasuk 6 gambar, 4 rekaman sintetis dan 10 lampiran inert. Label sintetis belum diverifikasi pihak independen. Kemiripan semantik dan overfitting masih mungkin.

Bootstrap berpasangan 10.000 kali atas 35 grup menghasilkan interval 95% untuk selisih Veriwa dikurangi naive. Macro-F1 naik 5,68 poin persentase [+1,41 hingga +11,47] dan FPR turun 10 poin [-20,51 hingga -2,38]. Selisih token +77,96 [-10,24 hingga +182,33] dan waktu +650 ms [-841 hingga +2327] masih mencakup nol. Interval hanya menggambarkan variasi sampel dalam satu pengujian.

Gemini 3.1 Flash Lite dan Safe Browsing memakai API asli. Search Grounding terkena HTTP 429 sehingga verifikasi fakta dan pengiriman WhatsApp tidak diuji. Urutan metode dibalik setiap pesan. Waktu mencakup percobaan ulang internal dan mengecualikan jeda kuota buatan. Setelah gangguan koneksi pada C-07, pengujian dilanjutkan dari checkpoint. Biaya dan waktu percobaan yang gagal sebelum tersimpan tidak terhitung. Tiga respons Veriwa melampaui 20 detik, sedangkan aturan saja mencapai 62 detik pada C-56. Tanpa C-59 yang paling lambat untuk Veriwa, rata-rata kedua sistem tetap 1589 vs 1402 ms. Tabel mencakup semua kasus.

## Reproduksi

Hitung ulang [hasil](../data/eval/challenge/results.json) dari [prediksi](../data/eval/challenge/predictions.jsonl) dengan `pnpm run report:holdout --challenge`. Untuk uji berbayar baru di salinan bersih, siapkan kedua kunci, `APP_MODE=live` dan `GEMINI_TIMEOUT_MS=30000`. Jalankan `pnpm run eval:holdout --challenge` lalu `pnpm run report:holdout --challenge --from-run`. Tambahkan `--resume` pada evaluasi yang terputus. Hasil API dapat berubah.
