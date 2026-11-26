<div align="center">
  <img src="static/icon.svg" alt="Logo StikSound Lite" width="128" />

  <h1>StikSound Lite — Sound Stiker WA</h1>

  <p>
    <strong>Studio Pembuat Stiker WhatsApp Bergerak &amp; Bersuara 100% Client-Side + Galeri Komunitas 50 Stiker Terbaru</strong><br />
    <em>Aplikasi Web Mobile-First yang Ringan, Cepat, dan Kaya Fitur — Mengubah Gambar (PNG/JPG/WebP), GIF Animasi, maupun Video Klip (MP4/MOV/WebM) + Audio Pribadi / Rekaman Mic Menjadi Stiker WA Bersuara Lengkap dengan Filter Meme Jadul (3GP, Buriq 144p, Bloom Gelap), Hapus Latar Otomatis, serta Dashboard Monitoring VPS Realtime (/admin).</em>
  </p>

  <p>
    <a href="https://stiksound.heyalk.com" target="_blank">
      <img src="https://img.shields.io/badge/Live_Website-stiksound.heyalk.com-16A34A?style=for-the-badge&logo=googlechrome&logoColor=FACC15" alt="Website Live Deploy" />
    </a>
    <img src="https://img.shields.io/badge/Node.js-22_Native_HTTP-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 22" />
    <img src="https://img.shields.io/badge/Vite-ES2022_Bundle-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite" />
    <img src="https://img.shields.io/badge/WebCodecs-H.264_%2B_AAC_MP4-0F172A?style=for-the-badge&logo=html5&logoColor=FACC15" alt="WebCodecs MP4" />
    <img src="https://img.shields.io/badge/Canvas_2D-512x512_Compositor-E34F26?style=for-the-badge&logo=css3&logoColor=white" alt="Canvas 2D" />
    <img src="https://img.shields.io/badge/Web_Audio-Waveform_%26_Pitch-7C3AED?style=for-the-badge&logo=webaudio&logoColor=white" alt="Web Audio API" />
    <img src="https://img.shields.io/badge/VPS_RAM-~18_MB_Zero_FFmpeg-065F46?style=for-the-badge&logo=linux&logoColor=22C55E" alt="Zero FFmpeg VPS" />
  </p>

  <p>
    🌐 <strong>Alamat Website Resmi (Live Deploy):</strong> <a href="https://stiksound.heyalk.com">https://stiksound.heyalk.com</a>
  </p>
</div>

---

<p align="center">
  <img src="docs/screenshots/01-hero-studio.png" alt="Beranda Studio StikSound Lite" width="100%" />
</p>

<p align="center">
  <sub><strong>StikSound Lite (stiksound.heyalk.com)</strong> dirancang dengan estetika <em>Playful Tactile Sticker Sheet</em> (terang &amp; gelap) tanpa beban <em>AI-slop</em> — seluruh proses crop 1:1, hapus latar polos, filter meme buriq/3GP, pemotongan gelombang suara, dan encoding MP4/WebP berjalan 100% di browser pengguna.</sub>
</p>

---

## Mengapa StikSound Lite Dibangun?

Pembuat stiker berbasis server konvensional sering kali lambat saat mengantre proses FFmpeg, membebani CPU/RAM VPS hingga *down* saat ramai pengunjung, serta memiliki antarmuka yang membingungkan di layar ponsel. **StikSound Lite** mengadopsi arsitektur pemrosesan *client-side* yang terinspirasi dari [SilverFeit/StikSound](https://github.com/SilverFeit/StikSound), lalu memperluasnya dengan ergonomi *mobile-first* dan fitur kultur meme Indonesia:

| Keunggulan Utama | Dampak Nyata bagi Pengguna &amp; Infrastruktur Server VPS |
| :--- | :--- |
| ⚡ **100% Client-Side Rendering (Zero-FFmpeg di Server)** | Seluruh decode GIF/video, compositing `512×512`, *offline audio rendering* 48 kHz, dan muxing H.264/AAC berjalan di browser HP/PC pengguna — **CPU VPS tetap ~0%** dan pemakaian **RAM hanya ~18 MB**. |
| 📌 **Sticky Preview Dock &amp; Ergonomi Jempol (Mobile-First)** | Kanvas pratinjau stiker, tombol `Ganti File` / `▶ Putar` / `Loop`, tombol `↶ Undo` / `↷ Redo`, serta 3 tab utama (`Crop & Edit`, `Suara & Trim`, `Ekspor`) menempel (*sticky*) di atas layar saat pengguna men-scroll kontrol di bawahnya. |
| 🎞️ **Trimmer Klip &amp; Waveform Ber-Handle Kurung Rounded (`[ ... ]`)** | Pemotong durasi video/GIF bergaya *filmstrip* dan pemotong gelombang suara (*waveform*) memiliki *handle* kurung membulat yang responsif disentuh di HP (`5 detik` atau `10 detik`). |
| 🗿 **Filter Meme Jadul &amp; Buriq + Slider Intensitas** | Dilengkapi 7 preset khas meme (`Normal`, `3GP Jadul`, `Buriq 144p`, `Bloom Gelap`, `Deep Fried`, `HP 2009`, `Horror B&W`) beserta slider **Intensitas Filter**, **Cerah/Gelap**, **Saturasi**, dan **Efek Blur** pada gambar maupun teks. |
| 🔥 **Galeri Komunitas 50 Stiker Terbaru (Auto-Prune FIFO)** | Grid 3 kolom interaktif di bagian bawah halaman: ketuk stiker untuk langsung memutar video + suara (*inline loop*), unduh 1-klik, dan fitur moderasi komunitas dengan penyimpanan disk terkunci maksimal 50 stiker terbaru. |
| 🛡️ **Dashboard `/admin` Realtime, Kesehatan VPS &amp; Timer Iklan** | Panel komando terproteksi password di `/admin` untuk memantau pengunjung *online*, RAM/CPU VPS, aktivitas *live*, moderasi galeri, serta konfigurasi **Pop-up Iklan &amp; Garis Timer (5–15 detik)** sebelum ekspor. |

---

## Galeri Fitur &amp; Antarmuka

### 1. Editor Visual, Crop 1:1, Bentuk Die-Cut &amp; Filter Meme Jadul

Begitu pengguna mengunggah gambar, GIF animasi, atau video klip, kanvas `512×512` langsung menampilkan pratinjau interaktif yang mendukung *drag*, *pinch-to-zoom*, rotasi, penghapus latar polos (*flood-fill client-side*), teks meme ber-outline, efek blur, hingga filter meme jadul.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/02-crop-visual.png" alt="Editor Visual Crop dan Bentuk Stiker" />
      <p align="center"><strong>Crop 1:1, Bentuk Squircle &amp; Garis Tepi Die-Cut</strong><br /><sub>Pengaturan bentuk stiker (Squircle, Rounded, Bulat, Kotak), ketebalan garis tepi putih, bayangan, zoom, putar, dan hapus latar polos langsung di browser.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/03-filter-meme-jadul.png" alt="Filter Meme Jadul 3GP dan Buriq 144p" />
      <p align="center"><strong>Filter Meme Jadul, Buriq 144p &amp; Kontrol Intensitas</strong><br /><sub>Preset instan 3GP Jadul, Buriq 144p, Bloom Gelap, Deep Fried, HP 2009, dan Horror B&amp;W lengkap dengan slider intensitas, kecerahan, dan saturasi.</sub></p>
    </td>
  </tr>
</table>

---

### 2. Ekspor MP4 / WebP Lokal &amp; Galeri Publik 50 Stiker Terbaru

Hasil stiker dapat diunduh sebagai **MP4 H.264/AAC (512×512)** agar suara dan animasinya berjalan di WhatsApp, atau **WebP Statis (≤ 100 KB)**. Stiker yang dibagikan akan tampil di galeri **Baru Saja Dibuat** (3 kolom) dengan pemutaran suara langsung (*inline*).

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/04-ekspor-publik.png" alt="Tab Ekspor MP4 dan WebP Lokal" />
      <p align="center"><strong>Ekspor Lokal WebCodecs MP4 &amp; WebP ≤ 100 KB</strong><br /><sub>Render 100% di perangkat pengguna dengan penamaan file ringkas, opsi tampilkan ke galeri terbaru, tombol Bagikan (Web Share API), dan Simpan Lagi.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/06-galeri-publik.png" alt="Galeri Publik 3 Grid Baru Saja Dibuat" />
      <p align="center"><strong>Galeri Publik 3-Grid (Limit 50 Stiker FIFO)</strong><br /><sub>Cukup ketuk stiker atau ikon suara di pojok kanan bawah untuk memutar video + suara langsung, ikon kiri bawah untuk unduh, dan ikon silang untuk moderasi bersama.</sub></p>
    </td>
  </tr>
</table>

---

### 3. Dashboard `/admin` Realtime, Kesehatan VPS &amp; Pop-up Iklan Timer (5–15 Detik)

Pemilik server dapat mengakses `/admin` secara manual menggunakan autentikasi password untuk memantau kesehatan VPS (`RAM App Node.js`, `Total RAM VPS`, `CPU Load`, `Disk Stiker`), trafik pengunjung *realtime*, moderasi stiker, serta menyalakan/mematikan **Pop-up Iklan &amp; Garis Timer (5–15 detik)** sebelum pengguna mengekspor stiker.

<p align="center">
  <img src="docs/screenshots/05-admin-dashboard.svg" alt="Halaman Admin Monitoring VPS dan Kontrol Iklan" width="56%" />
</p>

---

## Arsitektur Sistem &amp; Tech Stack

<p align="center">
  <img src="https://skillicons.dev/icons?i=nodejs,vite,html,css,js,nginx,docker,linux&perline=8" alt="Tech Stack Icons" />
</p>

```mermaid
flowchart LR
    subgraph Browser["📱 Browser Pengguna (100% Media Processing)"]
        A["Gambar / GIF / Video + Audio"] --> B["Canvas 512x512 Compositor<br/>(Crop, BG Remove, Blur, Filter 3GP/Buriq)"]
        A --> C["Web Audio &amp; OfflineAudioContext<br/>(Waveform Trim, Boost 200%, Pitch, Mix)"]
        B & C --> D["WebCodecs H.264 + AAC<br/>mp4-muxer / WebP &lt;= 100 KB"]
    end

    subgraph VPS["🖥️ VPS Server (stiksound.heyalk.com · ~18 MB RAM)"]
        E["Nginx Reverse Proxy (SSL HTTP/2)<br/>Rate Limit Mutasi &amp; Static Cache"]
        F["Node.js Native HTTP Server<br/>Magic-Byte Check + Async Mutex"]
        G[("Rolling FIFO Store<br/>Maks. 50 Stiker Terbaru<br/>Auto-Delete File ke-51+")]
        H["Admin &amp; Telemetry Engine (/admin)<br/>VPS Health · Live Feed · Ad Timer 5-15s"]
        E --> F
        F --> G
        F --> H
    end

    D -- "1. Unduh Lokal Instan" --> I["WhatsApp / Galeri Perangkat"]
    D -. "2. Publish ke Galeri (&lt;= 2.5 MB)" .-> E
```

| Lapisan | Teknologi &amp; Modul | Peran dalam Sistem |
| :--- | :--- | :--- |
| **App Shell &amp; UI** | `index.html`, `src/styles/main.css` (`Plus Jakarta Sans` + `JetBrains Mono`) | Antarmuka *Playful Tactile Sticker Sheet* (mode terang &amp; gelap), *sticky preview dock*, akordeon ringkas, dan grid galeri 3 kolom |
| **Decoder &amp; BG Removal** | `src/media/visualLoader.js`, `src/media/bgRemoval.js`, `gifuct-js` | Decode gambar statis, Animated GIF/WebP (`ImageDecoder` + fallback `gifuct-js`), ekstraksi audio video, &amp; penghapus latar *flood-fill* |
| **Compositor &amp; Filter** | `src/editor/canvasRenderer.js`, `src/editor/cropController.js`, `src/editor/clipTrimmer.js` | Render `512×512` 60fps, *die-cut outline*, teks meme, efek blur, filter `3GP`/`Buriq`/`Bloom Gelap`, serta *filmstrip clip trimmer* |
| **Audio &amp; Synced Player** | `src/media/audioEngine.js`, `src/editor/waveformTrimmer.js`, `src/editor/player.js` | Rekam mikrofon, *waveform trimmer*, *boost* 200% dengan *compressor*, *speed/pitch*, *fade in/out*, *mix* audio, &amp; *offline render* 48 kHz |
| **Client-Side Exporter** | `src/export/videoExporter.js`, `src/export/webpExporter.js`, `mp4-muxer` | Encoding MP4 H.264/AAC via WebCodecs (`fastStart`) + fallback `MediaRecorder`, serta kompresi WebP adaptif `≤ 100 KB` |
| **Backend &amp; FIFO Store** | `server/index.js`, `server/store.js`, `server/validate.js` | Server HTTP native Node.js tanpa framework berat, validasi *magic-byte*, *rate-limiter*, HTTP `Range` streaming, &amp; *auto-prune* 50 stiker |
| **Dashboard `/admin`** | `server/admin.js`, `static/admin.html` | Autentikasi admin (cookie `HttpOnly` + HMAC token), pantauan RAM/CPU VPS, *live feed* interaksi, kontrol fitur, &amp; pop-up iklan timer 5–15 detik |

---

## Ringkasan Endpoint &amp; Rute Sistem

| Rute / Endpoint | Akses | Fungsi Utama |
| :--- | :--- | :--- |
| **`/`** | Publik | Studio utama pembuat stiker WA bersuara + Galeri Publik 50 Stiker Terbaru |
| **`/admin`** | Password Admin | Dashboard mobile-first untuk memantau kesehatan VPS, trafik *realtime*, moderasi stiker, &amp; setelan iklan timer |
| **`GET /api/recent`** | Publik | Mengambil daftar maksimal 50 stiker terbaru dari *Rolling FIFO Store* |
| **`POST /api/publish`** | Publik (Rate-Limited) | Mengunggah hasil render stiker (`≤ 2.5 MB` MP4/WebM + `≤ 150 KB` WebP) dengan validasi *magic bytes* &amp; auto-prune item ke-51+ |
| **`DELETE /api/recent/:id`** | Publik / Admin | Menghapus stiker tidak pantas dari daftar beserta file fisiknya di disk VPS |
| **`GET /api/config`** | Publik | Mengambil konfigurasi aktif (status &amp; durasi timer iklan ekspor, teks alert galeri, status tombol donate) |
| **`POST /api/track`** | Publik | Mencatat telemetri ringan aktivitas pengguna untuk ditampilkan secara *realtime* di `/admin` |
| **`GET /api/admin/overview`** | Admin Auth | Mengembalikan metrik kesehatan VPS (RAM, CPU load, uptime, disk), penghitung interaksi, *live feed*, &amp; daftar galeri |
| **`PUT /api/admin/config`** | Admin Auth | Menyimpan perubahan fitur web, batas galeri, teks alert, password admin, serta konfigurasi iklan &amp; timer (5–15 detik) |
| **`POST /api/admin/ad-image`** | Admin Auth | Mengunggah gambar banner iklan sponsor (PNG/JPG/WebP `≤ 2 MB`) untuk ditampilkan pada pop-up timer sebelum ekspor |

---

## Panduan Menjalankan &amp; Deployment VPS

### 1. Menjalankan Secara Lokal

```bash
# Install devDependencies (Vite, mp4-muxer, gifuct-js)
npm install

# Build frontend statis ke folder public/
npm run build

# Jalankan 8 automated test suite backend
npm test

# Jalankan server (default http://localhost:3000)
npm start
```

### 2. Deployment Produksi (`stiksound.heyalk.com`)

```bash
git clone https://github.com/JundyAlka/stiksound-lite.git /var/www/stiksound-lite
cd /var/www/stiksound-lite
PORT=3002 pm2 start server/index.js --name stiksound-lite
pm2 save

# Pasang konfigurasi Nginx high-traffic & aktifkan SSL Let's Encrypt
sudo cp nginx.conf /etc/nginx/sites-available/stiksound.heyalk.com
sudo ln -sf /etc/nginx/sites-available/stiksound.heyalk.com /etc/nginx/sites-enabled/stiksound.heyalk.com
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d stiksound.heyalk.com
```

---

## Apresiasi &amp; Kredit

- **Inspirasi Arsitektur Client-Side**: Terima kasih kepada [**SilverFeit/StikSound**](https://github.com/SilverFeit/StikSound) atas ide dasar pemrosesan stiker bersuara 100% di sisi browser menggunakan WebCodecs &amp; Web Audio API.
- **Pengembangan, UI/UX Mobile-First, Filter Meme &amp; Infrastruktur**: Dikembangkan oleh **[@JundyAlka](https://github.com/JundyAlka)** (**heyalkstore**) — Live di [**https://stiksound.heyalk.com**](https://stiksound.heyalk.com).
