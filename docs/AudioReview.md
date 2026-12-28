# Pemeriksaan audio Veriwa

Aktifkan `LOCAL_ROUTING=true` dan `LOCAL_SPEECH=false` di mode live. Whisper tetap opsional. Kandidat 594f84b memakai klasifikasi teks lokal, lalu menilai audio asli tanpa menunggu transkripsi CPU. Untuk audio tanpa kutipan, Gemini memilih tindakan, risiko dan keyakinan. Format terbatas menggantikan kutipan bebas. Ini mengurangi detail bukti yang tersedia untuk memeriksa jawaban model.

Jika hasil tidak valid, ambigu, bertentangan, dekat batas skor atau kurang meyakinkan, Veriwa langsung meminta analisis lengkap dengan audio asli. Jalur biasa tanpa Search kini memiliki maksimal dua tahap penilaian audio, sebelumnya tiga. Retry jaringan, ekstraksi teks dan fallback Search terpisah. Pemeriksaan file, batas bawah risiko dan pemblokiran oleh penyedia tetap berlaku.

## Status pengujian

[Protokol](../data/eval/audio/protocol.json) dan [dataset](../data/eval/audio/samples.json) dikunci di 1425081. Ada 24 teks dan 16 klip sintetis bahasa Indonesia (eSpeak NG, Ogg Opus), 17 ancaman dan 23 kontrol. Uji ini membandingkan konfigurasi lengkap terhadap versi 987d335 dengan Whisper, aturan saja dan naive Gemini. Perbedaan waktu dengan versi sebelumnya juga mencakup keputusan melewati Whisper.

- **Offline**. Aturan saja benar 28/40. Kandidat menyelesaikan enam pesan tanpa Gemini, lima peringatan aturan dan satu keputusan classifier. Keenamnya benar termasuk dua manipulasi instruksi. Sebanyak 34 masih memerlukan API. Ini ukuran cakupan lokal, bukan estimasi akurasi keseluruhan.
- **API asli**. Kuota harian habis pada A-37. Hanya [A-03](../data/eval/audio/first-case.jsonl) lengkap. Rekaman melarang membagikan sandi. Ketiga metode berbasis Gemini salah memperingatkan. Aturan saja benar. Kandidat memakai 307 + 752 token dalam 8,39 detik akibat konflik, versi lama 333 token dalam 13,66 detik, naive 289 token dalam 1,95 detik. Satu kasus tidak cukup untuk menyimpulkan efisiensi atau keamanan.
- **Bukti sebelumnya**. [Uji lokal sebelumnya](LocalEvaluation.md) menunjukkan 2 alarm palsu dibanding 3 dari naive, dengan satu ancaman terlewat oleh masing-masing. [Uji speech](../data/eval/speech/results.json) menunjukkan 1 dibanding 7 alarm palsu. Versi dan kasus berbeda. Keuntungan yang konsisten pada dua uji ini adalah berkurangnya alarm palsu. Keunggulan token dan latensi tidak konsisten.

## Reproduksi

Pemeriksaan lokal tidak menggunakan kunci API.

```powershell
pnpm exec tsx src/evaluation/audioOffline.ts
```

Untuk uji API, ikuti [instalasi Whisper](LocalEvaluation.md) bagi pembanding. Di mesin yang menyimpan checkpoint gunakan perintah berikut. Pada clone baru hilangkan `--resume` untuk memulai dari awal. Runner memeriksa hash protokol, data dan media sebelum melanjutkan.

```powershell
$env:APP_MODE="live"
$env:GEMINI_TIMEOUT_MS="30000"
pnpm eval:holdout --audio --resume
pnpm report:holdout --audio --from-run
```

Jalankan perintah laporan hanya setelah 160 prediksi lengkap. Periksa jumlah unggahan per audio melalui events, selisih berpasangan, recall, alarm palsu, kegagalan injeksi, token, median dan rata-rata latensi. Waktu startup Whisper, jeda kuota dan percobaan yang berhenti sebelum checkpoint tidak termasuk waktu per prediksi.
