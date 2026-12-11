# Bot WhatsApp SW HD (Render)

Kirim foto/video ke bot, bot memproses video (skala maks 720x1280 tanpa
upscale, penajaman ringan, H.264 ±3,5 Mbps, fps maks 30, AAC 128 kbps)
lalu meng-upload-nya sebagai **Status WhatsApp** sejernih mungkin.

Dua mode pakai:

1. **Nomor sendiri** — pairing pakai nomormu, kirim foto/video ke chat
   "Message yourself" (chat dengan diri sendiri). Status ter-upload di
   akunmu.
2. **Nomor bot terpisah** — pairing pakai nomor bot, set `OWNER_NUMBER`
   ke nomormu, kirim foto/video ke nomor bot. Status ter-upload di akun
   bot, bukan akunmu.

Perintah teks: `ping`, `help` / `bantuan`.

## Cara deploy ke Render

1. Upload folder ini ke GitHub (repo baru, mis. `wa-bot-swhd`).
   Jangan ikutkan folder `node_modules/` dan `auth/` (sudah di
   `.gitignore`).
2. Buka [render.com](https://render.com) → **New** → **Web Service** →
   hubungkan repo tadi.
3. Render membaca `render.yaml` otomatis (build `npm install`, start
   `node index.js`). Kalau ditanya manual, isi sama seperti itu.
4. Di bagian **Environment Variables**, isi:
   - `WA_NUMBER` = nomor yang mau di-pairing, format `62xxx`
     (contoh: `6281234567890`, tanpa `+`, tanpa spasi).
   - `OWNER_NUMBER` = (opsional, hanya mode nomor bot terpisah) nomor
     kamu format `62xxx`.
   - `STATUS_JIDS` = (opsional) daftar nomor yang bisa melihat Status,
     pisah koma format `62xxx,62yyy`. Kalau kosong, Status hanya
     dikirim ke nomor bot + nomor pemilik.
5. Klik **Create Web Service / Deploy**, tunggu build selesai.
6. Buka tab **Logs**, cari baris `KODE PAIRING WA: XXXX-XXXX`.
7. Di HP: WhatsApp → **Perangkat tertaut** → **Tautkan perangkat** →
   **Tautkan dengan nomor telepon** → masukkan kode pairing tadi.
8. Kalau log menunjukkan `TERHUBUNG sebagai: ...`, bot siap. Kirim
   video ke chat diri sendiri (atau ke nomor bot), tunggu balasan
   "✅ Sudah di-upload ke Status WhatsApp."

## Peringatan jujur (baca dulu)

- **Render gratis tidur** setelah ±15 menit tidak ada traffic HTTP.
  Saat tidur bot tidak merespons; pesan pertama setelah bangun bisa
  telat beberapa puluh detik. Bila mau selalu bangun, pakai layanan
  ping gratis seperti UptimeRobot yang menembak URL service ini
  tiap 5 menit.
- **Sesi login hilang saat redeploy/restart** di Render gratis karena
  filesystem-nya tidak permanen. Setiap habis redeploy kamu harus
  pairing ulang pakai kode baru dari Logs.
- **WhatsApp tidak punya API Status resmi.** Bot ini memakai jalur
  tidak resmi (protokol WhatsApp Web via Baileys). Ada risiko nomor
  dibatasi atau dibanned WhatsApp. Pakai nomor yang siap menanggung
  risiko itu, jangan nomor utama yang kritis.
- **Hasil akhir tetap bisa dikompres WhatsApp.** Bot memaksimalkan
  kejernihan (resolusi, bitrate, penajaman yang pas untuk Status),
  tapi bukan jaminan HD murni tanpa kompres.
- Video Status WhatsApp maks ±90 detik; video lebih panjang bisa
  terpotong atau ditolak WhatsApp.
- Penerima Status: tanpa `STATUS_JIDS`, Status hanya terlihat oleh
  nomor bot/pemilik. Isi `STATUS_JIDS` dengan nomor kontak yang mau
  kamu beri lihat Status-nya.

## Jalan lokal (opsional, buat tes)

```bash
npm install
WA_NUMBER=62xxx node index.js
```

Sesi auth tersimpan di folder `auth/`, pairing cukup sekali selama
folder itu tidak dihapus.
