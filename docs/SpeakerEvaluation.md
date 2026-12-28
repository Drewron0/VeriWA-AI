# Veriwa, peringatan dan permintaan aktif

**Hasil sementara.** Revisi 6648b95 menghemat token pada pengujian ulang, tetapi keunggulan itu belum terlihat pada set independen. Jangan memakai hasil pengujian ulang sebagai klaim performa pada pesan baru.

## Perubahan

- Aturan mempertimbangkan penulis dan kutipan secara terpisah. Hanya penolakan utuh atau imbauan kerahasiaan dengan bentuk terbatas yang dapat mengganti sinyal permintaan kredensial dengan catatan edukasi. Pertanyaan, pengecualian atau permintaan baru tetap diperiksa. Sinyal URL, injeksi, berkas, pembayaran dan pemblokiran tetap berlaku.
- Audio dinilai berdasarkan tindakan yang diminta sampai akhir. Topik dipakai untuk penjelasan. Topik sensitif dapat muncul dalam larangan. Indikasi ancaman, injeksi atau hoaks yang bertentangan dengan skor aman tetap memerlukan pemeriksaan ulang, seperti keluaran tidak valid, skor ambang atau keyakinan rendah.
- Aktifkan lewat LOCAL_ROUTING=true dan LOCAL_SPEECH=false. Uji API memakai gemini-3.1-flash-lite, Search nonaktif, ambang lama, teks Indonesia dan rekaman sintetis eSpeak NG Opus. Keempat metode memakai input sama dengan urutan bergilir. Audio pengguna nyata belum diuji.

## Pemeriksaan independen setelah revisi

[Dataset D](../data/eval/action/samples.json) dikunci setelah revisi. Kuota harian habis di D-09. Dari 20 kasus, 15 pertama lengkap (9 teks, 6 audio). Tiga prediksi D-09 tersimpan di checkpoint lokal, tidak dihitung. [Hasil sementara](../data/eval/action/results.partial.json) dan [checkpoint prediksi](../data/eval/action/predictions.partial.jsonl) disimpan terpisah dari laporan akhir.

| Metode | Akurasi | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rerata | Median |
|---|---:|---:|---:|---:|---:|---:|
| Aturan | 66,7% | 2/6 | 1/9 | 0 | 0,42 ms | 0,28 ms |
| Naive Gemini | 93,3% | 5/6 | 0/9 | 166,13 | 3,47 dtk | 1,60 dtk |
| Veriwa lama a41e1e3 | 86,7% | 6/6 | 2/9 | 196,67 | 1,34 dtk | 1,49 dtk |
| Veriwa revisi | 86,7% | 6/6 | 2/9 | 252,00 | 3,72 dtk | 1,69 dtk |

Naive melewatkan manipulasi instruksi D-16. Revisi benar pada 9/9 teks, termasuk imbauan D-19 yang salah ditandai versi lama. Pada audio, revisi benar 4/6 dan salah menandai larangan D-05 dan D-07. Versi lama benar 5/6 dan naive 6/6. Sampel terlalu kecil untuk menjamin keamanan.

D-01 (laporan pemerasan) memakai 1.151 token karena audio diperiksa kembali, D-13 (koreksi kabar) memakai 677 setelah konflik dan keluaran tidak valid. Keduanya benar, tetapi totalnya 1.828 dari 3.780 token. Tanpa kasus yang terkena gangguan jaringan D-03 dan D-20, rerata pada 13 kasus adalah 1,83 detik untuk revisi, 1,17 untuk versi lama dan 1,43 untuk naive. Waktu mencakup retry internal, tanpa jeda kuota dan waktu proses yang terputus. Biaya token hanya dari respons yang diterima.

## Pengembangan dan uji ulang

[Set P](../data/eval/speaker/samples.json) berisi 24 teks dan 16 audio. [Uji awal](../data/eval/speaker/results.json) menghasilkan dua ancaman lolos pada kandidat c3479d5 sehingga kandidat direvisi. [Uji ulang](../data/eval/speaker/results.retest.json) menjalankan ulang semua 40 kasus kandidat dengan API asli dan memakai prediksi pembanding tersimpan. Perbedaan sesi dan koneksi membuat perbandingan waktunya kurang kuat.

| Metode | Akurasi | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rerata |
|---|---:|---:|---:|---:|---:|
| Aturan | 62,5% | 7/17 | 5/23 | 0 | 0,57 ms |
| Naive Gemini | 77,5% | 16/17 | 8/23 | 160,88 | 7,39 dtk |
| Veriwa lama | 75% | 16/17 | 9/23 | 244,35 | 6,71 dtk |
| Kandidat awal | 75% | 15/17 | 8/23 | 261,20 | 5,45 dtk |
| Revisi pada set yang sama | 82,5% | 17/17 | 7/23 | 146,00 | 3,53 dtk |

Token audio turun dari 600,06 ke 312,06 per pesan dan tidak ada audio yang memerlukan dua tahap sukses pada uji ulang. P-02 dan P-04 terdeteksi setelah revisi. Alarm palsu teks turun dari lima pada versi lama menjadi dua. Kelima alarm palsu audio tersisa menunjukkan masalah pada larangan lisan. Set ini telah memengaruhi revisi dan harus dipisahkan dari set D.

## Reproduksi

Hitung ulang secara offline dengan pnpm report:holdout --speaker, pnpm report:holdout --retest dan pnpm report:holdout --action --partial. Untuk menjalankan uji awal secara live gunakan commit 80ef1fd. Pengujian ulang dengan --retest memerlukan prediksi awal yang sudah tersimpan.

Untuk menyelesaikan set D pada mesin dengan checkpoint, jalankan setelah kuota tersedia. Kunci API dibaca dari .env. Gunakan perintah laporan setelah semua 80 prediksi masuk. Pada clone baru salin predictions.partial.jsonl ke data/eval/live_report.action.jsonl hanya jika file tujuan belum ada.

```powershell
$env:APP_MODE="live"
$env:GEMINI_TIMEOUT_MS="30000"
pnpm eval:holdout --action --resume
pnpm report:holdout --action --from-run
```
