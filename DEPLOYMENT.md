# Deployment Guide

Panduan deploy ke VPS. Yang perlu diinstal di VPS hanya **Docker** (+ git). FFmpeg,
Node.js, dan Caddy semuanya sudah dibungkus dalam container — tidak perlu diinstal
manual di host.

---

## 1. Architecture

Two containers, started by `docker compose`:

```
Internet ──443/80──> [ caddy ]  ──:3000──>  [ app ]
                      auto-TLS,             Node + ffmpeg
                      reverse proxy         (non-root, mem/cpu capped)
```

- **caddy** — terminates HTTPS (automatic Let's Encrypt cert), proxies to the app,
  streams SSE without buffering, enforces the 210 MB upload body limit.
- **app** — the converter (Fastify + ffmpeg baked in). Only reachable through Caddy.
  Temp files live on an ephemeral disk volume that the app clears on every boot.

---

## 2. What you need on the VPS

| Requirement | Detail |
|-------------|--------|
| OS | Ubuntu 22.04/24.04 or Debian 12 (any modern Linux works) |
| Specs | 1–2 vCPU, 2 GB RAM, CPU-only — tuned for this in `docker-compose.yml` |
| Disk | ≥ 5 GB free. The disk guard rejects jobs unless ≥ 800 MB is free in the work volume |
| Software | **Docker Engine + Docker Compose plugin**, and **git** (to fetch the code) |
| Network | A **domain name** with a DNS **A record → VPS public IP** (Caddy needs it for TLS) |
| Firewall | Inbound **TCP 80 and 443** open. (SSH 22 for you.) |

> ffmpeg, ffprobe, Node.js, and Caddy are **not** installed on the host — they ship
> inside the images.

---

## 3. One-time VPS setup

SSH into the VPS, then:

### 3a. Install Docker + Compose plugin

```bash
# Official convenience script (Ubuntu/Debian)
curl -fsSL https://get.docker.com | sudo sh

# Run docker without sudo (log out/in afterwards, or run `newgrp docker`)
sudo usermod -aG docker "$USER"

# Verify
docker --version
docker compose version     # must print v2.x (the Compose plugin)
sudo apt-get install -y git
```

### 3b. Open the firewall (if `ufw` is enabled)

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

### 3c. Point DNS at the VPS

Create an **A record** for your domain (e.g. `converter.example.com`) pointing to the
VPS's public IPv4. Wait until it resolves:

```bash
dig +short converter.example.com    # should print your VPS IP
```

Caddy cannot obtain a TLS certificate until DNS resolves and ports 80/443 are reachable.

---

## 4. Deploy

```bash
# 1. Get the code (use the branch that holds the app)
git clone <your-repo-url> converter
cd converter
git checkout video-converter        # until merged to main

# 2. Configure (a .env file next to docker-compose.yml is picked up automatically)
cat > .env <<'EOF'
DOMAIN=converter.example.com
# Leave empty for OPEN access, or set a shared password to gate the app:
ACCESS_PASSWORD=
EOF

# 3. Build the image and start (detached)
docker compose up -d --build
```

That's it. On first start Caddy fetches a certificate for `$DOMAIN` automatically.
Open `https://converter.example.com` in a browser.

> Build takes a few minutes the first time (installs ffmpeg into the image).

---

## 5. Configuration reference

Set these in `.env` (or the `environment:` block of `docker-compose.yml`). Defaults
are tuned for a small VPS.

| Variable | Default | Meaning |
|----------|---------|---------|
| `DOMAIN` | _(required)_ | Public hostname; Caddy issues TLS for it |
| `ACCESS_PASSWORD` | _(empty)_ | Empty = open access. Set a value to require a shared password |
| `MAX_FILE_SIZE` | `209715200` | Max upload size in bytes (200 MiB) |
| `MAX_DURATION` | `600` | Max input length in seconds |
| `CONCURRENCY` | `1` | Simultaneous conversions — **keep at 1** on 1–2 vCPU |
| `JOB_TIMEOUT_MS` | `2400000` | Per-job wall-clock kill (40 min) |
| `JOB_TTL_MS` | `1800000` | How long an output stays downloadable (30 min) |

Resource caps live in `docker-compose.yml` (`mem_limit: 1500m`, `cpus: 1.5`). Lower
`mem_limit` if Caddy/OS need more headroom; raise `CONCURRENCY` only on a bigger box.

---

## 6. Operating it

```bash
docker compose ps                 # status
docker compose logs -f app        # app logs (conversions, errors)
docker compose logs -f caddy      # TLS / proxy logs
docker compose restart app        # restart just the app
docker compose down               # stop everything
```

**Update to a new version:**

```bash
cd converter
git pull                          # (or git fetch && git checkout <branch>)
docker compose up -d --build      # rebuild + recreate; old temp files are cleared on boot
```

**Backups:** none required — the app stores nothing. Uploads and outputs are deleted
after download / TTL, and the work volume is wiped on every boot.

---

## 7. Verify a deploy

1. `docker compose ps` → both `app` and `caddy` are `running`.
2. `curl -I https://converter.example.com` → `200` and a valid TLS cert.
3. In a browser: drop a small clip, pick a format + resolution, watch the progress
   bar, download the result.
4. `docker compose logs app` shows no errors.

---

## 8. Troubleshooting

| Symptom | Likely cause / fix |
|---------|--------------------|
| Browser shows TLS error / cert not issued | DNS A record not pointing to the VPS yet, or ports 80/443 blocked. Check `dig +short $DOMAIN` and the firewall. Watch `docker compose logs caddy`. |
| Page loads but UI is blank / 404 assets | Image built without the frontend. Rebuild: `docker compose up -d --build`. (The app serves `public/` from the build.) |
| "The server is busy" (503) | Another job is running (concurrency 1) or your IP already has an in-flight job. Wait and retry. |
| "The server is low on temporary space" (503) | Free disk < ~800 MB. Free space or attach a bigger disk. |
| Conversion "failed" for a specific file | Unsupported/corrupt input, or it hit the per-job timeout. Try a shorter clip or a different format. `docker compose logs app` has detail. |
| Want to lock it down | Set `ACCESS_PASSWORD=...` in `.env`, then `docker compose up -d`. Users enter it once (stored in an HttpOnly+Secure cookie). |

---

## 9. Security notes for OPEN access

If you run with an empty `ACCESS_PASSWORD`, anyone with the URL can convert. Built-in
guards: per-IP rate limit on upload/convert, **one in-flight job per IP**, global
concurrency 1, a bounded queue (503 when full), per-job timeout, an ffprobe content
gate (size/duration/resolution), strict option whitelist (no command injection), and a
non-root container with CPU/RAM caps. For anything beyond a trusted handful of users,
set `ACCESS_PASSWORD`.

---

## Appendix — bare-metal (no Docker) alternative

Not recommended (you lose the resource caps and zombie reaping), but possible:

```bash
sudo apt-get install -y ffmpeg nodejs npm   # Node 20+ required
npm ci && npm run build
WORK_DIR=/var/lib/converter/work DOMAIN=... node dist/src/index.js
```

Run it behind your own Caddy/Nginx reverse proxy with TLS, the 210 MB body limit, and
SSE buffering disabled (`flush_interval -1` in Caddy). Use a `systemd` unit with
`MemoryMax=`/`CPUQuota=` to replace the container caps, and run as a non-root user.
