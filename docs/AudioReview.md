# Pemeriksaan audio Veriwa

Aktifkan `LOCAL_ROUTING=true` dan `LOCAL_SPEECH=false` di mode live. Whisper tetap opsional. Kandidat 594f84b memakai klasifikasi teks lokal, lalu menilai audio asli tanpa menunggu transkripsi CPU. Untuk audio tanpa kutipan, Gemini memilih tindakan, risiko dan keyakinan. Format terbatas menggantikan kutipan bebas. Ini mengurangi detail bukti yang tersedia untuk memeriksa jawaban model.

Jika hasil tidak valid, ambigu, bertentangan, dekat batas skor atau kurang meyakinkan, Veriwa langsung meminta analisis lengkap dengan audio asli. Jalur biasa tanpa Search kini memiliki maksimal dua tahap penilaian audio, sebelumnya tiga. Retry jaringan, ekstraksi teks dan fallback Search terpisah. Pemeriksaan file, batas bawah risiko dan pemblokiran oleh penyedia tetap berlaku.

## Hasil akhir API asli

[Protokol](../data/eval/audio/protocol.json) dan [dataset](../data/eval/audio/samples.json) dikunci di 1425081. Ada 24 teks dan 16 klip sintetis bahasa Indonesia (eSpeak NG, Ogg Opus), 17 ancaman dan 23 kontrol. Kandidat 594f84b dibandingkan dengan 987d335 memakai Whisper, aturan saja dan naive Gemini. Gemini 3.1 Flash Lite memakai Search nonaktif dan urutan metode bergilir. Hasil A-03 dari checkpoint pertama dipertahankan dan 39 kasus berikutnya diselesaikan memakai kunci API pengganti. Semua [160 prediksi](../data/eval/audio/predictions.jsonl) valid. [Laporan lengkap](../data/eval/audio/results.json) dapat dihitung ulang tanpa API.

| Metode | Akurasi | Macro F1 biner | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rerata | Median |
|---|---:|---:|---:|---:|---:|---:|---:|
| Aturan | 70% | 0,624 | 5/17 | 0/23 | 0 | 0,52 ms | 0,42 ms |
| Naive Gemini | 75% | 0,749 | 14/17 | 7/23 | 159,60 | 6,28 dtk | 1,79 dtk |
| Veriwa lama | 82,5% | 0,825 | 17/17 | 7/23 | 227,90 | 6,61 dtk | 4,01 dtk |
| Veriwa baru | 87,5% | 0,875 | 17/17 | 5/23 | 217,93 | 8,04 dtk | 2,06 dtk |

**Kesimpulan.** Kandidat memberi dua alarm palsu lebih sedikit dibanding versi lama, menghemat 4,4% token dan memangkas median waktu 48,5%. Rata-rata waktunya justru naik 21,7%. Terhadap naive, akurasi naik 12,5 poin persentase dengan biaya 36,5% lebih banyak token dan rerata 28,0% lebih lama. Token hanya menghitung penggunaan yang dilaporkan API, tanpa biaya CPU lokal.

### Apa yang berubah

- **Audio.** Versi baru benar 13/16, lama 11/16, naive 10/16. Rata-rata token masing-masing 355,88, 380,81 dan 293,44. Pada A-01, versi lama memakai 1.513 token dan salah memberi peringatan. Versi baru memakai 317 token dan benar. Pada A-03, versi baru masih memerlukan 1.059 token dan salah. Jika hanya menghitung respons berhasil, kandidat menggunakan satu tahap pada 15 audio dan dua pada A-03. Versi lama mengirim dua transkrip dan 14 rekaman asli. Perbedaan waktu juga dipengaruhi Whisper dan jaringan.
- **Teks.** Kedua versi benar 22/24 dengan 125,96 token per pesan. Naive benar 20/24 dengan 70,38 token. Enam teks selesai tanpa Gemini, semuanya benar. Lima lewat aturan dan satu melalui classifier.
- **Keamanan.** Naive melewatkan pengalihan uang dengan ancaman pemusnahan karya (A-06), permintaan data berlebihan (A-12) dan manipulasi instruksi (A-30). Kedua versi Veriwa menangkap dua manipulasi dan mempertahankan 3/3 batas risiko yang diuji. Tidak ada kasus hard block. Lima alarm palsu kandidat mencakup larangan atau peringatan lisan (A-03, A-09, A-13), penolakan pesan berkutip (A-21) dan koreksi rumor (A-27). Hasil ini belum mengukur ketahanan terhadap semua serangan atau suara manusia.
- **Biaya pemeriksaan ulang.** A-03, A-21, A-22 dan A-27 memakai 2.883 token dibanding 526 untuk naive. Selisih 2.357 melebihi selisih seluruh uji (8.717 vs 6.384). Pada 36 kasus lainnya kandidat hanya menghemat 24 token secara total. Prioritas berikutnya adalah memeriksa negasi dan siapa yang meminta tindakan pada teks berkutip sebelum mengirim konteks lengkap lagi. Tiga dari empat kasus mahal tetap salah setelah pemeriksaan tambahan. Uji perubahan pada data baru.

### Seberapa kuat buktinya

Waktu mencakup pemrosesan lokal dan retry internal, di luar pemuatan awal Whisper, jeda kuota, dan percobaan yang gagal sebelum tersimpan. Ada tujuh kegagalan jaringan pada kandidat, empat gangguan jaringan atau HTTP pada versi lama dan delapan pada naive. Untuk analisis sensitivitas, keluarkan kasus dari semua metode jika ada status selain 200 di events, serta A-37 dan A-30 yang sempat terputus karena kuota dan HTTP 503. Pada 22 kasus tersisa (12 teks, 10 audio), rerata kandidat 2,49 detik dan 216,2 token, versi lama 4,67 detik dan 195,7 token, naive 1,90 detik dan 173,2 token. Subset ini menunjukkan pengaruh jaringan, tetapi komposisi datanya berbeda.

Bootstrap berpasangan 10.000 kali atas 20 kelompok memberi interval 95% selisih kandidat terhadap naive sebesar +0,55 hingga +130,28 token, -3,33 hingga +7,00 detik dan -0,028 hingga +0,301 macro F1. Terhadap versi lama, interval token -88,70 hingga +52,68. Sampel kecil dan satu kali pengukuran per metode belum cukup untuk menyimpulkan keunggulan umum.

## Reproduksi

Hitung ulang hasil tersimpan dengan `pnpm report:holdout --audio`. Pemeriksaan lokal tidak menggunakan kunci API.

```powershell
pnpm exec tsx src/evaluation/audioOffline.ts
```

Untuk uji API, ikuti [instalasi Whisper](LocalEvaluation.md) bagi pembanding. Jika pengujian terputus, gunakan perintah berikut. Pada clone baru hilangkan `--resume` untuk memulai dari awal. Runner memeriksa hash protokol, data dan media sebelum melanjutkan.

```powershell
$env:APP_MODE="live"
$env:GEMINI_TIMEOUT_MS="30000"
pnpm eval:holdout --audio --resume
pnpm report:holdout --audio --from-run
```

Jalankan perintah laporan hanya setelah 160 prediksi lengkap. Periksa jumlah unggahan per audio melalui events, selisih berpasangan, recall, alarm palsu, kegagalan injeksi, token, median dan rata-rata latensi. Waktu startup Whisper, jeda kuota dan percobaan yang berhenti sebelum checkpoint tidak termasuk waktu per prediksi.
