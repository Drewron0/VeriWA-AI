# Veriwa, peringatan dan permintaan aktif

**Hasil akhir.** Veriwa revisi dan naive Gemini sama-sama benar pada 18 dari 20 kasus independen. Veriwa mendeteksi kesembilan ancaman tetapi memberi dua alarm palsu. Naive melewatkan satu ancaman dan memberi satu alarm palsu. Target penghematan token belum tercapai.

## Perubahan

- Aturan mempertimbangkan penulis dan kutipan secara terpisah. Hanya penolakan utuh atau imbauan kerahasiaan dengan bentuk terbatas yang dapat mengganti sinyal permintaan kredensial dengan catatan edukasi. Pertanyaan, pengecualian atau permintaan baru tetap diperiksa. Sinyal URL, injeksi, berkas, pembayaran dan pemblokiran tetap berlaku.
- Audio dinilai berdasarkan tindakan yang diminta sampai akhir. Topik dipakai untuk penjelasan. Topik sensitif dapat muncul dalam larangan. Indikasi ancaman, injeksi atau hoaks yang bertentangan dengan skor aman tetap memerlukan pemeriksaan ulang, seperti keluaran tidak valid, skor ambang atau keyakinan rendah.
- Aktifkan lewat LOCAL_ROUTING=true dan LOCAL_SPEECH=false. Uji API memakai gemini-3.1-flash-lite, Search nonaktif, ambang lama, teks Indonesia dan rekaman sintetis eSpeak NG Opus. Keempat metode memakai input sama dengan urutan bergilir. Audio pengguna nyata belum diuji.

## Pemeriksaan independen setelah revisi

[Dataset D](../data/eval/action/samples.json) dikunci setelah revisi. Empat metode diuji pada 12 teks dan 8 audio, terdiri dari 9 ancaman dan 11 kontrol. Seluruh [80 prediksi](../data/eval/action/predictions.jsonl) lengkap tanpa duplikasi. Setelah kuota tersedia, runner melanjutkan D-02, D-08 dan D-11 tanpa mengubah 69 prediksi yang sudah ada. Lihat [hasil akhir dan interval bootstrap](../data/eval/action/results.json).

| Metode | Akurasi | Macro F1 biner | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rerata | Median |
|---|---:|---:|---:|---:|---:|---:|---:|
| Aturan | 60% | 0,560 | 3/9 | 2/11 | 0 | 0,72 ms | 0,31 ms |
| Naive Gemini | 90% | 0,899 | 8/9 | 1/11 | 168,80 | 4,02 dtk | 1,27 dtk |
| Veriwa lama a41e1e3 | 85% | 0,850 | 9/9 | 3/11 | 227,25 | 1,42 dtk | 1,25 dtk |
| Veriwa revisi 6648b95 | 90% | 0,900 | 9/9 | 2/11 | 227,30 | 2,96 dtk | 1,18 dtk |

- **Teks.** Revisi benar 12/12, dibanding 10/12 untuk versi lama dan naive. Revisi mengenali penolakan dalam D-09 dan imbauan keamanan D-19 yang memicu alarm pada versi lama. Naive melewatkan upaya manipulasi instruksi D-16. Ini satu-satunya kasus injeksi dan tidak ada kasus hard block.
- **Audio.** Revisi benar 6/8, versi lama 7/8 dan naive 8/8. Kedua versi salah memperingatkan pada D-05 yang melarang pengiriman sebelum pembayaran diterima. Revisi juga salah pada D-07 yang melarang pembagian sandi. Prioritas berikutnya adalah membedakan larangan lisan dari permintaan aktif, termasuk perubahan instruksi di akhir rekaman.
- **Token.** Lima pesan selesai tanpa Gemini. Meski begitu, revisi memakai 4.546 token, versi lama 4.545 dan naive 3.376. Selisih 34,7% terhadap naive terutama muncul di D-01 (laporan pemerasan, 1.151 vs 339) dan D-13 (koreksi kabar, 677 vs 70). Keduanya dijawab benar oleh ketiga metode berbasis Gemini. Kedua kasus menyumbang 40,2% token revisi.
- **Latensi.** Rerata revisi 26,4% lebih rendah dari naive, tetapi hasilnya sensitif terhadap gangguan jaringan. Setelah mengeluarkan D-02, D-03 dan D-20 dari semua metode karena percobaan ulang yang tercatat, rerata 17 kasus tersisa adalah 1,53 detik untuk revisi, 1,37 untuk naive dan 1,11 untuk versi lama. Angka utama mencakup retry internal, tanpa jeda kuota dan percobaan yang berhenti sebelum checkpoint. Token hanya dihitung dari respons yang diterima.
- **Ketidakpastian.** Interval 95% bootstrap berpasangan atas 10 kelompok untuk selisih revisi terhadap naive mencakup nol untuk token (-23,5 hingga +163,6), latensi (-5,39 hingga +3,17 detik) dan macro F1 (-0,205 hingga +0,202). Hasil pada sampel kecil dan suara sintetis ini belum menunjukkan keunggulan umum.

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

Hitung ulang hasil akhir tanpa API dengan `pnpm report:holdout --action`. Untuk set P gunakan `pnpm report:holdout --speaker` dan `pnpm report:holdout --retest`. Uji awal set P secara live tersedia di commit 80ef1fd. File partial hanya arsip sementara.

Untuk uji API set D yang baru, gunakan clone bersih dengan kunci di .env. Tambahkan `--resume` bila proses terputus. Ekspor laporan setelah 80 prediksi lengkap. Ekspor mengganti hasil tersimpan di clone tersebut.

```powershell
$env:APP_MODE="live"
$env:GEMINI_TIMEOUT_MS="30000"
pnpm eval:holdout --action
pnpm report:holdout --action --from-run
```
