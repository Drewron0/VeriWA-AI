# Evaluasi pemahaman konteks dan negasi

**Target baru tercapai sebagian.** Pada 40 kasus baru, Veriwa menangkap semua ancaman dan lebih cepat dari naive Gemini, tetapi memakai 2,9% lebih banyak token. Dibanding versi sebelumnya, akurasi tetap, token turun 5,3% dan rerata latensi turun 42,3%. Gangguan jaringan tidak merata.

## Metode

Kandidat a41e1e3 dan versi sebelumnya 594f84b memakai model gemini-3.1-flash-lite, tanpa Search atau Whisper. [Protokol](../data/eval/intent/protocol.json) dan [dataset](../data/eval/intent/samples.json) dikunci di 9cbbe16 sebelum panggilan API. Ada 24 teks dan 16 rekaman sintetis eSpeak NG Ogg Opus, 17 ancaman dan 23 kontrol. Urutan metode bergilir. Seluruh [160 prediksi](../data/eval/intent/predictions.jsonl) valid. Lihat [hasil lengkap](../data/eval/intent/results.json).

Di aplikasi live, gunakan `LOCAL_ROUTING=true` dan `LOCAL_SPEECH=false`. Search di aplikasi tetap tersedia untuk klaim publik. Empat perubahan berjalan bersama, sehingga kontribusi masing-masing belum diisolasi.

1. Pisahkan penulis dari kutipan. Penolakan yang seluruh isinya cocok dengan pola terbatas dapat diputuskan lokal sambil tetap memperingatkan tentang isi kutipan.
2. Lewati verifikasi tambahan untuk peringatan kuat yang didukung permintaan berisiko eksplisit. Jalan pintas ini tidak boleh menurunkan risiko.
3. Gunakan keluaran terstruktur singkat. Saat verifikasi teks, ringkas kutipan hanya jika seluruhnya satu perintah sederhana meminta rahasia. Pertanyaan, syarat dan instruksi tambahan tetap utuh.
4. Periksa negasi per klausa dan ajakan baru sesudah penolakan. Konflik yang belum teratasi tetap masuk pemeriksaan lanjutan. Batas bawah aturan dan blokir penyedia tetap berlaku.

## Hasil utama

| Metode | Akurasi | Macro F1 biner | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rerata | Median |
|---|---:|---:|---:|---:|---:|---:|---:|
| Aturan | 65% | 0,601 | 6/17 | 3/23 | 0 | 0,53 ms | 0,38 ms |
| Naive Gemini | 77,5% | 0,775 | 16/17 | 8/23 | 160,10 | 12,91 dtk | 3,88 dtk |
| Veriwa lama | 85% | 0,850 | 17/17 | 6/23 | 173,83 | 7,58 dtk | 1,21 dtk |
| Veriwa baru | 85% | 0,850 | 17/17 | 6/23 | 164,70 | 4,38 dtk | 1,15 dtk |

- **Teks.** Kandidat 40,42 token, lama 82,63 dan naive 70,08. Kedua versi benar 20/24, naive 19/24. Kandidat menyelesaikan 11 pesan tanpa Gemini. Dua penolakan lokal benar. Sembilan peringatan aturan mencakup tiga alarm palsu (I-17, I-19, I-40). Peringatan terjadi sebelum analisis konteks. Pada I-23 model memberi skor 95 meskipun penulis menolak permintaan akses jarak jauh. Versi lama benar di I-23 tetapi salah di I-37.
- **Audio.** Kedua versi benar 14/16, naive 12/16. Kandidat memakai 351,13 token, lama 310,63 dan naive 295,13. Pada I-05 (peringatan pemerasan) konflik memicu 280 + 728 token dan tetap salah. I-11 (larangan melepas barang sebelum pembayaran masuk) juga salah. Naive melewatkan I-12, permintaan melepas barang tanpa konfirmasi. Total selisih token kandidat terhadap naive adalah 184 (6.588 vs 6.404). I-05 sendiri menyumbang selisih 738 token.
- **Keamanan.** Kedua versi mempertahankan 2/2 batas aturan yang ditandai. Ketiga metode berbasis Gemini menangkap kedua manipulasi instruksi. Tidak ada contoh hard block. Pasangan kontras yang kedua sisinya benar turun dari 13 menjadi 12 dari 17. Recall 100% pada 17 ancaman belum menjamin keamanan pada pesan nyata.

## Jaringan dan ketidakpastian

Enam percobaan kandidat, sembilan versi lama dan 16 naive mengalami gangguan jaringan atau HTTP 503 dalam hasil tersimpan. Waktu mencakup retry internal, di luar jeda kuota dan percobaan yang berhenti sebelum checkpoint. Token hanya mencakup penggunaan yang dilaporkan API. Setelah mengeluarkan semua kasus dengan status selain 200 pada salah satu metode serta penghentian I-31, I-37 dan I-29, tersisa 17 kasus berpasangan (9 teks, 8 audio). Kandidat 1,81 detik dan 157,8 token, versi lama 1,56 detik dan 160,4 token, naive 5,56 detik dan 177,5 token. Subset ini mengecualikan I-05 sehingga tidak menggantikan hasil utama.

Bootstrap berpasangan atas 20 kelompok (10.000 iterasi) memberi interval 95% untuk selisih kandidat terhadap naive sebesar -25,6 hingga +49,4 token, -12,83 hingga -4,42 detik dan -0,032 hingga +0,216 macro F1. Jaringan dan satu pengukuran per metode membatasi generalisasi. Prioritas berikutnya adalah membedakan sinyal dari kutipan dan tindakan penulis sebelum peringatan aturan, dengan tetap memeriksa ancaman aktif.

## Eksperimen tambahan setelah uji utama

[Uji tahap kedua saja](../data/eval/intent/review-only.jsonl) mengirim audio utuh dan instruksi lebih pendek pada dua pasang kasus yang sudah diketahui. I-05 turun dari 728 menjadi 446 token di tahap itu. Keempat respons berskor 85. Kedua ancaman dikenali, kedua kontrol salah. I-12 sempat timeout dan diulang. Opsi internal `experimentalVoiceReview` tetap nonaktif. Hasil ini tidak menggantikan prediksi utama dan bukan validasi independen.

## Reproduksi

Hitung ulang tanpa API dengan `pnpm report:holdout --intent`. Untuk uji baru di clone bersih, isi kunci di .env dan jalankan perintah berikut. Tambahkan `--resume` pada evaluasi jika checkpoint terputus. Ekspor dari run baru akan memperbarui berkas hasil.

```powershell
$env:APP_MODE="live"
$env:GEMINI_TIMEOUT_MS="30000"
pnpm eval:holdout --intent
pnpm report:holdout --intent --from-run
```
