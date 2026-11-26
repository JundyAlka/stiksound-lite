# StikSound Lite — Web Pembuat Sound Stiker WhatsApp

> **Live Demo:** [**https://stiksound.heyalk.com**](https://stiksound.heyalk.com)  
> Buat stiker WhatsApp bergerak & bersuara dari **Gambar (PNG/JPG/WebP), GIF Animasi, maupun Video Klip (MP4/MOV/WebM)** + **Audio Pribadi / Rekaman Mic** — **100% diproses di browser (client-side)** tanpa membebani server VPS dan tanpa watermark.

Terinspirasi dari arsitektur [SilverFeit/StikSound](https://github.com/SilverFeit/StikSound), **StikSound Lite** dirancang ulang dengan fokus utama pada **kecepatan di HP (mobile-first)**, fitur kreatif ala kultur meme Indonesia (*Filter 3GP Jadul, Buriq 144p, Bloom Gelap, Deep Fried*), serta **Galeri Publik 50 Stiker Terbaru** yang super hemat resource VPS.

---

## Fitur Utama

### 1. Input Visual & Klip Serba Bisa (Gambar, GIF, Video)
- **Multi-Format & Validasi Magic Bytes**: Mendukung unggah langsung dari galeri HP, *drag & drop*, maupun *paste* (`Ctrl+V`) untuk **PNG, JPG, WebP, Animated GIF, Animated WebP**, serta **Video Klip (MP4, MOV, WebM)** hingga 25 MB.
- **Sticky Live Preview (`512×512`)**: Kanvas pratinjau otomatis tetap menempel (*sticky*) di bagian atas layar bersama 3 tab navigasi (`Crop & Edit` | `Suara & Trim` | `Ekspor`) saat pengguna men-scroll kontrol edit di bawahnya.
- **Pemotong Klip Visual Bergaya Filmstrip**: Potong durasi *Start–End* video/GIF langsung dengan *handle* kurung membulat (`[ ... ]`), atur **Kecepatan Visual (`0.5x–2.0x`)**, dan aktifkan **Auto-Loop Visual** agar durasi visual selalu sinkron dengan audio.

### 2. Editor Stiker, Teks, Blur & Filter Meme Jadul
- **Crop & Posisi 1:1 Interaktif**: Geser 1 jari (*pan*), cubit 2 jari (*pinch-to-zoom*), putar bebas (`-180°` s/d `+180°`) atau `90°`, balik horizontal (*flip*), mode *Penuh/Fit*, dan ketuk 2× untuk reset cepat.
- **Bentuk & Tepian Die-Cut**: Pilihan bentuk `Squircle`, `Rounded`, `Bulat`, atau `Kotak` lengkap dengan **Garis Tepi Putih (Outline)** khas stiker WA, warna tepi kustom, padding, dan bayangan halus.
- **Hapus Latar Polos (100% Client-Side)**: Algoritma *flood-fill + edge feathering* langsung di Canvas browser — bisa **Auto Hapus Pinggir** 1-klik atau **Ketuk Warna Latar** (*eyedropper*) dengan slider toleransi.
- **Teks & Efek Blur**: Tambahkan teks meme (`Outline Meme`, `Label Stiker`, `Tebal Bayangan`) dengan pengaturan ukuran, warna, posisi, **Blur Teks (`0–10 px`)**, serta **Blur Gambar/Video (`0–16 px`)**.
- **Filter Meme & Buriq + Kontrol Intensitas**:
  - Preset: `Normal`, `3GP Jadul` (*pixelated 72p + scanlines*), `Buriq 144p` (*crunchy 50p*), `Bloom Gelap`, `Deep Fried`, `HP 2009`, dan `Horror B&W`.
  - Dilengkapi slider **Intensitas Filter (`0–100%`)**, **Cerah / Gelap (`40–180%`)**, dan **Saturasi Warna (`0–250%`)**.
- **Global Undo & Redo**: Tombol `↶` dan `↷` (serta `Ctrl+Z` / `Ctrl+Y`) untuk mengembalikan semua langkah editan, ditambah tombol **`Reset`** di pojok kanan atas setiap grup pengaturan.

### 3. Studio Audio & Synced Loop
- **Sumber Audio Fleksibel**: Gunakan **Suara Asli Video**, **Ganti Audio**, **Gabung (Mix)** suara video + audio tambahan, unggah file audio (**MP3, WAV, OGG, M4A, FLAC**), atau **Rekam Suara (Mic)** langsung di browser.
- **Waveform Trimmer (`5 detik` | `10 detik`)**: Potong bagian suara paling pas pada visualisasi gelombang interaktif.
- **Efek Suara Lengkap**: **Volume & Boost (`0–200%`)** dengan *safety compressor/limiter*, **Speed / Pitch (`0.75x–1.5x`)** untuk efek suara *chipmunk* atau *slow-mo*, **Fade In / Fade Out**, dan **Geser Sinkronisasi (Audio Offset)**.

### 4. Ekspor Lokal Cepat & Galeri Publik 50 Terbaru
- **Ekspor Video Stiker Bersuara (`MP4 512×512`)**: Dirender 100% di browser pengguna memakai **WebCodecs (`VideoEncoder` H.264 + `AudioEncoder` AAC 48 kHz) + `mp4-muxer`** (`fastStart`), dengan *fallback* otomatis ke `Canvas.captureStream(30)` + `MediaRecorder`. Siap diimpor ke WhatsApp lewat tombol *Stiker → Buat (+)*.
- **Ekspor Stiker Statis (`WebP ≤ 100 KB`)**: Kompresi adaptif otomatis hingga ukuran file dijamin `≤ 100 KB`.
- **Galeri Publik "Baru Saja Dibuat" (Rolling 50 Stiker)**:
  - Grid 3 kolom responsif dengan pemutaran video + suara langsung (*inline loop*) saat stiker diketuk, tombol unduh cepat, serta moderasi komunitas (tombol hapus `✕` agar pengguna bisa ikut menghapus stiker yang tidak pantas).

---

## Cara Kerja & Arsitektur Ringan (Zero-FFmpeg Server)

```mermaid
flowchart LR
    subgraph Browser["Browser Pengguna (100% Media Processing)"]
        A["Gambar / GIF / Video + Audio"] --> B["Canvas 512x512 Compositor\n(Crop, BG Remove, Blur, Filter Meme)"]
        A --> C["Web Audio / OfflineAudioContext\n(Trim, Boost 200%, Pitch, Mix)"]
        B & C --> D["WebCodecs H.264 + AAC\nmp4-muxer / WebP <= 100KB"]
    end

    subgraph VPS["VPS Server (Node.js 22 + Nginx ~25MB RAM)"]
        E["Nginx Reverse Proxy\n(stiksound.heyalk.com)\nRate Limit & Static Cache"]
        F["Node.js 22 Native HTTP\nMagic-Byte Check + Mutex"]
        G["Rolling FIFO Store\nMaks. 50 Stiker Terbaru\n(Auto-Delete File ke-51+)"]
        E --> F --> G
    end

    D -- "Unduh Langsung (Lokal)" --> H["Perangkat Pengguna / WhatsApp"]
    D -. "Publish ke Terbaru (<= 2.5 MB)" .-> E
```

Karena seluruh proses *decoding*, *cropping*, *background removal*, *waveform*, filter, dan *encoding* MP4/WebP berjalan di perangkat pengguna:
- **CPU VPS ~0%** untuk pemrosesan media (tidak butuh FFmpeg, tidak butuh GPU, tidak butuh worker berat).
- **RAM Backend ~20–30 MB** (Node.js 22 native `node:http` tanpa *framework* berat).
- **Disk VPS Terkunci Permanen (< 100 MB)**: Sistem *Rolling FIFO Queue* hanya menyimpan maksimal **50 stiker terbaru** di `data/recent.json` dan **otomatis menghapus file fisik** (`.mp4`/`.webm` & `.webp`) stiker ke-51 dan seterusnya dari disk.

---

## Struktur Proyek

```text
stiksound-lite/
├── index.html                  # App shell mobile-first
├── vite.config.js              # Bundler frontend ke folder public/
├── src/
│   ├── main.js                 # State utama, Undo/Redo, kontrol UI & ekspor
│   ├── styles/main.css         # Desain tactile light/dark & sticky dock
│   ├── media/
│   │   ├── visualLoader.js     # Decoder Gambar, GIF (ImageDecoder/gifuct-js) & Video
│   │   ├── bgRemoval.js        # Flood-fill background remover client-side
│   │   └── audioEngine.js      # Web Audio API, mic recorder & OfflineAudioContext
│   ├── editor/
│   │   ├── canvasRenderer.js   # Compositor 512x512, die-cut outline, blur & filter meme
│   │   ├── cropController.js   # Multi-touch pan, pinch-zoom & eyedropper
│   │   ├── clipTrimmer.js      # Filmstrip trimmer video/GIF dengan kurung rounded
│   │   ├── waveformTrimmer.js  # Waveform audio trimmer interaktif
│   │   └── player.js           # Master clock sinkronisasi visual + audio loop
│   ├── export/
│   │   ├── videoExporter.js    # WebCodecs H.264/AAC + mp4-muxer & fallback MediaRecorder
│   │   └── webpExporter.js     # Kompresi adaptif WebP <= 100 KB & thumbnail
│   ├── gallery/
│   │   └── publicGallery.js    # Galeri 3-grid 50 stiker terbaru (inline play & moderasi)
│   └── utils/
│       ├── magicBytes.js       # Deteksi magic-byte file di sisi browser
│       └── ui.js               # Toast, modal & pembersih memori (ResourceTracker)
├── static/                     # Aset PWA (manifest.json, sw.js, icon.svg, qris.png)
├── server/
│   ├── index.js                # HTTP server native Node.js 22 + API & Range streaming
│   ├── store.js                # Rolling FIFO 50 stiker + mutex lock + auto-unlink
│   ├── validate.js             # Validasi magic-byte, sanitasi XSS, SSRF & rate limiter
│   └── server.test.js          # Automated test suite (node:test)
├── Dockerfile                  # Multi-stage Node 22 Alpine container
├── docker-compose.yml          # Deployment container (mem_limit 128m)
└── nginx.conf                  # Konfigurasi Nginx high-traffic untuk stiksound.heyalk.com
```

---

## Menjalankan Secara Lokal

Prasyarat: **Node.js 22+**.

```bash
# 1. Install devDependencies (Vite, mp4-muxer, gifuct-js)
npm install

# 2. Build frontend statis ke folder public/
npm run build

# 3. Jalankan unit test backend
npm test

# 4. Jalankan server produksi (default port 3000)
npm start
```

Buka `http://localhost:3000` di browser (atau gunakan `npm run dev` untuk mode pengembangan Vite).

---

## Deployment Produksi di VPS (`stiksound.heyalk.com`)

### Opsi A: Docker Compose (Direkomendasikan)

```bash
git clone https://github.com/JundyAlka/stiksound-lite.git
cd stiksound-lite
mkdir -p data uploads/public
docker compose up -d --build
```

### Opsi B: PM2 / Systemd + Nginx

```bash
git clone https://github.com/JundyAlka/stiksound-lite.git /var/www/stiksound-lite
cd /var/www/stiksound-lite
npm ci
npm run build
PORT=3000 node server/index.js
```

Pasang konfigurasi reverse proxy Nginx dari file `nginx.conf`:

```bash
sudo cp nginx.conf /etc/nginx/sites-available/stiksound.heyalk.com
sudo ln -s /etc/nginx/sites-available/stiksound.heyalk.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# Aktifkan HTTPS otomatis dengan Certbot:
sudo certbot --nginx -d stiksound.heyalk.com
```

### Perlindungan Trafik Tinggi & Keamanan
- **Bebas Hambatan untuk Pengunjung**: Halaman utama, aset `/assets/*`, daftar `GET /api/recent`, dan streaming `/uploads/public/*` dilengkapi *caching* agresif dan **tidak dibatasi oleh rate-limit unggahan**, sehingga ribuan pengunjung bersamaan tetap lancar membuka web dan mengunduh stiker.
- **Rate-Limit Khusus Mutasi**: Hanya endpoint tulis (`POST /api/publish` maks. 5 unggahan / 10 menit / IP) dan hapus (`DELETE /api/recent/:id` maks. 15 / 10 menit / IP) yang dibatasi di level aplikasi dan Nginx (`limit_req_zone`).
- **Validasi Ketat**: Pengecekan *magic-bytes* biner asli (`MP4`, `WebM`, `WebP`), batas keras ukuran payload (`≤ 2.5 MB` video, `≤ 150 KB` thumbnail), sanitasi nama pembuat anti-XSS, dan `X-Content-Type-Options: nosniff`.

---

## Lisensi & Apresiasi

- Arsitektur dasar client-side terinspirasi dari [SilverFeit/StikSound](https://github.com/SilverFeit/StikSound).
- Dikembangkan & dikustomisasi oleh **[@JundyAlka](https://github.com/JundyAlka)** (**heyalkstore**) — [https://stiksound.heyalk.com](https://stiksound.heyalk.com).
