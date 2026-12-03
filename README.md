# Presensi — Frontend

Aplikasi presensi karyawan (mobile-first) dengan Bootstrap 5 + HTML/CSS + vanilla JS.
Ini adalah **repo frontend** yang berdiri sendiri; backend Express + Postgres berada
di repo terpisah. Aplikasi statis ini di-deploy ke GitHub Pages; saat ini
**mode demo nonaktif** (`DEMO_MODE: false`), jadi aplikasi langsung memanggil
backend di `API_BASE_URL`. Buka dengan `?demo=1` bila butuh mode simulasi.

## Menjalankan

Dari folder ini:

```bash
bun run dev
# buka http://localhost:5173
```

Alternatif tanpa Bun:

```bash
python -m http.server 5173
```

> Kamera dan geolokasi memerlukan secure context. `localhost` dianggap aman,
> tetapi membuka `index.html` langsung lewat `file://` **tidak** akan bekerja
> (ES modules diblokir CORS). Selalu lewat server lokal.

Akun demo: **NIP 1001 / PIN 1234**.

## Alur yang sudah ada

1. **Login** NIP + PIN.
2. **Beranda** menampilkan peta (Leaflet + OpenStreetMap) berisi **semua zona
   absensi** lokasi karyawan — zona yang berisi posisi kamu disorot hijau,
   sisanya biru putus-putus — plus posisi pengguna, jarak, dan akurasi. Tombol
   **Absen Masuk** dan **Absen Pulang** terpisah, aktif hanya saat lokasi
   terverifikasi di dalam salah satu zona.
3. **Verifikasi lokasi** (simulasi GPS dengan akurasi yang membaik) + panel yang
   menampilkan lokasi, jarak, dan **zona absensi** yang cocok.
4. **Selfie** lewat `getUserMedia`, crop 3:4, watermark nama/jam/koordinat/zona.
5. **Kirim absen** + layar sukses.
6. **Riwayat** per bulan + ringkasan + modal detail. Status per hari:
   **Tepat**, **Telat < menit>**, **Tanpa masuk**, **Libur · <keterangan>**
   bila tanggal itu masuk master hari libur, atau **Cuti · <jenis>** bila
   tanggal itu tercakup pengajuan cuti yang disetujui.
7. **Pengajuan** (tab ke-4): ajukan **koreksi absensi** (tanggal + tipe
   masuk/pulang + jam sebenarnya) atau **cuti/izin/sakit** (rentang tanggal),
   lalu pantau riwayatnya lewat filter status (Menunggu / Disetujui /
   Ditolak / Dibatalkan). Pengajuan yang masih menunggu bisa **dibatalkan**
   dari daftar. Tombol "Ajukan koreksi absensi" di beranda & panel lokasi
   membuka tab ini. Butuh backend nyata (mode demo menampilkan pesan).
8. **Profil** (daftar zona, jadwal & shift hari ini) + simulasi "di luar radius"
   untuk menguji state gagal.

Rencana jam masuk/pulang di beranda datang dari **shift hari ini** milik jadwal
karyawan (respons login). Bila tidak ada shift untuk hari itu, tampilan
menampilkan "Libur".

State gagal yang sudah ditangani: izin GPS ditolak, timeout, akurasi rendah,
di luar radius, izin kamera ditolak, dan kamera tidak tersedia (fallback foto
demo saat `DEMO_MODE`).

## Struktur

```
index.html            semua layar + overlay
config.js             API base URL, mode demo, shift, ambang akurasi, zona kantor demo
css/tokens.css        font + design token
css/app.css           seluruh styling aplikasi
js/app.js             state machine & orkestrasi UI
js/api.js             lapisan API + data demo
js/clock.js           jam tersinkron server
js/geo.js             watchPosition + pemilihan sampel terbaik
js/map.js             peta Leaflet: semua zona absensi + posisi pengguna
js/camera.js          getUserMedia, crop, watermark, JPEG
js/time.js            helper waktu zona Asia/Jakarta
js/ui.js              helper DOM, toast, ikon
dev-server.js         server statis lokal (Bun)
vendor/               Bootstrap 5.3.3, Leaflet 1.9.4, font (self-host)
```

## Beralih ke backend nyata

Backend Express + Postgres sudah ada di repo terpisah (lihat `backend/README.md`).

1. Pastikan `DEMO_MODE: false` di `config.js` (sudah begitu secara default;
   cukup ganti `API_BASE_URL`). `true` dipakai untuk mode simulasi.
2. Set `API_BASE_URL` ke endpoint Express, mis. `https://api.domain.com/api`.
3. Pastikan backend mengirim header CORS hanya untuk origin GitHub Pages.

Override cepat tanpa mengubah file (berguna di GitHub Pages yang belum punya
backend):

```
?demo=1   → paksa mode simulasi
?demo=0   → paksa mode API (butuh backend hidup)
```

4. Kontrak endpoint yang dipakai ada di komentar `js/api.js`:

| Method | Path | Keterangan |
|---|---|---|
| POST | `/auth/login` | `{ nip, pin }` → `{ token, employee }` |
| POST | `/attendance/location-check` | `{ lat, lng, accuracy }` → `{ inside, distance, site, zone, nearest, token, expiresAt }`; `site` berisi `{ id, name, address, timezone, zones: [...] }`, `zone` = `{ id, name, lat, lng, radius } \| null`, `nearest` = zona terdekat + `distance` |
| POST | `/attendance/punch` | multipart: `photo`, `token`, `lat`, `lng`, `accuracy`, `type` (`in`/`out`) |
| GET | `/attendance/history?month=YYYY-MM` | daftar absensi |
| GET | `/attendance/today` | absensi hari ini |
| GET | `/time` | `{ now: <epoch ms> }` untuk sinkron jam |

Token dari `location-check` **wajib** dikirim saat punch. Backend harus:
- menghitung jarak sendiri (jangan percaya `inside` dari client),
- memvalidasi TTL token dan mencocokkan koordinat saat punch,
- menempel watermark otoritatif dan menyimpan foto di object storage.

**Aturan absen berulang:** tombol absen tidak dikunci di frontend. User boleh
mengirim absen masuk/pulang lebih dari sekali (mis. salah klik). Saat menyimpan,
backend memakai **jam masuk paling awal** dan **jam pulang paling akhir** untuk
setiap tanggal. Absen pulang tanpa absen masuk tetap dicatat, lalu ditandai
sebagai anomali/tanpa masuk pada laporan.

## Deploy ke GitHub Pages

- Repo ini memakai workflow `.github/workflows/deploy-pages.yml` yang mengunggah
  seluruh isi repo.
- Di GitHub: **Settings → Pages → Source: GitHub Actions**.
- Semua path sudah relatif, jadi aman untuk project site (`/nama-repo/`).
- `.nojekyll` sudah disertakan.
- `config.js` bisa diganti tanpa rebuild.
- Jangan taruh secret apa pun di frontend.
- Peta memakai tile OpenStreetMap. Untuk trafik produksi yang ramai, ganti ke
  tile provider berbayar atau self-host agar tidak melanggar usage policy OSM.

## Catatan keamanan

- Token akses sebaiknya disimpan di memori, bukan `localStorage`.
- Jangan memakai `innerHTML` untuk data dari API. Kode ini hanya memakai
  `innerHTML` untuk ikon statis.
- PIN hanya dikirim ke backend lewat HTTPS.
- Tambahkan CSP di GitHub Pages bila memungkinkan.
