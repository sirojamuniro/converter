# Panduan Deployment

Panduan deploy ke VPS. Yang perlu diinstal di VPS hanya **Docker** (+ git). FFmpeg,
Node.js, dan Caddy semuanya sudah dibungkus dalam container — tidak perlu diinstal
manual di host.

---

## 1. Arsitektur

Dua container, dijalankan menggunakan `docker compose`:

```
Internet ──443/80──> [ caddy ]  ──:3000──>  [ app ]
                      auto-TLS,             Node + ffmpeg
                      reverse proxy         (non-root, mem/cpu dibatasi)
```

- **caddy** — menangani terminasi HTTPS (sertifikat Let's Encrypt otomatis), melakukan proxy ke aplikasi, mengalirkan SSE tanpa buffering, serta menegakkan batas ukuran unggahan sebesar 210 MB.
- **app** — konverter video (Fastify + ffmpeg yang sudah terintegrasi). Hanya dapat diakses melalui Caddy. File sementara (temp files) disimpan pada volume disk efemeril (ephemeral) yang akan dihapus otomatis oleh aplikasi setiap kali dijalankan (boot).

---

## 2. Kebutuhan pada VPS

| Persyaratan | Detail |
|-------------|--------|
| Sistem Operasi | Ubuntu 22.04/24.04 atau Debian 12 (distribusi Linux modern apa pun dapat digunakan) |
| Spesifikasi | 1–2 vCPU, 2 GB RAM, hanya CPU — telah dikonfigurasi di `docker-compose.yml` |
| Penyimpanan | Sisa ruang ≥ 5 GB. Disk guard akan menolak proses konversi jika ruang bebas di work volume < 800 MB |
| Perangkat Lunak | **Docker Engine + plugin Docker Compose**, serta **git** (untuk mengunduh kode) |
| Jaringan | Nama **domain** dengan DNS **A record → IP Publik VPS** (dibutuhkan Caddy untuk TLS) |
| Firewall | Port masuk **TCP 80 dan 443** terbuka. (Port SSH 22 untuk akses Anda sendiri.) |

> ffmpeg, ffprobe, Node.js, dan Caddy **tidak** perlu diinstal pada VPS host — semua sudah termasuk di dalam docker image.

---

## 3. Setup VPS Pertama Kali

Lakukan koneksi SSH ke VPS, lalu jalankan:

### 3a. Instal Docker + Plugin Compose

```bash
# Script instalasi resmi (Ubuntu/Debian)
curl -fsSL https://get.docker.com | sudo sh

# Jalankan docker tanpa sudo (keluar dan masuk kembali setelah ini, atau jalankan newgrp docker)
sudo usermod -aG docker "$USER"

# Verifikasi
docker --version
docker compose version     # harus menampilkan versi v2.x (Plugin Compose)
sudo apt-get install -y git
```

### 3b. Buka Firewall (jika `ufw` aktif)

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

### 3c. Arahkan DNS ke VPS

Buat **A record** untuk domain Anda (misalnya `converter.example.com`) yang mengarah ke IPv4 publik VPS Anda. Tunggu sampai DNS terhubung (resolve):

```bash
dig +short converter.example.com    # harus menampilkan IP VPS Anda
```

Caddy tidak dapat memperoleh sertifikat TLS hingga DNS terhubung dan port 80/443 dapat diakses secara publik.

---

## 4. Penerapan (Deploy)

```bash
# 1. Unduh kode (gunakan branch yang berisi kode aplikasi)
git clone <your-repo-url> converter
cd converter
git checkout video-converter        # hingga di-merge ke main

# 2. Konfigurasi (file .env di samping docker-compose.yml akan dibaca secara otomatis)
cat > .env <<'EOF'
DOMAIN=converter.example.com
# Biarkan kosong untuk akses TERBUKA, atau atur sandi bersama untuk membatasi akses aplikasi:
ACCESS_PASSWORD=
EOF

# 3. Build docker image dan jalankan (mode detached/background)
docker compose up -d --build
```

Selesai. Saat pertama kali dijalankan, Caddy akan mengambil sertifikat TLS untuk `$DOMAIN` secara otomatis.
Buka `https://converter.example.com` di browser Anda.

> Proses build memerlukan waktu beberapa menit pada pertama kali (menginstal ffmpeg ke dalam image).

---

## 5. Referensi Konfigurasi

Atur variabel ini di file `.env` (atau di bagian `environment:` pada `docker-compose.yml`). Nilai default disesuaikan untuk VPS berspesifikasi rendah.

| Variabel | Default | Arti / Fungsi |
|----------|---------|---------------|
| `DOMAIN` | _(wajib)_ | Nama host publik; Caddy akan menerbitkan sertifikat TLS untuk ini |
| `ACCESS_PASSWORD` | _(kosong)_ | Kosong = akses terbuka. Isi nilai untuk mengaktifkan proteksi kata sandi bersama |
| `MAX_FILE_SIZE` | `209715200` | Batas ukuran unggahan maksimum dalam satuan byte (200 MiB) |
| `MAX_DURATION` | `600` | Batas durasi video input maksimum dalam detik (10 menit) |
| `CONCURRENCY` | `1` | Jumlah konversi simultan — **tetap gunakan nilai 1** pada 1–2 vCPU |
| `JOB_TIMEOUT_MS` | `2400000` | Batas waktu mati proses per tugas (40 menit) |
| `JOB_TTL_MS` | `1800000` | Durasi file hasil konversi tetap dapat diunduh (30 menit) |

Batasan sumber daya diatur dalam `docker-compose.yml` (`mem_limit: 1500m`, `cpus: 1.5`). Turunkan batas `mem_limit` jika Caddy/OS membutuhkan lebih banyak ruang memori; naikkan nilai `CONCURRENCY` hanya jika server Anda memiliki spesifikasi lebih tinggi.

---

## 6. Pengoperasian Aplikasi

```bash
docker compose ps                 # memeriksa status container
docker compose logs -f app        # logs aplikasi (proses konversi, error)
docker compose logs -f caddy      # logs TLS / reverse proxy
docker compose restart app        # merestart aplikasi saja
docker compose down               # menghentikan seluruh layanan
```

**Memperbarui ke Versi Baru:**

```bash
cd converter
git pull                          # (atau git fetch && git checkout <branch>)
docker compose up -d --build      # build ulang + jalankan kembali; file sementara lama akan dihapus saat boot
```

**Cadangan (Backups):** tidak diperlukan — aplikasi tidak menyimpan data secara permanen. File unggahan dan hasil konversi akan dihapus secara berkala sesuai TTL atau setelah diunduh, dan work volume dibersihkan setiap kali booting.

---

## 7. Verifikasi Deployment

1. `docker compose ps` → pastikan layanan `app` dan `caddy` berada dalam status `running`.
2. `curl -I https://converter.example.com` → mengembalikan status `200` dan sertifikat TLS yang valid.
3. Melalui browser: unggah klip video kecil, pilih format + resolusi, perhatikan progress bar, lalu unduh hasilnya.
4. `docker compose logs app` untuk memastikan tidak ada pesan error.

---

## 8. Penanganan Masalah (Troubleshooting)

| Gejala Masalah | Kemungkinan Penyebab / Solusi |
|----------------|-------------------------------|
| Browser menampilkan TLS error / sertifikat tidak terbit | DNS A record belum mengarah ke VPS, atau port 80/443 diblokir. Periksa menggunakan `dig +short $DOMAIN` dan pengaturan firewall. Periksa logs melalui `docker compose logs caddy`. |
| Halaman dimuat tetapi UI kosong / aset 404 | Docker image dibuat tanpa build frontend. Jalankan ulang build: `docker compose up -d --build`. (Aplikasi menyajikan file dari `/public` hasil kompilasi). |
| "The server is busy" (503) | Tugas lain sedang berjalan (concurrency 1) atau IP Anda sudah memiliki tugas aktif. Tunggu dan coba lagi. |
| "The server is low on temporary space" (503) | Sisa ruang penyimpanan bebas < ~800 MB. Kosongkan ruang penyimpanan atau gunakan kapasitas disk yang lebih besar. |
| Konversi "failed" untuk file tertentu | File input tidak didukung/rusak, atau durasi melampaui batas waktu per-job. Coba klip video yang lebih pendek atau format yang berbeda. Periksa detail masalah di `docker compose logs app`. |
| Ingin membatasi akses (mengunci aplikasi) | Tentukan nilai `ACCESS_PASSWORD=...` di `.env`, kemudian jalankan `docker compose up -d`. Pengguna hanya perlu memasukkan sandi satu kali (disimpan di cookie berjenis HttpOnly + Secure). |

---

## 9. Catatan Keamanan untuk Akses TERBUKA

Jika Anda menjalankan aplikasi dengan `ACCESS_PASSWORD` kosong, siapa pun yang memiliki URL dapat melakukan konversi. Pengamanan bawaan meliputi: batasan rate-limit per IP pada proses unggah/konversi, **maksimal satu proses aktif per IP**, konkurensi global bernilai 1, antrean terbatas (mengembalikan 503 jika antrean penuh), batas waktu per tugas (timeout), filter konten oleh ffprobe (memeriksa ukuran/durasi/resolusi), opsi parameter yang ketat (untuk mencegah command injection), serta container non-root dengan pembatasan alokasi CPU/RAM. Jika digunakan di luar kelompok pengguna terpercaya, disarankan untuk mengisi `ACCESS_PASSWORD`.

---

## Lampiran — Alternatif Bare-metal (Tanpa Docker)

Metode ini tidak direkomendasikan karena hilangnya pembatasan alokasi sumber daya sistem dan pembersihan proses mati secara otomatis (zombie reaping), namun dapat dilakukan dengan cara:

```bash
sudo apt-get install -y ffmpeg nodejs npm   # Membutuhkan Node.js versi 20 ke atas
npm ci && npm run build
WORK_DIR=/var/lib/converter/work DOMAIN=... node dist/src/index.js
```

Jalankan aplikasi ini di belakang reverse proxy Anda sendiri (seperti Caddy/Nginx) dengan TLS aktif, batas unggahan 210 MB, dan penonaktifan buffering SSE (`flush_interval -1` pada Caddy). Gunakan unit `systemd` dengan konfigurasi `MemoryMax=`/`CPUQuota=` sebagai pengganti batasan container, dan jalankan sebagai pengguna non-root.
