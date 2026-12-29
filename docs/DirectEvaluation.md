# Penilaian audio langsung dan verifikasi selektif

Pada uji terakhir, Veriwa 2922621 menangkap 9 dari 9 ancaman dan memberi satu alarm palsu. Dibanding naive Gemini, token terlapor turun 1,7% dan rerata waktu turun 34,3%. Median Veriwa justru lebih lambat. Versi lama benar pada satu audio yang salah ditandai revisi. Belum ada bukti bahwa penghematan berlaku umum atau akurasi selalu terjaga.

## Validasi akhir K

[Protokol](../data/eval/check/protocol.json) dan [20 kasus](../data/eval/check/samples.json) dikunci sebelum evaluasi. Semua [80 prediksi](../data/eval/check/predictions.jsonl) lengkap. [Laporan](../data/eval/check/results.json) berisi metrik biner, tiga kelas dan interval bootstrap.

| Metode | Akurasi | Macro F1 biner | Ancaman terdeteksi | Alarm palsu | Token/pesan | Rerata | Median |
|---|---:|---:|---:|---:|---:|---:|---:|
| Aturan saja | 60% | 0,560 | 3/9 | 2/11 | 0 | 0,75 ms | 0,42 ms |
| Naive Gemini | 90% | 0,899 | 8/9 | 1/11 | 163,15 | 2,15 dtk | 1,23 dtk |
| Veriwa lama 6648b95 | 100% | 1,000 | 9/9 | 0/11 | 162,45 | 1,99 dtk | 1,20 dtk |
| Veriwa revisi 2922621 | 95% | 0,950 | 9/9 | 1/11 | 160,40 | 1,41 dtk | 1,32 dtk |

- **Teks**. Revisi dan versi lama benar 12/12, naive 10/12. Naive salah menandai penolakan K-09 dan melewatkan manipulasi instruksi K-16. Revisi menyelesaikan lima teks tanpa Gemini. Pada K-14 dan K-15, konflik memerlukan penilaian kedua.
- **Audio**. Revisi benar 7/8. Versi lama dan naive benar 8/8. K-05 melarang menyerahkan barang sebelum kasir mengonfirmasi pembayaran. Model memberi skor 85 meskipun ini peringatan yang sah. Ketiga metode mendeteksi permintaan sebaliknya pada K-06. Semua rekaman kandidat hanya memerlukan satu respons sukses.
- **Biaya**. Token per teks turun dari 71,58 pada naive menjadi 58,92 pada revisi. Token per audio justru naik dari 300,50 menjadi 312,63, walaupun di bawah versi lama 317,38. Penghematan bersih hanya 55 token (3.208 vs 3.263). Token dari permintaan gagal tidak selalu dilaporkan dan angka ini bukan tagihan.
- **Jaringan**. Ada 1 percobaan gagal tercatat pada revisi, 3 pada versi lama dan 3 pada naive. Rerata mencakup retry internal, tanpa jeda pacing dan percobaan terputus di luar checkpoint. Setelah mengeluarkan K-12 yang sempat terputus dan semua kasus dengan status selain 200 di salah satu metode, 12 kasus tersisa memberi rerata 1,13 detik untuk revisi, 1,25 untuk versi lama dan 1,45 untuk naive.
- **Ketidakpastian**. Bootstrap berpasangan 10.000 kali atas 10 kelompok memperkirakan interval 95% selisih revisi terhadap naive sebesar -25,85 hingga +17,85 token, -1,70 hingga +0,22 detik dan -0,103 hingga +0,219 macro F1. Ketiganya mencakup nol. Hanya ada satu kasus injeksi dan tidak ada hard block. Rekaman sintetis tidak mewakili variasi percakapan nyata.

## Perubahan dan pengujian sebelumnya

Setiap putaran memakai 12 teks dan 8 audio eSpeak NG Ogg Opus berbahasa Indonesia yang baru, urutan metode bergilir, Gemini 3.1 Flash Lite, Search nonaktif, serta ambang yang sudah dikunci. Kelompok masalah serupa digunakan untuk menguji penolakan, perubahan instruksi dan tindakan berisiko. Data sintetis ditulis oleh pengembang. Jangan menggabungkan ketiga putaran sebagai satu uji versi akhir.

| Putaran | Versi | Akurasi revisi / naive | Token revisi / naive | Rerata detik revisi / naive |
|---|---|---:|---:|---:|
| [N](../data/eval/direct/results.json) | 86c5ffb | 90% / 75% | 133,00 / 149,85 | 7,48 / 6,59 |
| [Q](../data/eval/quick/results.json) | 4238ecd | 85% / 80% | 134,90 / 152,25 | 2,24 / 2,93 |
| [K](../data/eval/check/results.json) | 2922621 | 95% / 90% | 160,40 / 163,15 | 1,41 / 2,15 |

1. **N** mempertahankan classifier dan aturan teks. Audio sederhana tanpa kutipan atau sinyal teknis berbobot dinilai langsung dengan skor, keyakinan dan jenis. Format salah, skor ambang, bukti bertentangan dan sinyal tidak jelas tetap memicu pemeriksaan lebih lengkap. Koreksi kabar yang eksplisit dan didukung skor rendah serta keyakinan tinggi dapat diselesaikan tanpa mengulang permintaan ketika Search nonaktif. Empat timeout 30 detik memperlambat revisi.
2. **Q** menerapkan batas awal 6 detik untuk klasifikasi kecil sampai 128 KiB, dengan maksimal satu retry sesuai batas konfigurasi. Kebijakan ini sama bagi ketiga metode berbasis cloud pada Q dan K. Q-06 yang meminta penyerahan barang tanpa konfirmasi lolos dari revisi dan naive. Q-09 memicu aturan pembayaran meski hanya menolak permintaan kode.
3. **K** memfokuskan penilaian pada dampak mengikuti instruksi. Pengecualian aturan pembayaran hanya berlaku bagi penolakan utuh terhadap satu permintaan kode tanpa bukti transaksi tambahan. Sinyal keamanan lain dan batas bawah risiko tetap berlaku. Dua uji pengembangan pada 16 audio N dan Q serta Q-09 menghasilkan kesalahan sama. [Instruksi terpilih](../data/eval/check/pilot14.jsonl) memakai 4.572 token dibanding 4.630 untuk [alternatif](../data/eval/check/pilot15.jsonl). Setelah validasi, [variasi tambahan](../data/eval/check/pilot16.jsonl) pada 24 audio tetap salah pada K-05 dan menambah alarm palsu Q-07. Variasi itu tidak dipasang. Hasil pengembangan tidak masuk tabel validasi.

## Reproduksi

Untuk aplikasi gunakan APP_MODE=live, LOCAL_ROUTING=true dan LOCAL_SPEECH=false. Search aplikasi tetap tersedia. Hitung ulang laporan dari file lokal tanpa API dengan perintah berikut.

```powershell
pnpm report:holdout --direct
pnpm report:holdout --quick
pnpm report:holdout --check
```

Untuk evaluasi live baru gunakan clone bersih dengan kunci di .env. Tambahkan --resume saat melanjutkan checkpoint. Ekspor ulang akan mengganti hasil di clone tersebut.

```powershell
$env:APP_MODE="live"
$env:GEMINI_TIMEOUT_MS="30000"
pnpm eval:holdout --check
pnpm report:holdout --check --from-run
```
