# Video Converter

Self-hosted, ephemeral video converter (resolution + format/codec) for 1–5 users.
No files are stored: uploads and outputs are deleted after download or ~30 min.

## Run (Docker)

```bash
cp .env.example .env            # optional; edit limits
export DOMAIN=converter.example.com   # your DNS A record -> this VPS
export ACCESS_PASSWORD=          # leave empty for open access, or set a shared password
docker compose up -d --build
```

Caddy obtains TLS automatically for `$DOMAIN`. App is never exposed directly.

## Config (env)

| Var | Default | Meaning |
| --- | ------- | ------- |
| `MAX_FILE_SIZE` | 209715200 | Max upload bytes (200 MiB) |
| `MAX_DURATION` | 600 | Max input seconds |
| `CONCURRENCY` | 1 | Simultaneous conversions (keep 1 on a small VPS) |
| `JOB_TIMEOUT_MS` | 2400000 | Wall-clock kill per job |
| `JOB_TTL_MS` | 1800000 | How long output stays downloadable |
| `ACCESS_PASSWORD` | (empty) | If set, requires the shared password |

## Develop

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # requires ffmpeg on PATH
```
