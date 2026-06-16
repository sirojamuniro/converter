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
