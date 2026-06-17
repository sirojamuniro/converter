# Video Converter (self-hosted, ephemeral) — Design Spec

> Status: **APPROVED** via multi-agent structured review (Skeptic + Constraint
> Guardian + User Advocate critiqued; Arbiter resolved every objection).
> Date: 2026-06-16.

## Context

A self-hosted website to convert videos: change resolution (downscale e.g.
1080p→720p, and basic upscale e.g. 360p→720p, 1080p→2K/4K) and convert between
container/codec formats, with **automatic input detection**. Files are **not**
kept as a library — the app converts, hands the result to the user to download,
then deletes everything. Deploy target: one **small VPS (1–2 vCPU / 2GB RAM,
CPU-only)** for **1–5 users**. Priorities: **simple** + **best performance** at
that scale.

### Locked decisions (Understanding Lock)
- **Upscaling** = Lanczos interpolation (fast, CPU-only). Honest: it enlarges, it
  does not synthesize detail. UI must say so inline.
- **Stack** = Node.js + TypeScript; FFmpeg as subprocess.
- **Input cap** = ~200MB + duration cap (default 10 min, configurable).
- **Access** = open by default, with an **optional default-OFF shared password**
  (`ACCESS_PASSWORD`) as a one-flip safety valve + operational guards.
- **UX** = job + real-time progress bar; bounded queue.
- **Formats** = MP4(H.264), MP4(H.265), MKV(H.265), WebM(VP9), MOV(H.264), GIF. Auto-detect input.
- **VPS** = small (1–2 vCPU / 2GB) → **global concurrency = 1** (configurable).

---

## PRD (Product Requirements)

### Goal
Let a small trusted group convert videos quickly via a browser, zero persistent
storage, on a small CPU-only VPS.

### Users
1–5 known users, mixed technical level, desktop browsers, open URL (optional password).

### Functional requirements
- **FR1** — Upload via drag-drop/picker (≤200MB).
- **FR2** — Auto-detect input: container, codec, resolution, duration, fps, bitrate, file size (ffprobe). Prominently show **resolution / duration / size vs limits**; codec/container secondary.
- **FR3** — Target **resolution**: default **"Keep (same as source)"**; presets 360/480/720/1080/1440/2160p. Aspect preserved. Upscale allowed with **inline "enlarges, adds no real detail" warning**.
- **FR4** — Target **format** via **use-case presets** (primary) + Advanced codec view: "MP4 — most compatible (H.264)", "MP4 smaller (H.265)", "MKV (H.265)", "WebM (VP9)", "MOV (Apple/editing, H.264)", "GIF (short clip)".
- **FR5** — Convert with **real-time progress** (% + ETA) and states: queued (with **position**), processing, done, error.
- **FR6** — Download result; re-download allowed until TTL; file deleted after TTL (not immediately after first stream). Re-convert from same upload (no re-upload) until TTL.
- **FR7** — **Actionable** errors showing measured value vs limit.

### Non-functional requirements
- **NFR1** — Simple: minimal services, one-command deploy.
- **NFR2** — Performance: concurrency 1 on small VPS; fast encoder presets.
- **NFR3** — Ephemeral: nothing persists beyond job TTL; promise holds across crash/restart (WORK_DIR cleared on startup).
- **NFR4** — Safe under open access: rate-limit, per-job timeout, content gate, disk guard, no command injection, non-root, resource caps, optional password.
- **NFR5** — Low cost: single small VPS, no managed queue/db.

### Non-goals (YAGNI)
No accounts/history/library, no AI super-resolution, no batch/multi-file, no
editing (trim/crop/watermark) in v1, no multi-node, no live streaming.

---

## Tech Stack
- **Node.js LTS + TypeScript**, **Fastify** (`@fastify/multipart`, `@fastify/rate-limit`, `@fastify/static`).
- **system `ffmpeg` + `ffprobe`** baked into image; spawned via `node:child_process`/`execa` with **arg array, `shell:false`, `-nostdin`** (no fluent-ffmpeg).
- **In-memory job queue** with `p-queue` (concurrency configurable, default 1). No Redis.
- **SSE** for progress (heartbeat + server-side close on terminal state).
- **Frontend:** Vite + vanilla TypeScript single page.
- **Caddy** reverse proxy (auto-HTTPS, body-size + timeouts + SSE flush).
- **Docker Compose**: `app` (ffmpeg baked, `init: true`, non-root, cpu/mem caps) + `caddy`.
- **Config (env):** `PORT, WORK_DIR, MAX_FILE_SIZE, MAX_DURATION, MAX_PIXELS, CONCURRENCY, JOB_TIMEOUT, JOB_TTL, DISK_HEADROOM_FACTOR, RATE_LIMIT_*, GIF_MAX_*, ACCESS_PASSWORD`.

---

## Architecture (hardened)

### Components
1. **HTTP/API** (Fastify):
   - `POST /api/upload` — multipart (size-limited) → temp file → **ffprobe content gate** → `{uploadId, metadata, allowedOptions}`.
   - `POST /api/convert` — `{uploadId, target}` → whitelist-validate → **disk admission check** → enqueue → `{jobId}`.
   - `GET /api/jobs/:id/events` — SSE (queued+position → processing % → done/error); heartbeat ~15s; closes on terminal state; unknown/expired job → terminal event then close.
   - `GET /api/jobs/:id/download` — stream output; **kept until TTL** (re-downloadable).
   - `GET /` + assets — static frontend. Optional password middleware when `ACCESS_PASSWORD` set.
2. **Probe/content-gate** — ffprobe → typed metadata; **rejects** if no valid video stream of an allowed codec, if `width×height > MAX_PIXELS`, or if claimed/implied duration > MAX_DURATION.
3. **Conversion engine** — pure **command builder** (validated enums → ffmpeg arg array) + **runner** (spawn in own process group, parse `-progress pipe:1`, monotonic % across passes, timeout).
4. **Job manager/queue** — in-memory state machine + `p-queue`; bounded queue length (**503 when full**); per-IP = **max 1 concurrent job**.
5. **Janitor** — deletes input+output on TTL; periodic sweep; **clears WORK_DIR on startup/shutdown**; unconditional unlink on terminal job state (`finally`).
6. **Frontend** — drag-drop; legible detection; use-case format presets + Advanced; "Keep" default resolution with upscale warning; progress + ETA + queue position; time/ephemerality notices; actionable errors.

### Key conversion details
- **Scale:** preserve aspect, force **even** dims, normalize rotation:
  `scale='trunc(ow/2)*2:<even-h>:flags=lanczos'` (whitelist heights are even). Upscale = same filter, labeled in UI.
- **Codec map (server whitelist; never raw user strings):**
  H.264 = libx264 CRF 23 preset `medium`; H.265 = libx265 CRF 28 preset `fast`
  (x265 is slow on CPU); VP9 = libvpx-vp9 CRF 31 `-b:v 0 -row-mt 1 -cpu-used 4`;
  GIF = `fps`+`scale`+palettegen/paletteuse. Audio: AAC 128k (MP4/MOV/MKV),
  **Opus** (WebM), copy when compatible.
- **GIF guardrails:** separate strict caps — `GIF_MAX_DURATION`≈12s, `GIF_MAX_HEIGHT`≈480p, fps≈12. UI sets different expectation for GIF.
- **Progress:** parse `out_time_ms / total`; clamp monotonic; multi-pass (GIF/VP9) mapped into one bar or labeled "pass 1/2"; **fallback to indeterminate + elapsed** when unparseable.

### Safety / small-VPS tuning
- Upload 200MB cap (multipart) **and** Caddy `request_body` ~210MB + read timeouts.
- **Content gate** bounds CPU, not just bytes; `MAX_PIXELS` = 3840×2160.
- **Concurrency = 1** (small VPS); per-IP 1 concurrent job + requests/min cap on upload.
- **Per-job wall-clock timeout** (`JOB_TIMEOUT`, default ≥ `MAX_DURATION × worst-codec realtime-factor`); on timeout **SIGTERM→SIGKILL the process group, await reap, unlink partial output**, job→FAILED with terminal SSE event.
- **Disk admission:** enqueue only if `free(WORK_DIR) ≥ MAX_FILE_SIZE × DISK_HEADROOM_FACTOR` (≈4); else 503.
- ffmpeg death (OOM/SIGKILL) **never** takes down Node; clean FAILED + cleanup.
- Container: non-root, `init: true` (zombie reaping), cpu/mem caps; WORK_DIR on disk (not tmpfs — only 2GB RAM).
- **Optional `ACCESS_PASSWORD`** gate (default off).

### Deployment
`docker compose up -d`: `app` (ffmpeg baked) behind `caddy` (auto-TLS, `flush_interval -1` on SSE route, timeouts ≥ `JOB_TIMEOUT`, body-size cap). Env-configured.

---

## Alternatives considered
- **A (chosen):** Fastify + in-memory queue + SSE + ffmpeg subprocess, temp-but-ephemeral files.
- **B:** Redis + BullMQ — durable/scalable but extra service for no benefit at 1–5 users. Rejected (YAGNI).
- **C:** Pure streaming (zero temp files) — truest "no storage" but breaks seekable formats (mp4 moov), kills progress/ETA + two-step detect + retry. Rejected; temp-but-ephemeral meets the "no library" intent while keeping the format matrix robust.

---

## Decision Log

| # | Decision | Objection(s) | Resolution & rationale |
|---|----------|--------------|------------------------|
| D1 | In-memory queue; clear WORK_DIR on startup | Skeptic C1 (restart amnesia → hanging SSE) | **Accept.** Unknown/expired jobId → SSE emits terminal event + closes; Docker `restart: unless-stopped`. Jobs ephemeral; client retries. |
| D2 | Aggregate disk control | Skeptic C3 / Guardian C1 | **Accept.** Enqueue-time admission `free ≥ MAX_FILE_SIZE × ~4`, else 503. |
| D3 | Open access | Skeptic M1 / Guardian A3 | **Accept (mitigate).** Default open + optional `ACCESS_PASSWORD`, concurrency 1, per-IP 1 job + upload req/min, bounded queue (503), timeouts, content gate, resource caps. |
| D4 | ffprobe gating | Skeptic M2 / Guardian C3 | **Accept.** ffprobe is a gate not an oracle: allowed video stream + `MAX_PIXELS` + fps sanity; independent hard timeout; `-nostdin`; container isolation. |
| D5 | SSE single progress bar | Skeptic M3 / Guardian M1,M2 | **Accept.** Monotonic clamp; multi-pass mapped/labeled; indeterminate fallback. Caddy `flush_interval -1` + timeouts; heartbeat; cap SSE conns/IP; close on terminal. |
| D6 | Lanczos scale | Skeptic M4 (odd dims/rotation) | **Accept.** Even-only heights; force even width `trunc(.../2)*2`; rotation normalized. |
| D7 | Delete after download | Skeptic M5 / UA M2 | **Accept.** Keep output until TTL; re-downloadable. |
| D8 | Encoder presets | Skeptic m3 | **Accept (tune).** x264 `medium` CRF23; x265 `fast` CRF28; VP9 `cpu-used 4`. |
| D9 | GIF target | Skeptic m4 / Guardian M5 / UA m8 | **Accept.** Strict caps + distinct UI expectation. |
| D10 | Resource caps | Skeptic m5 / Guardian C2 (OOM) | **Accept.** Pre-reject via MAX_PIXELS; ffmpeg death → clean FAILED; concurrency 1. |
| D11 | Kill on timeout | Guardian M3 (zombies) | **Accept.** Process-group SIGTERM→SIGKILL + reap + unlink; container `init: true`. |
| D12 | Duration vs timeout | Guardian M4 | **Accept.** `JOB_TIMEOUT` derived from `MAX_DURATION × worst-codec factor`. |
| D13 | Queue visibility | Skeptic m1 / UA M3 | **Accept.** SSE "queued" includes position + copy. |
| D14 | Upload body limits | Skeptic m2 | **Accept.** Caddy `request_body` + read timeouts too. |
| D15 | Codec menu | UA C1 | **Accept.** Use-case presets primary + Advanced view. |
| D16 | Upscale | UA C2 / Skeptic C2 | **Accept (keep + warn).** Inline honesty copy. |
| D17 | Keep-resolution | UA M4 | **Accept.** Default "Keep"; format is primary choice. |
| D18 | Error surface | UA M5 / m6 | **Accept.** Measured value vs limit; time + ephemerality notices. |
| D19 | Re-convert | UA m7 | **Accept.** Retain upload until TTL → re-convert same `uploadId`. |
| D20 | Detection display | UA m9 | **Accept.** Foreground resolution/duration/size vs limits. |

**Affirmed (no change):** arg-array+`shell:false`+whitelist (no injection),
non-root + ephemeral temp + cpu/mem caps, in-memory queue without Redis.

**Arbiter disposition: APPROVED** — all objections accepted as guardrail/UX
refinements; none required architectural change.

---

## Implementation milestones
- **M0 — Scaffold:** Node+TS+Fastify, Vite frontend, Dockerfile (ffmpeg baked, non-root, init), docker-compose + Caddy, env config, lint+test harness.
- **M1 — Probe/content-gate:** `POST /api/upload`, ffprobe wrapper + typed metadata, content gate, temp mgmt, allowed-options. Tests incl. rejection of non-video/oversize.
- **M2 — Conversion engine:** option whitelist+validation, command builder (even-dim Lanczos, codec/container/CRF/preset map, GIF palette, audio map), runner (process-group spawn, monotonic progress parser, timeout+kill+reap). Unit + integration on generated `testsrc` clip.
- **M3 — Queue + SSE + delivery:** in-memory job manager + state machine, `p-queue` (concurrency 1), bounded length (503), per-IP limit, disk admission, `POST /api/convert`, SSE, download + re-download until TTL, janitor.
- **M4 — Frontend:** drag-drop, legible detection, use-case format presets + Advanced, "Keep" default + upscale warning, progress+ETA+queue position, notices, actionable errors, re-convert.
- **M5 — Safety & ops:** rate-limit, optional `ACCESS_PASSWORD`, per-job timeout sizing, disk guard, container caps + `init`, non-root, Caddy config, deploy README.
- **M6 — Hardening/E2E:** option-injection tests, full format E2E over HTTPS, concurrency/queue/503, timeout-kill/zombie check, disk-guard + janitor + restart-clears-WORK_DIR verification.

## Verification
- **Unit:** command builder (incl. even-dim + rotation), probe parser, content gate, progress parser (monotonic, multi-pass), option validation (injection rejected).
- **Integration:** convert generated `testsrc` through every format/codec; ffprobe output to assert validity; GIF caps enforced.
- **API (Fastify inject):** upload→convert→SSE poll→download→re-download→assert files deleted on TTL; queued position; 503 when queue full/disk low; per-IP limit; password gate.
- **Ops:** 200MB/duration/pixel rejection; rate-limit (429); per-job timeout kills process group (no zombies via `init`); restart clears WORK_DIR; Caddy streams SSE without buffering.
- **Manual:** `docker compose up` on 1–2 vCPU/2GB; convert real clips across resolutions/formats over HTTPS.
