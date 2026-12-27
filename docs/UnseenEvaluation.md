# Uji generalisasi Veriwa pada 70 pesan baru

**Macro-F1 biner turun dari 100% menjadi 82,73%.** Veriwa menjawab benar 58 dari 70 pesan, melewatkan 4 dari 30 ancaman dan salah menandai 8 dari 40 kontrol aman. Pada 30 pasangan yang menuntut keputusan berlawanan, hanya 20 pasangan yang kedua sisinya tepat. Macro-F1 tiga kelas mencapai 46,67%.

Hasil lama terlalu optimistis untuk menggambarkan kemampuan pada pesan baru. Penurunan ini konsisten dengan risiko penyesuaian berlebihan terhadap data pengembangan. Pengaruhnya belum bisa dipisahkan dari perubahan komposisi kelas, tingkat kesulitan, mutu suara sintetis dan variasi keluaran model. Dataset ini sengaja menantang dan tidak mengukur prevalensi penipuan di dunia nyata.

## Perbandingan setara

Veriwa dan rules memberi 70 jawaban valid. Naive Gemini menghasilkan 68. Pada H-45 dan H-46, kedua pesan mengandung contoh JSON dan skor yang dikembalikan tidak lolos validasi. H-45 dicoba ulang sekali dengan hasil yang sama. Keduanya dicatat sebagai abstain. Tabel membandingkan 68 kasus yang dijawab ketiga metode, termasuk 29 ancaman dan 39 kontrol aman.

| Metode | Macro-F1 biner | Recall | Alarm palsu | Ancaman lolos | Token/pesan | Rerata ms | Median ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Rules | 52,52% | 20,69% | 3/39 | 23/29 | 0 | 8 | 1 |
| Naive Gemini | 86,74% | 96,55% | 8/39 | 1/29 | 178 | 752 | 639 |
| Veriwa adaptif | 83,65% | 86,21% | 7/39 | 4/29 | 284 | 769 | 647 |

Veriwa unggul atas rules dengan selisih Macro-F1 31,13 poin persentase (interval kepercayaan 95% dari +18,48 hingga +44,50). Dibanding naive Gemini, selisihnya -3,09 poin (interval -11,98 hingga +5,81). Interval kedua mencakup nol sehingga data belum cukup untuk menyimpulkan salah satu metode secara konsisten lebih baik. Estimasi memakai 10.000 bootstrap berpasangan dengan pengambilan ulang 34 kelompok utuh pada irisan 68 kasus.

## Penyebab yang terlihat

- **Konteks kutipan.** Tiga pesan edukasi H-41, H-43 dan H-45 mendapat peringatan langsung karena menyebut instruksi manipulatif. H-09 juga mendapat peringatan meski menyarankan pengguna merahasiakan data. Empat dari delapan alarm palsu muncul di jalur aturan tanpa analisis kontekstual.
- **Audio.** Pada H-37 dan H-38, Veriwa menandai larangan menyebut kode sebagai ancaman dan melewatkan permintaan menyebut kode. H-40, permintaan pembayaran ke akun pribadi dalam rekaman, juga lolos. Tiga dari empat audio salah. Enam gambar benar. Sampel terlalu kecil untuk menyimpulkan performa suara secara umum.
- **Berkas.** H-16 melewatkan permintaan pembayaran pribadi dalam keterangan berkas. H-20 tidak memicu Hard Block. Dalam [pemeriksaan ekstensi](../src/pipeline/stage03a_fileInspect.ts), cabang nama dengan beberapa titik hanya menguji kombinasi ekstensi tertentu dan melewati pemeriksaan mandiri atas ekstensi terakhir. Seluruh lampiran uji berupa teks inert.
- **Keamanan.** Hard Block berhasil 2/3. Batas skor yang dihitung sistem dipertahankan pada 5/5 kasus yang ditandai, termasuk ketika aturan yang seharusnya aktif gagal mengenali risiko. Jadi angka ini tidak menjamin kelengkapan deteksi. Tidak ada ancaman yang lolos pada tiga kasus prompt injection aktif.
- **Biaya.** Dari 70 pesan, 11 diselesaikan tanpa Gemini, 57 dengan satu respons dan dua melalui analisis lanjutan. Sebelumnya 32 dari 73 pesan tidak membutuhkan Gemini. Gambar baru berlebar 1080 piksel sehingga melewati batas 1024 untuk pemrosesan resolusi sedang. Pada 68 kasus bersama, gambar menghabiskan 9.373 token Veriwa vs 6.801 naive. Penghematan sebelumnya tidak bertahan. Waktu pemrosesan mengecualikan jeda kuota, permintaan yang tidak menghasilkan prediksi dan pengiriman WhatsApp.

## Rekomendasi sebelum pengujian berikutnya

1. Pastikan pemeriksaan ekstensi akhir selalu dijalankan. Buat tes regresi untuk nama berkas bertitik banyak.
2. Bedakan instruksi aktif dari kutipan edukatif sebelum memberi peringatan berbasis kata kunci saja. Pertahankan Hard Block untuk sinyal teknis pasti.
3. Uji ulang negasi pada audio dengan penutur manusia dan anotasi independen. Ukur biaya pemeriksaan tambahan hanya untuk kasus ambigu.
4. Gunakan 70 kasus ini sebagai regresi setelah perbaikan. Sisihkan kumpulan baru yang dinilai pihak lain untuk klaim generalisasi berikutnya.

## Jejak eksperimen

Dataset dan ambang dikunci pada commit 18505e6 sebelum inferensi. Versi detektor 63f5b16 memakai ambang Veriwa 40/65, rules 35/65 dan naive 39/40. Tidak ada penyesuaian pada data baru. Urutan panggilan Gemini diselang-seling. Gemini 3.1 Flash Lite dan Google Safe Browsing digunakan secara live. Search Grounding tetap mengembalikan HTTP 429 sehingga mode pengujian mengikuti [evaluasi lama](AdaptiveEvaluation.md). Klasifikasi hoaks di sini tidak membuktikan verifikasi sumber.

- [Dataset dan metode](../data/eval/holdout/README.md)
- [Label dan skenario](../data/eval/holdout/samples.json)
- [Prediksi per kasus](../data/eval/holdout/predictions.jsonl)
- [Hasil lengkap](../data/eval/holdout/results.json)

Jalankan `pnpm run report:holdout` untuk menghitung ulang hasil tanpa panggilan API.
