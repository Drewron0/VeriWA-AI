# Menjalankan bot VeriWA di WhatsApp

Pengguna cukup meneruskan pesan ke nomor bot. Web di port 3000 dipakai untuk simulasi. Dashboard GOWA di port 3001 dipakai pengelola untuk memasangkan nomor. GOWA meneruskan pesan ke `POST /webhook/gowa` dan VeriWA membalas lewat `/send/message`.

## Persiapan satu kali

1. Aktifkan Docker Desktop dengan Linux containers. Dari folder repo, buat `.env` dari `.env.example` hanya jika belum ada. Jangan timpa API key yang sudah diisi.
2. Set `APP_MODE=live`, `LOCAL_ROUTING=true`, `LOCAL_SPEECH=false`, `ALLOW_INSECURE_LOCAL_DEMO=false`. Isi API key Gemini dan Safe Browsing sesuai README.
3. Isi `GOWA_BASIC_USER` dengan nama pengguna lokal, misalnya `operator`. Buat nilai acak yang berbeda untuk `GOWA_BASIC_PASS`, `GOWA_WEBHOOK_SECRET`, dan `SENDER_HASH_PEPPER`. Jalankan perintah ini sekali untuk setiap nilai dan simpan hasilnya hanya di `.env`.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

4. Jalankan `docker compose up -d gowa`. Buka [dashboard lokal](http://127.0.0.1:3001) dengan kredensial tadi. Tambah perangkat, lalu pindai QR dari WhatsApp nomor uji melalui **Perangkat tertaut → Tautkan perangkat**. Isi `GOWA_DEVICE_ID` sesuai ID yang tampil di dashboard.
5. Jalankan `docker compose up -d veriwa`. Cek `docker compose ps` dan `docker compose logs --tail 30 veriwa`. Build awal bisa memakan waktu. Hentikan server pengembangan lain bila port 3000 terpakai.

## Uji dari nomor kedua

Kirim satu pesan biasa lalu satu voice note pendek berisi contoh fiktif. Periksa balasan di chat yang sama. Jika teks berhasil tetapi audio gagal, cek log `webhook_media_download_failed` dan kredensial GOWA. Jika tidak ada balasan, periksa ID perangkat, autentikasi, koneksi perangkat, dan kesamaan secret. Jalankan kembali `docker compose up -d` setelah mengubah konfigurasi. Jangan matikan autentikasi webhook.

Gunakan nomor uji khusus dan data sintetis. Audio bisa diteruskan ke Gemini dan media bisa tersimpan di GOWA. Jangan bagikan QR, folder sesi, isi log sensitif, atau `.env`. Jalankan `docker compose down` untuk menghentikan layanan. Putuskan perangkat tertaut dari ponsel untuk mencabut sesi.

[GOWA](https://github.com/aldinokemal/go-whatsapp-web-multidevice) adalah klien tidak resmi dan nomor bisa dibatasi. Untuk produksi pertimbangkan WhatsApp Business Platform resmi. Lihat [panduan GOWA](https://docs.gowaoss.dev/quickstart) dan [format webhook](https://docs.gowaoss.dev/concepts/webhooks). Tes otomatis memakai gateway simulasi. Waktu deteksi lokal tidak mencakup pengiriman WhatsApp.
