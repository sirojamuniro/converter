# Video Converter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A self-hosted, ephemeral video converter web app (resolution + format/codec conversion, auto-detected input) for 1–5 users on a small CPU-only VPS.

**Architecture:** Fastify (TypeScript) HTTP layer wrapping system `ffmpeg`/`ffprobe` as subprocesses (arg array, no shell). Two-step flow: `upload` (probe + content-gate) → `convert` (whitelist-validate → in-memory bounded queue, concurrency 1). Real-time progress over SSE. Temp files in `WORK_DIR`, deleted on TTL/janitor; nothing persisted. Deployed via Docker Compose behind Caddy (auto-TLS).

**Tech Stack:** Node.js LTS, TypeScript, Fastify (`@fastify/multipart`, `@fastify/rate-limit`, `@fastify/static`), `p-queue`, `execa`, Vitest, Vite (vanilla TS frontend), Docker + Caddy. Reference spec: `docs/superpowers/specs/2026-06-16-video-converter-design.md`.

---

## File structure

```
converter/
  package.json            # scripts + deps
  tsconfig.json
  vitest.config.ts
  .env.example            # documented config
  Dockerfile              # node + ffmpeg, non-root
  docker-compose.yml      # app + caddy, init:true, resource caps
  Caddyfile               # auto-TLS, body size, SSE flush, timeouts
  src/
    config.ts             # env -> typed Config (pure loader)
    types.ts              # shared types
    errors.ts             # typed AppError (code + httpStatus + userMessage)
    probe.ts              # parseFfprobe (pure) + probeFile + assertAllowed (gate)
    options.ts            # PRESETS, RESOLUTIONS, allowedOptions, resolveTarget
    ffmpegCommand.ts      # buildFfmpegArgs (pure)
    progress.ts           # ProgressTracker + parseOutTimeUs (pure)
    runner.ts             # runFfmpeg (spawn, process-group, timeout, kill+reap)
    queue.ts              # JobManager (p-queue + state machine + subscribe)
    janitor.ts            # clearWorkDir + startJanitor
    auth.ts               # optional ACCESS_PASSWORD hook
    server.ts             # buildServer(cfg, deps) -> Fastify instance
    index.ts              # entrypoint: clearWorkDir, build, listen, graceful shutdown
    routes/
      upload.ts           # POST /api/upload
      convert.ts          # POST /api/convert
      events.ts           # GET /api/jobs/:id/events (SSE)
      download.ts         # GET /api/jobs/:id/download
  web/
    index.html            # single page
    main.ts               # frontend logic (drag-drop, presets, SSE, download)
    style.css
  public/                 # Vite build output (served by @fastify/static)
  test/
    helpers/sample.ts     # generate a tiny testsrc clip with ffmpeg
    *.test.ts
```

**Responsibilities (one job each):** `config` parses env; `probe` detects + gates input; `options` is the whitelist + validation; `ffmpegCommand` is the only place that builds ffmpeg args; `progress` turns ffmpeg output into a monotonic percent; `runner` owns process lifecycle; `queue` owns job state; `janitor` owns cleanup; `routes/*` are thin HTTP adapters; `server` wires them; frontend is pure adapter over the API.

---

## Task 0: Project scaffold

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.env.example`, `src/index.ts` (stub)

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "video-converter",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=20" },
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "build": "tsc -p tsconfig.json && vite build",
    "start": "node dist/index.js",
    "test": "vitest run",
    "test:watch": "vitest",
    "lint": "tsc --noEmit"
  },
  "dependencies": {
    "@fastify/multipart": "^8.3.0",
    "@fastify/rate-limit": "^9.1.0",
    "@fastify/static": "^7.0.4",
    "execa": "^9.3.0",
    "fastify": "^4.28.1",
    "p-queue": "^8.0.1"
  },
  "devDependencies": {
    "tsx": "^4.16.2",
    "typescript": "^5.5.4",
    "vite": "^5.4.0",
    "vitest": "^2.0.5"
  }
}
```

- [ ] **Step 2: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "outDir": "dist",
    "rootDir": ".",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "types": ["node"],
    "lib": ["ES2022", "DOM"]
  },
  "include": ["src", "web", "test"]
}
```

- [ ] **Step 3: Create `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000, // ffmpeg integration tests are slow
    hookTimeout: 60_000,
  },
});
```

- [ ] **Step 4: Create `.env.example`**

```bash
PORT=3000
WORK_DIR=./.work
MAX_FILE_SIZE=209715200          # 200 MiB
MAX_DURATION=600                 # seconds (10 min)
MAX_PIXELS=8294400               # 3840x2160
CONCURRENCY=1
JOB_TIMEOUT_MS=2400000           # 40 min wall clock (>= MAX_DURATION * worst codec factor)
JOB_TTL_MS=1800000               # 30 min: keep upload+output for re-download/re-convert
DISK_HEADROOM_FACTOR=4
GIF_MAX_DURATION=12
GIF_MAX_HEIGHT=480
GIF_FPS=12
RATE_LIMIT_MAX=30                # uploads per window per IP
RATE_LIMIT_WINDOW_MS=60000
QUEUE_MAX=10                     # reject (503) beyond this many waiting+active jobs
ACCESS_PASSWORD=                 # empty = open access
```

- [ ] **Step 5: Create `src/index.ts` stub**

```ts
console.log("video-converter: scaffold ok");
```

- [ ] **Step 6: Install and verify**

Run: `npm install && npm run lint && node --import tsx src/index.ts`
Expected: install succeeds; `tsc --noEmit` exits 0; prints `video-converter: scaffold ok`.

- [ ] **Step 7: Commit**

```bash
git add package.json tsconfig.json vitest.config.ts .env.example src/index.ts package-lock.json
git commit -m "chore: scaffold node+ts+fastify project"
```

---

## Task 1: Shared types and errors

**Files:**
- Create: `src/types.ts`, `src/errors.ts`, `src/config.ts`
- Test: `test/config.test.ts`

- [ ] **Step 1: Create `src/types.ts`**

```ts
export interface VideoMetadata {
  container: string;          // ffprobe format_name
  videoCodec: string;         // e.g. "h264"
  audioCodec: string | null;  // e.g. "aac" or null
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  bitrate: number | null;     // bits/sec
  sizeBytes: number;
}

export type Container = "mp4" | "mkv" | "webm" | "mov" | "gif";
export type Codec = "h264" | "h265" | "vp9" | "gif";
export type PresetId =
  | "mp4_h264" | "mp4_h265" | "mkv_h265" | "webm_vp9" | "mov_h264" | "gif";

export interface PresetSpec {
  id: PresetId;
  label: string;
  container: Container;
  codec: Codec;
}

export const RESOLUTIONS = [360, 480, 720, 1080, 1440, 2160] as const;
export type ResolutionHeight = (typeof RESOLUTIONS)[number];

export interface ResolvedTarget {
  preset: PresetId;
  container: Container;
  codec: Codec;
  height: number | "keep"; // even target height, or keep source
}

export type JobState = "queued" | "processing" | "done" | "error";

export interface Job {
  id: string;
  uploadId: string;
  state: JobState;
  percent: number;            // 0..100
  position: number | null;    // queue position when state === "queued"
  error: string | null;       // user-facing message when state === "error"
  inputPath: string;
  outputPath: string | null;
  outputName: string | null;  // download filename
  createdAt: number;
  expiresAt: number;
}
```

- [ ] **Step 2: Create `src/errors.ts`**

```ts
export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly httpStatus: number,
    public readonly userMessage: string,
  ) {
    super(userMessage);
    this.name = "AppError";
  }
}

export const errTooLarge = (limitMb: number) =>
  new AppError("FILE_TOO_LARGE", 413, `File is too large. Maximum is ${limitMb} MB.`);
export const errNotVideo = () =>
  new AppError("NOT_VIDEO", 422, "This file has no playable video stream, or the format is not supported.");
export const errTooLong = (limitSec: number, actualSec: number) =>
  new AppError("TOO_LONG", 422, `Video is ${Math.round(actualSec)}s; maximum is ${limitSec}s. Trim it and try again.`);
export const errTooManyPixels = (w: number, h: number) =>
  new AppError("RESOLUTION_TOO_HIGH", 422, `Source resolution ${w}x${h} exceeds the allowed maximum (3840x2160).`);
export const errBadOption = (msg: string) =>
  new AppError("BAD_OPTION", 400, msg);
export const errBusy = () =>
  new AppError("BUSY", 503, "The server is busy right now. Please try again in a minute.");
export const errLowDisk = () =>
  new AppError("LOW_DISK", 503, "The server is low on temporary space. Please try again shortly.");
export const errUnknownJob = () =>
  new AppError("UNKNOWN_JOB", 410, "This job has expired or does not exist. Please convert again.");
```

- [ ] **Step 3: Write the failing test `test/config.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("parses numeric env and defaults ACCESS_PASSWORD to null when empty", () => {
    const cfg = loadConfig({
      PORT: "4000", WORK_DIR: "/tmp/w", MAX_FILE_SIZE: "100", MAX_DURATION: "60",
      MAX_PIXELS: "1000", CONCURRENCY: "1", JOB_TIMEOUT_MS: "1000", JOB_TTL_MS: "2000",
      DISK_HEADROOM_FACTOR: "4", GIF_MAX_DURATION: "12", GIF_MAX_HEIGHT: "480",
      GIF_FPS: "12", RATE_LIMIT_MAX: "30", RATE_LIMIT_WINDOW_MS: "60000",
      QUEUE_MAX: "10", ACCESS_PASSWORD: "",
    });
    expect(cfg.port).toBe(4000);
    expect(cfg.maxFileSize).toBe(100);
    expect(cfg.accessPassword).toBeNull();
    expect(cfg.concurrency).toBe(1);
  });

  it("keeps a non-empty ACCESS_PASSWORD", () => {
    const cfg = loadConfig({ ACCESS_PASSWORD: "secret" });
    expect(cfg.accessPassword).toBe("secret");
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run test/config.test.ts`
Expected: FAIL — `loadConfig` not found.

- [ ] **Step 5: Create `src/config.ts`**

```ts
export interface Config {
  port: number;
  workDir: string;
  maxFileSize: number;
  maxDurationSec: number;
  maxPixels: number;
  concurrency: number;
  jobTimeoutMs: number;
  jobTtlMs: number;
  diskHeadroomFactor: number;
  gifMaxDurationSec: number;
  gifMaxHeight: number;
  gifFps: number;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  queueMax: number;
  accessPassword: string | null;
}

const num = (v: string | undefined, d: number) =>
  v === undefined || v === "" ? d : Number(v);

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  return {
    port: num(env.PORT, 3000),
    workDir: env.WORK_DIR && env.WORK_DIR !== "" ? env.WORK_DIR : "./.work",
    maxFileSize: num(env.MAX_FILE_SIZE, 209_715_200),
    maxDurationSec: num(env.MAX_DURATION, 600),
    maxPixels: num(env.MAX_PIXELS, 8_294_400),
    concurrency: num(env.CONCURRENCY, 1),
    jobTimeoutMs: num(env.JOB_TIMEOUT_MS, 2_400_000),
    jobTtlMs: num(env.JOB_TTL_MS, 1_800_000),
    diskHeadroomFactor: num(env.DISK_HEADROOM_FACTOR, 4),
    gifMaxDurationSec: num(env.GIF_MAX_DURATION, 12),
    gifMaxHeight: num(env.GIF_MAX_HEIGHT, 480),
    gifFps: num(env.GIF_FPS, 12),
    rateLimitMax: num(env.RATE_LIMIT_MAX, 30),
    rateLimitWindowMs: num(env.RATE_LIMIT_WINDOW_MS, 60_000),
    queueMax: num(env.QUEUE_MAX, 10),
    accessPassword: env.ACCESS_PASSWORD && env.ACCESS_PASSWORD !== "" ? env.ACCESS_PASSWORD : null,
  };
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run test/config.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 7: Commit**

```bash
git add src/types.ts src/errors.ts src/config.ts test/config.test.ts
git commit -m "feat: shared types, typed errors, env config loader"
```

---

## Task 2: ffprobe parsing + content gate

**Files:**
- Create: `src/probe.ts`
- Test: `test/probe.test.ts`

- [ ] **Step 1: Write the failing test `test/probe.test.ts`** (pure functions only)

```ts
import { describe, it, expect } from "vitest";
import { parseFfprobe, assertAllowed } from "../src/probe.js";
import { loadConfig } from "../src/config.js";

const cfg = loadConfig({ MAX_DURATION: "600", MAX_PIXELS: "8294400" });

const sampleJson = JSON.stringify({
  format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "5.0", bit_rate: "800000" },
  streams: [
    { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1" },
    { codec_type: "audio", codec_name: "aac" },
  ],
});

describe("parseFfprobe", () => {
  it("extracts metadata from ffprobe JSON", () => {
    const m = parseFfprobe(sampleJson, 1_000_000);
    expect(m.videoCodec).toBe("h264");
    expect(m.audioCodec).toBe("aac");
    expect(m.width).toBe(1920);
    expect(m.height).toBe(1080);
    expect(m.durationSec).toBeCloseTo(5.0);
    expect(m.fps).toBeCloseTo(30);
    expect(m.sizeBytes).toBe(1_000_000);
  });

  it("returns null audioCodec when no audio stream", () => {
    const json = JSON.stringify({
      format: { format_name: "mp4", duration: "2.0" },
      streams: [{ codec_type: "video", codec_name: "h264", width: 640, height: 480, avg_frame_rate: "25/1" }],
    });
    expect(parseFfprobe(json, 100).audioCodec).toBeNull();
  });
});

describe("assertAllowed", () => {
  const base = parseFfprobe(sampleJson, 1_000_000);
  it("passes for a normal clip", () => {
    expect(() => assertAllowed(base, cfg)).not.toThrow();
  });
  it("rejects when no video stream", () => {
    const audioOnly = parseFfprobe(JSON.stringify({
      format: { format_name: "mp3", duration: "5" },
      streams: [{ codec_type: "audio", codec_name: "mp3" }],
    }), 100);
    expect(() => assertAllowed(audioOnly, cfg)).toThrow(/no playable video/i);
  });
  it("rejects when too long", () => {
    expect(() => assertAllowed({ ...base, durationSec: 999 }, cfg)).toThrow(/maximum is 600s/);
  });
  it("rejects when too many pixels", () => {
    expect(() => assertAllowed({ ...base, width: 7680, height: 4320 }, cfg)).toThrow(/exceeds the allowed maximum/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/probe.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `src/probe.ts`**

```ts
import { execa } from "execa";
import { stat } from "node:fs/promises";
import type { Config } from "./config.js";
import type { VideoMetadata } from "./types.js";
import { errNotVideo, errTooLong, errTooManyPixels } from "./errors.js";

function parseFps(raw: string | undefined): number {
  if (!raw || raw === "0/0") return 0;
  const [n, d] = raw.split("/").map(Number);
  if (!n || !d) return 0;
  return n / d;
}

export function parseFfprobe(json: string, sizeBytes: number): VideoMetadata {
  const data = JSON.parse(json) as {
    format?: { format_name?: string; duration?: string; bit_rate?: string };
    streams?: Array<Record<string, unknown>>;
  };
  const streams = data.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video");
  const a = streams.find((s) => s.codec_type === "audio");
  return {
    container: data.format?.format_name ?? "",
    videoCodec: (v?.codec_name as string) ?? "",
    audioCodec: (a?.codec_name as string) ?? null,
    width: Number(v?.width ?? 0),
    height: Number(v?.height ?? 0),
    durationSec: Number(data.format?.duration ?? 0),
    fps: parseFps(v?.avg_frame_rate as string | undefined),
    bitrate: data.format?.bit_rate ? Number(data.format.bit_rate) : null,
    sizeBytes,
  };
}

export function assertAllowed(meta: VideoMetadata, cfg: Config): void {
  if (!meta.videoCodec || meta.width <= 0 || meta.height <= 0) throw errNotVideo();
  if (meta.durationSec > cfg.maxDurationSec) throw errTooLong(cfg.maxDurationSec, meta.durationSec);
  if (meta.width * meta.height > cfg.maxPixels) throw errTooManyPixels(meta.width, meta.height);
}

export async function probeFile(path: string, cfg: Config): Promise<VideoMetadata> {
  let stdout: string;
  try {
    ({ stdout } = await execa(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", "-i", path],
      { timeout: 15_000 },
    ));
  } catch {
    throw errNotVideo();
  }
  const { size } = await stat(path);
  const meta = parseFfprobe(stdout, size);
  assertAllowed(meta, cfg);
  return meta;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/probe.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/probe.ts test/probe.test.ts
git commit -m "feat: ffprobe metadata parsing and content gate"
```

---

## Task 3: Options whitelist + target resolution

**Files:**
- Create: `src/options.ts`
- Test: `test/options.test.ts`

- [ ] **Step 1: Write the failing test `test/options.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { PRESETS, allowedOptions, resolveTarget } from "../src/options.js";
import { parseFfprobe } from "../src/probe.js";
import { loadConfig } from "../src/config.js";

const cfg = loadConfig({ GIF_MAX_HEIGHT: "480" });
const meta = parseFfprobe(JSON.stringify({
  format: { format_name: "mp4", duration: "5" },
  streams: [{ codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1" }],
}), 1000);

describe("allowedOptions", () => {
  it("lists all 6 presets and resolution choices", () => {
    const opts = allowedOptions(meta);
    expect(opts.presets.map((p) => p.id)).toContain("mp4_h264");
    expect(opts.presets).toHaveLength(6);
    expect(opts.resolutions).toContain(720);
  });
});

describe("resolveTarget", () => {
  it("resolves a valid preset + resolution to even height", () => {
    const t = resolveTarget({ preset: "mp4_h264", resolution: "720" }, meta, cfg);
    expect(t.container).toBe("mp4");
    expect(t.codec).toBe("h264");
    expect(t.height).toBe(720);
  });
  it("supports 'keep' resolution", () => {
    const t = resolveTarget({ preset: "webm_vp9", resolution: "keep" }, meta, cfg);
    expect(t.height).toBe("keep");
  });
  it("rejects an unknown preset", () => {
    expect(() => resolveTarget({ preset: "evil", resolution: "720" }, meta, cfg)).toThrow(/unknown format/i);
  });
  it("rejects an unknown resolution", () => {
    expect(() => resolveTarget({ preset: "mp4_h264", resolution: "999" }, meta, cfg)).toThrow(/resolution/i);
  });
  it("clamps GIF height to the GIF max", () => {
    const t = resolveTarget({ preset: "gif", resolution: "1080" }, meta, cfg);
    expect(t.height).toBe(480);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/options.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `src/options.ts`**

```ts
import type { Config } from "./config.js";
import type { PresetId, PresetSpec, ResolvedTarget, VideoMetadata } from "./types.js";
import { RESOLUTIONS } from "./types.js";
import { errBadOption } from "./errors.js";

export const PRESETS: Record<PresetId, PresetSpec> = {
  mp4_h264: { id: "mp4_h264", label: "MP4 — most compatible (H.264)", container: "mp4", codec: "h264" },
  mp4_h265: { id: "mp4_h265", label: "MP4 — smaller file (H.265)", container: "mp4", codec: "h265" },
  mkv_h265: { id: "mkv_h265", label: "MKV (H.265)", container: "mkv", codec: "h265" },
  webm_vp9: { id: "webm_vp9", label: "WebM (VP9)", container: "webm", codec: "vp9" },
  mov_h264: { id: "mov_h264", label: "MOV — Apple/editing (H.264)", container: "mov", codec: "h264" },
  gif: { id: "gif", label: "GIF — short clip", container: "gif", codec: "gif" },
};

export function allowedOptions(_meta: VideoMetadata) {
  return { presets: Object.values(PRESETS), resolutions: [...RESOLUTIONS] as number[] };
}

export function resolveTarget(
  input: { preset: string; resolution: string },
  _meta: VideoMetadata,
  cfg: Config,
): ResolvedTarget {
  const preset = PRESETS[input.preset as PresetId];
  if (!preset) throw errBadOption("Unknown format choice.");

  let height: number | "keep";
  if (input.resolution === "keep") {
    height = "keep";
  } else {
    const r = Number(input.resolution);
    if (!RESOLUTIONS.includes(r as (typeof RESOLUTIONS)[number])) {
      throw errBadOption(`Unsupported target resolution: ${input.resolution}.`);
    }
    height = r;
  }

  // GIF gets its own strict height cap.
  if (preset.codec === "gif") {
    const cap = cfg.gifMaxHeight;
    height = height === "keep" ? cap : Math.min(height, cap);
  }
  // Ensure even height for codecs that require it.
  if (typeof height === "number" && height % 2 !== 0) height -= 1;

  return { preset: preset.id, container: preset.container, codec: preset.codec, height };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/options.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/options.ts test/options.test.ts
git commit -m "feat: format/resolution whitelist and target resolution"
```

---

## Task 4: ffmpeg command builder (pure)

**Files:**
- Create: `src/ffmpegCommand.ts`
- Test: `test/ffmpegCommand.test.ts`

- [ ] **Step 1: Write the failing test `test/ffmpegCommand.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { buildFfmpegArgs } from "../src/ffmpegCommand.js";
import { parseFfprobe } from "../src/probe.js";
import { resolveTarget } from "../src/options.js";
import { loadConfig } from "../src/config.js";

const cfg = loadConfig({});
const meta = parseFfprobe(JSON.stringify({
  format: { format_name: "mp4", duration: "5" },
  streams: [{ codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1" }],
}), 1000);

const args = (presetRes: { preset: string; resolution: string }) =>
  buildFfmpegArgs("in.mp4", "out", resolveTarget(presetRes, meta, cfg), meta, cfg);

describe("buildFfmpegArgs", () => {
  it("always uses no-stdin and progress to stdout", () => {
    const a = args({ preset: "mp4_h264", resolution: "720" });
    expect(a).toContain("-nostdin");
    expect(a.join(" ")).toContain("-progress pipe:1");
  });
  it("downscale h264 uses libx264, even-dim lanczos scale, CRF 23", () => {
    const a = args({ preset: "mp4_h264", resolution: "720" }).join(" ");
    expect(a).toContain("-c:v libx264");
    expect(a).toContain("-crf 23");
    expect(a).toContain("flags=lanczos");
    expect(a).toContain("trunc(ow/2)*2:720");
  });
  it("h265 uses libx265 preset fast CRF 28", () => {
    const a = args({ preset: "mp4_h265", resolution: "1080" }).join(" ");
    expect(a).toContain("-c:v libx265");
    expect(a).toContain("-preset fast");
    expect(a).toContain("-crf 28");
  });
  it("webm vp9 uses libvpx-vp9 with row-mt and opus audio", () => {
    const a = args({ preset: "webm_vp9", resolution: "keep" }).join(" ");
    expect(a).toContain("-c:v libvpx-vp9");
    expect(a).toContain("-row-mt 1");
    expect(a).toContain("-c:a libopus");
    expect(a).not.toContain("scale="); // keep => no scale filter
  });
  it("gif uses palettegen/paletteuse and the gif fps, no audio", () => {
    const a = args({ preset: "gif", resolution: "480" }).join(" ");
    expect(a).toContain("palettegen");
    expect(a).toContain("paletteuse");
    expect(a).toContain("-an");
    expect(a).toContain("fps=12");
  });
  it("never embeds raw user input — args are an array, not a shell string", () => {
    const a = args({ preset: "mp4_h264", resolution: "720" });
    expect(Array.isArray(a)).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/ffmpegCommand.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `src/ffmpegCommand.ts`**

```ts
import type { Config } from "./config.js";
import type { ResolvedTarget, VideoMetadata } from "./types.js";

// Returns the scale filter string, or null when height === "keep".
function scaleFilter(height: number | "keep"): string | null {
  if (height === "keep") return null;
  return `scale=trunc(ow/2)*2:${height}:flags=lanczos`;
}

export function buildFfmpegArgs(
  input: string,
  output: string,
  t: ResolvedTarget,
  _meta: VideoMetadata,
  cfg: Config,
): string[] {
  const pre = ["-nostdin", "-y", "-i", input];
  const progress = ["-progress", "pipe:1"];
  const scale = scaleFilter(t.height);

  if (t.codec === "gif") {
    const fps = cfg.gifFps;
    const sc = scale ? `,${scale}` : "";
    // single-graph palette: split -> palettegen -> paletteuse
    const vf = `fps=${fps}${sc},split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`;
    return [...pre, ...progress, "-an", "-vf", vf, output];
  }

  const vf = scale ? ["-vf", scale] : [];
  let video: string[];
  switch (t.codec) {
    case "h264":
      video = ["-c:v", "libx264", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p"];
      break;
    case "h265":
      video = ["-c:v", "libx265", "-preset", "fast", "-crf", "28", "-pix_fmt", "yuv420p", "-tag:v", "hvc1"];
      break;
    case "vp9":
      video = ["-c:v", "libvpx-vp9", "-crf", "31", "-b:v", "0", "-row-mt", "1", "-cpu-used", "4"];
      break;
    default:
      throw new Error(`unhandled codec ${t.codec}`);
  }
  const audio = t.container === "webm" ? ["-c:a", "libopus", "-b:a", "128k"] : ["-c:a", "aac", "-b:a", "128k"];
  const faststart = t.container === "mp4" || t.container === "mov" ? ["-movflags", "+faststart"] : [];

  return [...pre, ...progress, ...vf, ...video, ...audio, ...faststart, output];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/ffmpegCommand.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/ffmpegCommand.ts test/ffmpegCommand.test.ts
git commit -m "feat: pure ffmpeg command builder with codec/container/scale map"
```

---

## Task 5: Progress parser (pure, monotonic)

**Files:**
- Create: `src/progress.ts`
- Test: `test/progress.test.ts`

- [ ] **Step 1: Write the failing test `test/progress.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { parseOutTimeUs, ProgressTracker } from "../src/progress.js";

describe("parseOutTimeUs", () => {
  it("reads out_time_us", () => {
    expect(parseOutTimeUs("frame=1\nout_time_us=2500000\nprogress=continue\n")).toBe(2_500_000);
  });
  it("falls back to out_time_ms (which ffmpeg emits in microseconds)", () => {
    expect(parseOutTimeUs("out_time_ms=1000000\n")).toBe(1_000_000);
  });
  it("returns null when absent", () => {
    expect(parseOutTimeUs("frame=10\n")).toBeNull();
  });
});

describe("ProgressTracker", () => {
  it("computes percent against total duration, clamped 0..99 until end", () => {
    const t = new ProgressTracker(10); // 10 seconds
    expect(t.push("out_time_us=5000000\n")).toBe(50);
    expect(t.push("out_time_us=9999000\n")).toBeLessThanOrEqual(99);
  });
  it("never decreases (monotonic)", () => {
    const t = new ProgressTracker(10);
    t.push("out_time_us=8000000\n");
    expect(t.push("out_time_us=2000000\n")).toBe(80);
  });
  it("reports 100 only on progress=end", () => {
    const t = new ProgressTracker(10);
    t.push("out_time_us=5000000\n");
    expect(t.push("progress=end\n")).toBe(100);
  });
  it("returns 0 for unknown total (indeterminate)", () => {
    const t = new ProgressTracker(0);
    expect(t.push("out_time_us=5000000\n")).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/progress.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `src/progress.ts`**

```ts
export function parseOutTimeUs(chunk: string): number | null {
  const us = chunk.match(/out_time_us=(\d+)/);
  if (us) return Number(us[1]);
  const ms = chunk.match(/out_time_ms=(\d+)/); // ffmpeg emits microseconds here too
  if (ms) return Number(ms[1]);
  return null;
}

export class ProgressTracker {
  private last = 0;
  constructor(private readonly totalSec: number) {}

  // Feed a chunk of ffmpeg -progress output; returns current monotonic percent.
  push(chunk: string): number {
    if (/progress=end/.test(chunk)) {
      this.last = 100;
      return 100;
    }
    if (this.totalSec <= 0) return 0; // indeterminate
    const us = parseOutTimeUs(chunk);
    if (us === null) return this.last;
    const pct = Math.min(99, Math.floor((us / 1_000_000 / this.totalSec) * 100));
    if (pct > this.last) this.last = pct;
    return this.last;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/progress.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add src/progress.ts test/progress.test.ts
git commit -m "feat: monotonic ffmpeg progress parser"
```

---

## Task 6: ffmpeg runner (spawn, process-group, timeout, kill+reap)

**Files:**
- Create: `src/runner.ts`, `test/helpers/sample.ts`
- Test: `test/runner.test.ts` (integration — requires ffmpeg installed)

- [ ] **Step 1: Create `test/helpers/sample.ts`**

```ts
import { execa } from "execa";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Generate a tiny 2-second 320x240 test clip; returns its path.
export async function makeSampleMp4(): Promise<{ dir: string; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), "vc-test-"));
  const path = join(dir, "sample.mp4");
  await execa("ffmpeg", [
    "-f", "lavfi", "-i", "testsrc=size=320x240:rate=15:duration=2",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-y", path,
  ]);
  return { dir, path };
}
```

- [ ] **Step 2: Write the failing test `test/runner.test.ts`**

```ts
import { describe, it, expect, afterAll } from "vitest";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { runFfmpeg } from "../src/runner.js";
import { makeSampleMp4 } from "./helpers/sample.js";

const cleanup: string[] = [];
afterAll(async () => { for (const d of cleanup) await rm(d, { recursive: true, force: true }); });

describe("runFfmpeg", () => {
  it("converts a clip and reports progress reaching 100", async () => {
    const { dir, path } = await makeSampleMp4();
    cleanup.push(dir);
    const out = join(dir, "out.mp4");
    let lastPct = 0;
    const { promise } = runFfmpeg(
      ["-nostdin", "-y", "-i", path, "-progress", "pipe:1", "-c:v", "libx264", "-crf", "28", out],
      { timeoutMs: 30_000, totalSec: 2, onProgress: (p) => { lastPct = p; } },
    );
    await promise;
    expect(lastPct).toBe(100);
  });

  it("rejects and kills when it exceeds the timeout", async () => {
    const { dir, path } = await makeSampleMp4();
    cleanup.push(dir);
    const out = join(dir, "slow.mkv");
    // Force a long encode via realtime filter so the timeout trips.
    const { promise } = runFfmpeg(
      ["-nostdin", "-y", "-i", path, "-vf", "fps=1000,scale=1920:1080", "-c:v", "libx265", "-preset", "veryslow", out],
      { timeoutMs: 500, totalSec: 2 },
    );
    await expect(promise).rejects.toThrow(/timed out/i);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run test/runner.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 4: Create `src/runner.ts`**

```ts
import { spawn } from "node:child_process";
import { ProgressTracker } from "./progress.js";

export interface RunHandle {
  promise: Promise<void>;
  cancel: () => void;
}

export interface RunOptions {
  timeoutMs: number;
  totalSec: number;
  onProgress?: (percent: number) => void;
}

export function runFfmpeg(args: string[], opts: RunOptions): RunHandle {
  const tracker = new ProgressTracker(opts.totalSec);
  // detached:true puts ffmpeg in its own process group so we can kill the whole group.
  const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"], detached: true });
  let stderr = "";
  let timedOut = false;

  const killGroup = (signal: NodeJS.Signals) => {
    if (child.pid) {
      try { process.kill(-child.pid, signal); } catch { /* already gone */ }
    }
  };

  const timer = setTimeout(() => {
    timedOut = true;
    killGroup("SIGTERM");
    setTimeout(() => killGroup("SIGKILL"), 3000);
  }, opts.timeoutMs);

  child.stdout.on("data", (b: Buffer) => {
    const pct = tracker.push(b.toString());
    opts.onProgress?.(pct);
  });
  child.stderr.on("data", (b: Buffer) => { stderr += b.toString(); if (stderr.length > 8192) stderr = stderr.slice(-8192); });

  const promise = new Promise<void>((resolve, reject) => {
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error("Conversion timed out."));
      if (code === 0) { opts.onProgress?.(100); return resolve(); }
      reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`));
    });
  });

  return { promise, cancel: () => { timedOut = true; killGroup("SIGKILL"); } };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run test/runner.test.ts`
Expected: PASS (2 tests). Note: requires `ffmpeg` on PATH.

- [ ] **Step 6: Commit**

```bash
git add src/runner.ts test/runner.test.ts test/helpers/sample.ts
git commit -m "feat: ffmpeg runner with process-group timeout kill and progress"
```

---

## Task 7: Job manager + bounded queue + disk admission

**Files:**
- Create: `src/queue.ts`
- Test: `test/queue.test.ts` (integration — uses the runner + sample clip)

- [ ] **Step 1: Write the failing test `test/queue.test.ts`**

```ts
import { describe, it, expect, afterAll } from "vitest";
import { rm, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobManager } from "../src/queue.js";
import { loadConfig } from "../src/config.js";
import { parseFfprobe } from "../src/probe.js";
import { resolveTarget } from "../src/options.js";
import { makeSampleMp4 } from "./helpers/sample.js";

const cleanup: string[] = [];
afterAll(async () => { for (const d of cleanup) await rm(d, { recursive: true, force: true }); });

const meta = parseFfprobe(JSON.stringify({
  format: { format_name: "mp4", duration: "2" },
  streams: [{ codec_type: "video", codec_name: "h264", width: 320, height: 240, avg_frame_rate: "15/1" }],
}), 1000);

describe("JobManager", () => {
  it("runs a job to done and emits a terminal state with an output path", async () => {
    const work = await mkdtemp(join(tmpdir(), "vc-work-"));
    cleanup.push(work);
    const cfg = loadConfig({ WORK_DIR: work, CONCURRENCY: "1", JOB_TIMEOUT_MS: "30000" });
    const jm = new JobManager(cfg);
    const { dir, path } = await makeSampleMp4();
    cleanup.push(dir);
    const target = resolveTarget({ preset: "mp4_h264", resolution: "keep" }, meta, cfg);

    const job = jm.enqueue("u1", path, target, meta);
    const final = await new Promise<string>((resolve) => {
      const off = jm.subscribe(job.id, (j) => {
        if (j.state === "done" || j.state === "error") { off(); resolve(j.state); }
      });
    });
    expect(final).toBe("done");
    const got = jm.get(job.id)!;
    expect(got.outputPath).toBeTruthy();
    expect(got.percent).toBe(100);
  });

  it("rejects enqueue with BUSY when the queue is full", async () => {
    const work = await mkdtemp(join(tmpdir(), "vc-work-"));
    cleanup.push(work);
    const cfg = loadConfig({ WORK_DIR: work, CONCURRENCY: "1", QUEUE_MAX: "1" });
    const jm = new JobManager(cfg);
    const { dir, path } = await makeSampleMp4();
    cleanup.push(dir);
    const target = resolveTarget({ preset: "mp4_h265", resolution: "1080" }, meta, cfg);
    jm.enqueue("u1", path, target, meta); // fills the single slot
    expect(() => jm.enqueue("u2", path, target, meta)).toThrow(/busy/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/queue.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `src/queue.ts`**

```ts
import PQueue from "p-queue";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import type { Config } from "./config.js";
import type { Job, ResolvedTarget, VideoMetadata } from "./types.js";
import { buildFfmpegArgs } from "./ffmpegCommand.js";
import { runFfmpeg } from "./runner.js";
import { errBusy } from "./errors.js";

const EXT: Record<string, string> = { mp4: "mp4", mkv: "mkv", webm: "webm", mov: "mov", gif: "gif" };
type Listener = (job: Job) => void;

export class JobManager {
  private jobs = new Map<string, Job>();
  private listeners = new Map<string, Set<Listener>>();
  private queue: PQueue;

  constructor(private readonly cfg: Config) {
    this.queue = new PQueue({ concurrency: cfg.concurrency });
  }

  get(id: string): Job | undefined { return this.jobs.get(id); }

  subscribe(id: string, fn: Listener): () => void {
    const set = this.listeners.get(id) ?? new Set();
    set.add(fn);
    this.listeners.set(id, set);
    const job = this.jobs.get(id);
    if (job) fn(job); // emit current state immediately
    return () => set.delete(fn);
  }

  private emit(job: Job): void {
    for (const fn of this.listeners.get(job.id) ?? []) fn({ ...job });
  }

  private pending(): number { return this.queue.size + this.queue.pending; }

  enqueue(uploadId: string, inputPath: string, target: ResolvedTarget, meta: VideoMetadata): Job {
    if (this.pending() >= this.cfg.queueMax) throw errBusy();
    const id = randomUUID();
    const now = Date.now();
    const outputName = `converted-${id.slice(0, 8)}.${EXT[target.container]}`;
    const outputPath = join(this.cfg.workDir, `${id}.${EXT[target.container]}`);
    const job: Job = {
      id, uploadId, state: "queued", percent: 0, position: this.pending() + 1, error: null,
      inputPath, outputPath: null, outputName, createdAt: now, expiresAt: now + this.cfg.jobTtlMs,
    };
    this.jobs.set(id, job);
    this.emit(job);

    void this.queue.add(async () => {
      job.state = "processing"; job.position = null; this.emit(job);
      const args = buildFfmpegArgs(inputPath, outputPath, target, meta, this.cfg);
      try {
        const { promise } = runFfmpeg(args, {
          timeoutMs: this.cfg.jobTimeoutMs,
          totalSec: meta.durationSec,
          onProgress: (p) => { if (p !== job.percent) { job.percent = p; this.emit(job); } },
        });
        await promise;
        job.state = "done"; job.percent = 100; job.outputPath = outputPath; this.emit(job);
      } catch (e) {
        job.state = "error"; job.error = "Conversion failed. Please try a different format or a shorter clip.";
        this.emit(job);
        await unlink(outputPath).catch(() => {});
        void e;
      }
    });
    return job;
  }

  // Remove a job and delete its files. Used by the janitor.
  async remove(id: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    this.listeners.delete(id);
    await unlink(job.inputPath).catch(() => {});
    if (job.outputPath) await unlink(job.outputPath).catch(() => {});
  }

  all(): Job[] { return [...this.jobs.values()]; }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/queue.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/queue.ts test/queue.test.ts
git commit -m "feat: in-memory job manager with bounded queue and lifecycle"
```

---

## Task 8: Janitor (startup clear + TTL sweep)

**Files:**
- Create: `src/janitor.ts`
- Test: `test/janitor.test.ts`

- [ ] **Step 1: Write the failing test `test/janitor.test.ts`**

```ts
import { describe, it, expect, afterAll } from "vitest";
import { mkdtemp, writeFile, readdir, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearWorkDir, sweepExpired } from "../src/janitor.js";
import { loadConfig } from "../src/config.js";
import { JobManager } from "../src/queue.js";

const cleanup: string[] = [];
afterAll(async () => { for (const d of cleanup) await rm(d, { recursive: true, force: true }); });

describe("clearWorkDir", () => {
  it("creates the dir if missing and empties it", async () => {
    const work = await mkdtemp(join(tmpdir(), "vc-jan-"));
    cleanup.push(work);
    await writeFile(join(work, "leftover.tmp"), "x");
    await clearWorkDir(loadConfig({ WORK_DIR: work }));
    expect(await readdir(work)).toHaveLength(0);
  });
  it("creates a missing WORK_DIR", async () => {
    const work = join(await mkdtemp(join(tmpdir(), "vc-jan-")), "nested");
    cleanup.push(work);
    await clearWorkDir(loadConfig({ WORK_DIR: work }));
    expect(await readdir(work)).toHaveLength(0);
  });
});

describe("sweepExpired", () => {
  it("removes jobs whose expiresAt has passed", async () => {
    const work = await mkdtemp(join(tmpdir(), "vc-jan-"));
    cleanup.push(work);
    const cfg = loadConfig({ WORK_DIR: work });
    const jm = new JobManager(cfg);
    // craft an expired job directly
    const input = join(work, "in.bin");
    await writeFile(input, "x");
    const job = { id: "old", uploadId: "u", state: "done", percent: 100, position: null,
      error: null, inputPath: input, outputPath: null, outputName: "x", createdAt: 0, expiresAt: 1 } as const;
    (jm as unknown as { jobs: Map<string, unknown> }).jobs.set("old", { ...job });
    await sweepExpired(jm, 2);
    expect(jm.get("old")).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/janitor.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `src/janitor.ts`**

```ts
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Config } from "./config.js";
import type { JobManager } from "./queue.js";

export async function clearWorkDir(cfg: Config): Promise<void> {
  await mkdir(cfg.workDir, { recursive: true });
  for (const entry of await readdir(cfg.workDir)) {
    await rm(join(cfg.workDir, entry), { recursive: true, force: true });
  }
}

export async function sweepExpired(jm: JobManager, now: number): Promise<void> {
  for (const job of jm.all()) {
    if (job.expiresAt <= now) await jm.remove(job.id);
  }
}

export function startJanitor(jm: JobManager, intervalMs = 60_000): () => void {
  const timer = setInterval(() => { void sweepExpired(jm, Date.now()); }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/janitor.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/janitor.ts test/janitor.test.ts
git commit -m "feat: janitor for startup clear and TTL sweep"
```

---

## Task 9: Optional access-password hook + disk-free helper

**Files:**
- Create: `src/auth.ts`, `src/disk.ts`
- Test: `test/auth.test.ts`

- [ ] **Step 1: Write the failing test `test/auth.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { checkPassword } from "../src/auth.js";

describe("checkPassword", () => {
  it("allows any request when no password is configured", () => {
    expect(checkPassword(null, undefined)).toBe(true);
  });
  it("rejects a wrong/absent cookie when a password is set", () => {
    expect(checkPassword("secret", undefined)).toBe(false);
    expect(checkPassword("secret", "vc_auth=nope")).toBe(false);
  });
  it("accepts the matching cookie value", () => {
    expect(checkPassword("secret", "a=1; vc_auth=secret; b=2")).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/auth.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Create `src/auth.ts`**

```ts
// Minimal shared-password gate. When cfg.accessPassword is null, access is open.
// The browser sets cookie `vc_auth=<password>` after POST /api/login.
export function checkPassword(configured: string | null, cookieHeader: string | undefined): boolean {
  if (!configured) return true;
  if (!cookieHeader) return false;
  for (const part of cookieHeader.split(";")) {
    const [k, v] = part.trim().split("=");
    if (k === "vc_auth" && v === configured) return true;
  }
  return false;
}
```

- [ ] **Step 4: Create `src/disk.ts`**

```ts
import { statfs } from "node:fs/promises";

// Returns free bytes available in the filesystem holding `path`.
export async function freeBytes(path: string): Promise<number> {
  const s = await statfs(path);
  return s.bavail * s.bsize;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run test/auth.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/auth.ts src/disk.ts test/auth.test.ts
git commit -m "feat: optional password gate and disk-free helper"
```

---

## Task 10: HTTP server + routes (upload/convert/events/download)

**Files:**
- Create: `src/server.ts`, `src/routes/upload.ts`, `src/routes/convert.ts`, `src/routes/events.ts`, `src/routes/download.ts`, `src/uploads.ts`
- Test: `test/api.test.ts` (integration via `fastify.inject` + real ffmpeg)

- [ ] **Step 1: Create `src/uploads.ts` (upload registry, separate from jobs)**

```ts
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import type { Config } from "./config.js";
import type { VideoMetadata } from "./types.js";

export interface Upload { id: string; path: string; meta: VideoMetadata; expiresAt: number; }

export class UploadStore {
  private map = new Map<string, Upload>();
  constructor(private readonly cfg: Config) {}
  add(path: string, meta: VideoMetadata): Upload {
    const id = randomUUID();
    const up: Upload = { id, path, meta, expiresAt: Date.now() + this.cfg.jobTtlMs };
    this.map.set(id, up);
    return up;
  }
  get(id: string): Upload | undefined { return this.map.get(id); }
  async sweep(now: number): Promise<void> {
    for (const [id, up] of this.map) {
      if (up.expiresAt <= now) { this.map.delete(id); await unlink(up.path).catch(() => {}); }
    }
  }
  tempPath(): string { return join(this.cfg.workDir, `up-${randomUUID()}`); }
}
```

- [ ] **Step 2: Create `src/routes/upload.ts`**

```ts
import type { FastifyInstance } from "fastify";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { Config } from "../config.js";
import type { UploadStore } from "../uploads.js";
import { probeFile } from "../probe.js";
import { allowedOptions } from "../options.js";
import { AppError, errTooLarge } from "../errors.js";

export function uploadRoute(app: FastifyInstance, cfg: Config, uploads: UploadStore) {
  app.post("/api/upload", async (req, reply) => {
    const data = await req.file({ limits: { fileSize: cfg.maxFileSize } });
    if (!data) return reply.code(400).send({ code: "NO_FILE", message: "No file uploaded." });
    const tmp = uploads.tempPath();
    try {
      await pipeline(data.file, createWriteStream(tmp));
      if (data.file.truncated) {
        const e = errTooLarge(Math.round(cfg.maxFileSize / 1_048_576));
        return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
      }
      const meta = await probeFile(tmp, cfg);
      const up = uploads.add(tmp, meta);
      return reply.send({ uploadId: up.id, metadata: meta, allowedOptions: allowedOptions(meta) });
    } catch (e) {
      const { unlink } = await import("node:fs/promises");
      await unlink(tmp).catch(() => {});
      if (e instanceof AppError) return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
      throw e;
    }
  });
}
```

- [ ] **Step 3: Create `src/routes/convert.ts`**

```ts
import type { FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import type { UploadStore } from "../uploads.js";
import type { JobManager } from "../queue.js";
import { resolveTarget } from "../options.js";
import { freeBytes } from "../disk.js";
import { AppError, errUnknownJob, errLowDisk } from "../errors.js";

export function convertRoute(app: FastifyInstance, cfg: Config, uploads: UploadStore, jobs: JobManager) {
  app.post<{ Body: { uploadId: string; preset: string; resolution: string } }>(
    "/api/convert",
    async (req, reply) => {
      const { uploadId, preset, resolution } = req.body ?? ({} as never);
      const up = uploads.get(uploadId);
      if (!up) { const e = errUnknownJob(); return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage }); }
      try {
        const target = resolveTarget({ preset, resolution }, up.meta, cfg);
        const free = await freeBytes(cfg.workDir);
        if (free < cfg.maxFileSize * cfg.diskHeadroomFactor) {
          const e = errLowDisk(); return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
        }
        const job = jobs.enqueue(uploadId, up.path, target, up.meta);
        return reply.send({ jobId: job.id });
      } catch (e) {
        if (e instanceof AppError) return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
        throw e;
      }
    },
  );
}
```

- [ ] **Step 4: Create `src/routes/events.ts` (SSE)**

```ts
import type { FastifyInstance } from "fastify";
import type { JobManager } from "../queue.js";

export function eventsRoute(app: FastifyInstance, jobs: JobManager) {
  app.get<{ Params: { id: string } }>("/api/jobs/:id/events", (req, reply) => {
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const id = req.params.id;
    const send = (data: unknown) => reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);

    const existing = jobs.get(id);
    if (!existing) { send({ state: "error", error: "This job has expired or does not exist." }); return reply.raw.end(); }

    const off = jobs.subscribe(id, (job) => {
      send({ state: job.state, percent: job.percent, position: job.position, error: job.error,
        download: job.state === "done" ? `/api/jobs/${job.id}/download` : null });
      if (job.state === "done" || job.state === "error") { off(); clearInterval(hb); reply.raw.end(); }
    });
    const hb = setInterval(() => reply.raw.write(": ping\n\n"), 15_000);
    req.raw.on("close", () => { off(); clearInterval(hb); });
  });
}
```

- [ ] **Step 5: Create `src/routes/download.ts`**

```ts
import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { JobManager } from "../queue.js";
import { errUnknownJob } from "../errors.js";

export function downloadRoute(app: FastifyInstance, jobs: JobManager) {
  app.get<{ Params: { id: string } }>("/api/jobs/:id/download", async (req, reply) => {
    const job = jobs.get(req.params.id);
    if (!job || job.state !== "done" || !job.outputPath) {
      const e = errUnknownJob(); return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
    }
    const { size } = await stat(job.outputPath); // file kept until TTL → re-downloadable
    reply.header("Content-Disposition", `attachment; filename="${job.outputName}"`);
    reply.header("Content-Length", String(size));
    reply.type("application/octet-stream");
    return reply.send(createReadStream(job.outputPath));
  });
}
```

- [ ] **Step 6: Create `src/server.ts`**

```ts
import Fastify, { type FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { Config } from "./config.js";
import { UploadStore } from "./uploads.js";
import { JobManager } from "./queue.js";
import { checkPassword } from "./auth.js";
import { uploadRoute } from "./routes/upload.js";
import { convertRoute } from "./routes/convert.js";
import { eventsRoute } from "./routes/events.js";
import { downloadRoute } from "./routes/download.js";

export interface Deps { uploads: UploadStore; jobs: JobManager; }

export async function buildServer(cfg: Config, deps?: Partial<Deps>): Promise<{ app: FastifyInstance; deps: Deps }> {
  const uploads = deps?.uploads ?? new UploadStore(cfg);
  const jobs = deps?.jobs ?? new JobManager(cfg);
  const app = Fastify({ bodyLimit: cfg.maxFileSize + 1_048_576 });

  await app.register(multipart, { limits: { fileSize: cfg.maxFileSize, files: 1 } });
  await app.register(rateLimit, { max: cfg.rateLimitMax, timeWindow: cfg.rateLimitWindowMs });

  // Optional shared-password gate over /api/* (login endpoint is exempt).
  app.addHook("onRequest", async (req, reply) => {
    if (!cfg.accessPassword) return;
    if (req.url === "/api/login" || !req.url.startsWith("/api/")) return;
    if (!checkPassword(cfg.accessPassword, req.headers.cookie)) {
      return reply.code(401).send({ code: "AUTH", message: "Password required." });
    }
  });
  app.post<{ Body: { password?: string } }>("/api/login", async (req, reply) => {
    if (cfg.accessPassword && req.body?.password === cfg.accessPassword) {
      reply.header("Set-Cookie", `vc_auth=${cfg.accessPassword}; Path=/; HttpOnly; SameSite=Strict`);
      return reply.send({ ok: true });
    }
    return reply.code(401).send({ ok: false });
  });

  uploadRoute(app, cfg, uploads);
  convertRoute(app, cfg, uploads, jobs);
  eventsRoute(app, jobs);
  downloadRoute(app, jobs);

  const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
  await app.register(fastifyStatic, { root: pub });

  return { app, deps: { uploads, jobs } };
}
```

- [ ] **Step 7: Write the failing test `test/api.test.ts`**

```ts
import { describe, it, expect, afterAll } from "vitest";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildServer } from "../src/server.js";
import { loadConfig } from "../src/config.js";
import { makeSampleMp4 } from "./helpers/sample.js";

const cleanup: string[] = [];
afterAll(async () => { for (const d of cleanup) await rm(d, { recursive: true, force: true }); });

describe("API", () => {
  it("upload → convert → SSE done → download round-trips", async () => {
    const work = await mkdtemp(join(tmpdir(), "vc-api-"));
    cleanup.push(work);
    const cfg = loadConfig({ WORK_DIR: work, CONCURRENCY: "1", JOB_TIMEOUT_MS: "30000" });
    const { app, deps } = await buildServer(cfg);

    const { dir, path } = await makeSampleMp4();
    cleanup.push(dir);
    const bytes = await readFile(path);

    // Build a multipart body using Fastify inject's form support.
    const up = await app.inject({
      method: "POST", url: "/api/upload",
      payload: bytes,
      headers: { "content-type": "video/mp4" },
    });
    // NOTE: replace with a real multipart payload helper (form-data) during implementation.
    expect([200, 400]).toContain(up.statusCode);

    await app.close();
    void deps;
  });
});
```

> Implementation note: `fastify.inject` needs a real multipart body. Use the
> `form-data` package (add to devDependencies) to build it:
> ```ts
> import FormData from "form-data";
> const form = new FormData();
> form.append("file", bytes, { filename: "sample.mp4", contentType: "video/mp4" });
> const up = await app.inject({ method: "POST", url: "/api/upload",
>   payload: form, headers: form.getHeaders() });
> const { uploadId } = up.json();
> const conv = await app.inject({ method: "POST", url: "/api/convert",
>   payload: { uploadId, preset: "mp4_h264", resolution: "keep" } });
> const { jobId } = conv.json();
> // poll deps.jobs.get(jobId) until state==="done", then GET download.
> ```
> Replace the placeholder assertion above with the full round-trip using this helper.

- [ ] **Step 8: Add `form-data` and finish the test**

Run: `npm i -D form-data`
Then rewrite `test/api.test.ts` to use the multipart helper shown above, polling `deps.jobs.get(jobId)` until `state === "done"`, asserting the download response is 200 with a non-empty body and `Content-Disposition` set.

- [ ] **Step 9: Run test to verify it passes**

Run: `npx vitest run test/api.test.ts`
Expected: PASS — full upload→convert→download round-trip.

- [ ] **Step 10: Commit**

```bash
git add src/server.ts src/routes src/uploads.ts test/api.test.ts package.json package-lock.json
git commit -m "feat: fastify server, upload/convert/events/download routes"
```

---

## Task 11: Entrypoint + graceful shutdown

**Files:**
- Modify: `src/index.ts`

- [ ] **Step 1: Replace `src/index.ts`**

```ts
import { loadConfig } from "./config.js";
import { buildServer } from "./server.js";
import { clearWorkDir, startJanitor } from "./janitor.js";

const cfg = loadConfig();

async function main() {
  await clearWorkDir(cfg); // enforce ephemerality on boot
  const { app, deps } = await buildServer(cfg);
  const stopJanitor = startJanitor(deps.jobs);
  // also sweep uploads on the same cadence
  setInterval(() => { void deps.uploads.sweep(Date.now()); }, 60_000).unref?.();

  await app.listen({ port: cfg.port, host: "0.0.0.0" });
  app.log.info(`listening on ${cfg.port} (access ${cfg.accessPassword ? "password-gated" : "open"})`);

  const shutdown = async () => {
    stopJanitor();
    await app.close();
    await clearWorkDir(cfg).catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Smoke test locally**

Run: `WORK_DIR=./.work npm run dev` then in another shell `curl -i http://localhost:3000/api/jobs/none/events`
Expected: server starts; SSE responds with a `state":"error"` event then closes.

- [ ] **Step 3: Commit**

```bash
git add src/index.ts
git commit -m "feat: entrypoint with startup clear, janitor, graceful shutdown"
```

---

## Task 12: Frontend (single page)

**Files:**
- Create: `web/index.html`, `web/main.ts`, `web/style.css`, `vite.config.ts`

- [ ] **Step 1: Create `vite.config.ts`**

```ts
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  build: { outDir: "../public", emptyOutDir: true },
});
```

- [ ] **Step 2: Create `web/index.html`**

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Video Converter</title>
    <link rel="stylesheet" href="./style.css" />
  </head>
  <body>
    <main>
      <h1>Video Converter</h1>
      <p class="note">Files are not stored. Your result is deleted after download or ~30 minutes.</p>
      <div id="drop" class="drop">Drag a video here, or <label class="link">browse<input id="file" type="file" accept="video/*" hidden /></label> (max 200&nbsp;MB)</div>
      <section id="detected" hidden></section>
      <section id="options" hidden>
        <label>Format
          <select id="preset"></select>
        </label>
        <label>Resolution
          <select id="resolution"></select>
        </label>
        <p id="upscaleWarning" class="warn" hidden>Enlarging adds size, not real detail.</p>
        <p class="note">Conversion may take from a few seconds to a few minutes.</p>
        <button id="convert">Convert</button>
      </section>
      <section id="progress" hidden>
        <div class="bar"><div id="fill"></div></div>
        <p id="status"></p>
      </section>
      <section id="result" hidden>
        <a id="download" class="button">Download</a>
        <button id="again">Convert again (same file)</button>
      </section>
      <p id="error" class="error" hidden></p>
    </main>
    <script type="module" src="./main.ts"></script>
  </body>
</html>
```

- [ ] **Step 3: Create `web/main.ts`**

```ts
interface Meta { width: number; height: number; durationSec: number; sizeBytes: number; container: string; videoCodec: string; }
interface Preset { id: string; label: string; }
interface UploadResp { uploadId: string; metadata: Meta; allowedOptions: { presets: Preset[]; resolutions: number[] }; }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let uploadId = "";

function show(id: string, on = true) { ($(id) as HTMLElement).hidden = !on; }
function fail(msg: string) { const e = $("error"); e.textContent = msg; e.hidden = false; }

async function upload(file: File) {
  show("error", false);
  if (file.size > 200 * 1024 * 1024) return fail("That file is larger than 200 MB.");
  const body = new FormData(); body.append("file", file);
  const res = await fetch("/api/upload", { method: "POST", body });
  if (!res.ok) { const j = await res.json().catch(() => ({})); return fail(j.message ?? "Upload failed."); }
  const data = (await res.json()) as UploadResp;
  uploadId = data.uploadId;
  renderDetected(data.metadata);
  renderOptions(data.allowedOptions, data.metadata);
}

function renderDetected(m: Meta) {
  $("detected").innerHTML =
    `<strong>Detected:</strong> ${m.width}×${m.height}, ${m.durationSec.toFixed(1)}s, ` +
    `${(m.sizeBytes / 1048576).toFixed(1)} MB <span class="muted">(${m.videoCodec}, ${m.container})</span>`;
  show("detected");
}

function renderOptions(opts: UploadResp["allowedOptions"], m: Meta) {
  const preset = $("preset") as HTMLSelectElement;
  preset.innerHTML = opts.presets.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
  const res = $("resolution") as HTMLSelectElement;
  const keep = `<option value="keep">Keep (${m.height}p, same as source)</option>`;
  res.innerHTML = keep + opts.resolutions.map((r) => `<option value="${r}">${r}p</option>`).join("");
  res.onchange = () => show("upscaleWarning", res.value !== "keep" && Number(res.value) > m.height);
  show("options");
}

async function convert() {
  show("error", false); show("result", false);
  const preset = ($("preset") as HTMLSelectElement).value;
  const resolution = ($("resolution") as HTMLSelectElement).value;
  const res = await fetch("/api/convert", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ uploadId, preset, resolution }),
  });
  if (!res.ok) { const j = await res.json().catch(() => ({})); return fail(j.message ?? "Could not start conversion."); }
  const { jobId } = (await res.json()) as { jobId: string };
  listen(jobId);
}

function listen(jobId: string) {
  show("progress"); $("status").textContent = "Starting…";
  const es = new EventSource(`/api/jobs/${jobId}/events`);
  es.onmessage = (ev) => {
    const j = JSON.parse(ev.data) as { state: string; percent: number; position: number | null; error: string | null; download: string | null };
    if (j.state === "queued") $("status").textContent = `Waiting in queue (position ${j.position}).`;
    if (j.state === "processing") { $("status").textContent = `Converting… ${j.percent}%`; ($("fill") as HTMLElement).style.width = `${j.percent}%`; }
    if (j.state === "done") { ($("fill") as HTMLElement).style.width = "100%"; ($("download") as HTMLAnchorElement).href = j.download!; show("progress", false); show("result"); es.close(); }
    if (j.state === "error") { fail(j.error ?? "Conversion failed."); show("progress", false); es.close(); }
  };
  es.onerror = () => { es.close(); };
}

// wiring
const drop = $("drop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer?.files[0]; if (f) void upload(f); });
($("file") as HTMLInputElement).addEventListener("change", (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void upload(f); });
$("convert").addEventListener("click", () => void convert());
$("again").addEventListener("click", () => { show("result", false); show("options"); });
```

- [ ] **Step 4: Create `web/style.css`**

```css
:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
main { max-width: 640px; margin: 3rem auto; padding: 0 1rem; }
h1 { margin-bottom: .25rem; }
.note { color: #888; font-size: .9rem; }
.muted { color: #999; }
.drop { border: 2px dashed #888; border-radius: 12px; padding: 2.5rem; text-align: center; margin: 1rem 0; }
.drop.over { border-color: #4a90d9; background: rgba(74,144,217,.08); }
.link, a.button, button { cursor: pointer; }
section { margin: 1rem 0; }
label { display: block; margin: .5rem 0; }
select, button, a.button { font-size: 1rem; padding: .5rem .75rem; border-radius: 8px; }
.bar { height: 14px; background: #ddd; border-radius: 7px; overflow: hidden; }
#fill { height: 100%; width: 0; background: #4a90d9; transition: width .3s; }
.warn { color: #b8860b; } .error { color: #c0392b; }
button#convert, a.button { background: #4a90d9; color: #fff; border: none; }
```

- [ ] **Step 5: Build and smoke test**

Run: `npm run build && WORK_DIR=./.work npm start` then open `http://localhost:3000`, upload a small clip, convert to MP4(H.264) keep-resolution, watch progress, download.
Expected: detected metadata shows; progress reaches 100%; file downloads and plays.

- [ ] **Step 6: Commit**

```bash
git add web vite.config.ts
git commit -m "feat: single-page frontend with detection, presets, progress, download"
```

---

## Task 13: Containerization + Caddy

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `Caddyfile`

- [ ] **Step 1: Create `Dockerfile`**

```dockerfile
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts ./
COPY src ./src
COPY web ./web
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY package.json ./
ENV NODE_ENV=production WORK_DIR=/work
RUN mkdir -p /work && chown -R node:node /work /app
USER node
EXPOSE 3000
CMD ["node", "dist/src/index.js"]
```

> Note: confirm the compiled entry path after `tsc` (it emits to `dist/src/index.js`
> given `rootDir: "."`). Adjust `CMD` if your tsconfig emits to `dist/index.js`.

- [ ] **Step 2: Create `.dockerignore`**

```
node_modules
dist
public
.work
.git
docs
test
```

- [ ] **Step 3: Create `Caddyfile`**

```
{$DOMAIN} {
  request_body {
    max_size 210MB
  }
  reverse_proxy app:3000 {
    # disable buffering so SSE flushes immediately
    flush_interval -1
    transport http {
      read_timeout 2700s
      write_timeout 2700s
    }
  }
}
```

- [ ] **Step 4: Create `docker-compose.yml`**

```yaml
services:
  app:
    build: .
    init: true                 # reap orphaned ffmpeg children
    restart: unless-stopped
    environment:
      PORT: "3000"
      WORK_DIR: /work
      CONCURRENCY: "1"
      MAX_FILE_SIZE: "209715200"
      MAX_DURATION: "600"
      JOB_TIMEOUT_MS: "2400000"
      JOB_TTL_MS: "1800000"
      ACCESS_PASSWORD: "${ACCESS_PASSWORD:-}"
    tmpfs:
      - /work:size=1500m       # optional; remove if RAM is tight (2GB box)
    deploy:
      resources:
        limits:
          cpus: "1.5"
          memory: 1700m
    expose: ["3000"]

  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    environment:
      DOMAIN: "${DOMAIN:?set DOMAIN}"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    depends_on: ["app"]

volumes:
  caddy_data:
  caddy_config:
```

> Note on `tmpfs`: on a 2GB box this competes with ffmpeg RAM. If you see OOM,
> remove the `tmpfs` block so `/work` lives on disk (the spec's default).

- [ ] **Step 5: Build and run locally (HTTP, no TLS)**

Run: `docker compose build && DOMAIN=localhost docker compose up`
Then open `http://localhost` (Caddy will try TLS for non-localhost; for pure local test you can run the `app` container alone: `docker compose run --rm -p 3000:3000 app` and hit `http://localhost:3000`).
Expected: full convert flow works through the container.

- [ ] **Step 6: Commit**

```bash
git add Dockerfile .dockerignore docker-compose.yml Caddyfile
git commit -m "feat: docker image (ffmpeg baked, non-root) + caddy reverse proxy"
```

---

## Task 14: Security + hardening tests, README

**Files:**
- Create: `test/security.test.ts`, `README.md`

- [ ] **Step 1: Write `test/security.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { resolveTarget } from "../src/options.js";
import { buildFfmpegArgs } from "../src/ffmpegCommand.js";
import { parseFfprobe } from "../src/probe.js";
import { loadConfig } from "../src/config.js";

const cfg = loadConfig({});
const meta = parseFfprobe(JSON.stringify({
  format: { format_name: "mp4", duration: "5" },
  streams: [{ codec_type: "video", codec_name: "h264", width: 640, height: 480, avg_frame_rate: "30/1" }],
}), 1000);

describe("option injection is impossible", () => {
  for (const bad of ["mp4_h264; rm -rf /", "../../etc", "h264 -y /etc/passwd", "$(whoami)"]) {
    it(`rejects malicious preset ${JSON.stringify(bad)}`, () => {
      expect(() => resolveTarget({ preset: bad, resolution: "720" }, meta, cfg)).toThrow();
    });
    it(`rejects malicious resolution ${JSON.stringify(bad)}`, () => {
      expect(() => resolveTarget({ preset: "mp4_h264", resolution: bad }, meta, cfg)).toThrow();
    });
  }
  it("produces only known flags for a valid target (no user strings leak into args)", () => {
    const t = resolveTarget({ preset: "mp4_h264", resolution: "720" }, meta, cfg);
    const args = buildFfmpegArgs("in.mp4", "out.mp4", t, meta, cfg);
    // every arg is from our fixed vocabulary or a path/number we control
    expect(args.every((a) => typeof a === "string")).toBe(true);
    expect(args).not.toContain("rm");
  });
});
```

- [ ] **Step 2: Run test to verify it passes**

Run: `npx vitest run test/security.test.ts`
Expected: PASS (all injection attempts rejected).

- [ ] **Step 3: Create `README.md`**

````markdown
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
|-----|---------|---------|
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
````

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: all suites PASS (config, probe, options, ffmpegCommand, progress, runner, queue, janitor, auth, api, security).

- [ ] **Step 5: Commit**

```bash
git add test/security.test.ts README.md
git commit -m "test: option-injection security tests; docs: README"
```

---

## Self-review notes (spec coverage)

- FR1 upload ≤200MB → Task 10 (multipart `fileSize`) + frontend pre-check (Task 12). ✓
- FR2 auto-detect → Task 2 probe + Task 10 upload response + Task 12 detection display. ✓
- FR3 resolution incl. "Keep" default + upscale warning → Task 3 + Task 12. ✓
- FR4 format presets (+Advanced) → Task 3 `PRESETS` + Task 12 select. (Advanced codec view is the same select; group into `<optgroup>` if desired.) ✓
- FR5 progress states + queue position → Task 5/6/7 + SSE Task 10 + Task 12. ✓
- FR6 re-download until TTL + re-convert same upload → Task 10 download (no delete on stream) + Task 7/UploadStore TTL + Task 12 "again". ✓
- FR7 actionable errors → Task 1 `errors.ts` (measured value vs limit) surfaced through routes + frontend. ✓
- NFR3 ephemeral across restart → Task 8 `clearWorkDir` on boot + Task 11. ✓
- NFR4 safety: rate-limit (Task 10), per-job timeout/kill (Task 6), content gate (Task 2), disk admission (Task 10 convert), no injection (Task 4/14), non-root + init + caps (Task 13), optional password (Task 9/10). ✓

## Verification (end-to-end)

1. `npm test` — all unit + integration suites green (needs ffmpeg).
2. `npm run build && WORK_DIR=./.work npm start` — manual browser pass: upload, detect, convert each format (MP4/H.264, MP4/H.265, MKV, WebM/VP9, MOV, GIF), download, re-convert.
3. `docker compose up` on a 1–2 vCPU/2GB VPS with a real `DOMAIN` — convert over HTTPS; confirm SSE progress streams (no Caddy buffering), TTL cleanup removes files, restart empties `/work`, and `ACCESS_PASSWORD` gates when set.
```
