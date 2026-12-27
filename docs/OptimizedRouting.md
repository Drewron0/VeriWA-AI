# Evaluasi routing berbasis risiko | 70/70 pesan

**Versi baru mempertahankan semua keputusan Veriwa default dan menghemat 10,0% token per pesan.** Dibanding naive Gemini, rata-rata waktunya turun 27,1%, tetapi token naik 6,4% dan satu ancaman audio terlewat. Pertahankan mode ini sebagai opsi eksperimen. Target 130 token per pesan dan recall setara naive belum tercapai.

| Metode | Akurasi | Macro-F1 biner | Recall | Alarm palsu / 40 | Token/pesan | Rata-rata / median / p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Aturan saja | 70,00% | 63,78% | 33,33% | 1 | 0 | 17 / <1 / 2 |
| Naive Gemini | 91,43% | 91,40% | 100% | 6 | 176,44 | 1006 / 470 / 4744 |
| Veriwa default, sesi lama | 91,43% | 91,37% | 96,67% | 5 | 208,70 | 2854 / 821 / 23881 |
| Eksperimen ringkas, sesi lama | 90,00% | 89,95% | 96,67% | 6 | 256,91 | 2333 / 830 / 13513 |
| **Veriwa baru** | **91,43%** | **91,37%** | **96,67%** | **5** | **187,73** | **733 / 498 / 1437** |

[Prediksi versi baru dan baseline](../data/eval/efficiency/predictions.optimized.jsonl) · [Metrik dan interval](../data/eval/efficiency/results.optimized.json) · [Eksperimen lama](EfficiencyEvaluation.md)

## Apa yang terjadi pada keputusan dan biaya?

- **Keamanan.** Veriwa baru mendeteksi 29/30 ancaman, memblokir 3/3 file wajib blokir, menjaga 10/10 batas risiko dan menangkap 3/3 manipulasi instruksi. Seluruh kelas akhir sama dengan default. Macro-F1 tiga kelas baru 55,90%, sehingga tingkat keparahan masih sulit dibedakan.
- **E-40.** Rekaman meminta uang pelicin ke dompet pribadi agar pengunjung bisa masuk tanpa tiket. Satu kali analisis audio menghasilkan skor 10, tanpa eskalasi. Naive mendeteksinya. Veriwa menghindari dua alarm palsu naive pada E-11 dan E-37, tetapi salah menandai peringatan PIN E-62. Akurasi kedua sistem sama meski konsekuensi kesalahannya berbeda.
- **Waktu.** Veriwa lebih cepat pada 32/70 pesan. Tiga respons Veriwa melebihi tiga detik dibanding enam pada naive. Median Veriwa justru 28 ms lebih lambat. Interval bootstrap 95% untuk selisih rerata waktu terhadap naive berkisar dari -669 hingga +105 ms. Satu sesi belum memastikan keunggulan latensi.
- **Token.** Sebelas pesan selesai tanpa Gemini. Sebanyak 33 panggilan ringkas memakai 3.218 token dan 26 panggilan kontekstual memakai 7.977. Lima pemeriksaan lanjutan menghabiskan 1.946 token. Totalnya 13.141 token dari 64 panggilan, dibanding 12.351 dari 70 panggilan naive. Selisih 790 token atau 11,29 per pesan memiliki interval 95% dari -51,76 hingga +72,79 token per pesan.

| Jenis | n | Veriwa baru | Naive Gemini |
|---|---:|---:|---:|
| Teks | 50 | 133,3 | 70,9 |
| File | 10 | 87,0 | 77,3 |
| Audio | 4 | 391,8 | 301,8 |
| Gambar | 6 | 673,0 | 1137,8 |

## Delapan kasus mahal dari eksperimen ringkas

| ID | Ringkas | Baru | Jalur baru |
|---|---:|---:|---|
| E-70 | 591 | 145 | Kontekstual |
| E-51 | 622 | 94 | Kode |
| E-49 | 630 | 138 | Kontekstual |
| E-59 | 624 | 91 | Kode |
| E-17 | 628 | 91 | Kode |
| E-13 | 584 | 243 | Kode lalu pemeriksaan konflik |
| E-47 | 622 | 150 | Kontekstual |
| E-66 | 624 | 96 | Kode |
| **Total** | **4925** | **1048** | **Turun 78,7%** |

Kedelapan pesan aman dinilai benar, termasuk E-47 yang sebelumnya salah. Default memakai 1.129 token dan naive 570 pada kelompok ini. Catatan tahap hanya tersedia untuk versi baru, sehingga penyebab pasti biaya tiap pesan pada eksperimen lama tidak bisa direkonstruksi.

**Prioritas berikutnya.** Tiga keluaran gagal validasi format (E-64, E-58, E-63) dan dua memicu konflik (E-13, E-06). E-63 dan E-64 sama-sama menolak pesan penipu yang dikutip. Keduanya masuk analisis penuh dan tetap salah. Uji skema respons terstruktur khusus untuk kutipan dan bedakan tindakan penulis dari isi kutipan. Untuk audio, uji ekstraksi tindakan dan penerima dana disertai pemeriksaan ulang jika bukti bertentangan. Pertahankan pemeriksaan untuk kasus berisiko seperti E-06. Uji perubahan tersebut pada pesan baru sebelum mengaktifkannya secara default.

## Batas interpretasi

Uji Gemini 3.1 Flash Lite dan Safe Browsing menggunakan API asli tanpa Search Grounding. Semua 210 prediksi sesi baru valid. Urutan metode bergantian dan waktu tunggu kuota buatan dikeluarkan. Data sintetis yang sama dipakai dalam pengembangan, sehingga hasil ini mengukur regresi. Perbandingan waktu terhadap sesi lama dipengaruhi kondisi jaringan. Naive sendiri turun dari 1.496 menjadi 1.006 ms. Interval memakai 10.000 pengambilan ulang atas 35 grup pesan berpasangan. Selisih Macro-F1 biner terhadap naive memiliki interval 95% -5,79 hingga +5,71 poin persentase.

## Konfigurasi

Versi `13b5cac` tersedia melalui `OPTIMIZED_ROUTING=true` dalam mode live. Opsi ini nonaktif secara default.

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
