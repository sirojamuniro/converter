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
