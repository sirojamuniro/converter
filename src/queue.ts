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
const PER_IP_MAX = 1; // open-access guard: at most one in-flight job per client IP
type Listener = (job: Job) => void;

export class JobManager {
  private jobs = new Map<string, Job>();
  private listeners = new Map<string, Set<Listener>>();
  private cancels = new Map<string, () => void>();
  private ipActive = new Map<string, number>();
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

  private releaseIp(clientIp: string): void {
    const n = (this.ipActive.get(clientIp) ?? 1) - 1;
    if (n <= 0) this.ipActive.delete(clientIp); else this.ipActive.set(clientIp, n);
  }

  enqueue(clientIp: string, uploadId: string, inputPath: string, target: ResolvedTarget, meta: VideoMetadata): Job {
    if (this.pending() >= this.cfg.queueMax) throw errBusy();
    if ((this.ipActive.get(clientIp) ?? 0) >= PER_IP_MAX) throw errBusy();
    const id = randomUUID();
    const now = Date.now();
    const outputName = `converted-${id.slice(0, 8)}.${EXT[target.container]}`;
    const outputPath = join(this.cfg.workDir, `${id}.${EXT[target.container]}`);
    const job: Job = {
      id, uploadId, state: "queued", percent: 0, position: this.pending() + 1, error: null,
      inputPath, outputPath: null, outputName, createdAt: now, expiresAt: now + this.cfg.jobTtlMs,
    };
    this.jobs.set(id, job);
    this.ipActive.set(clientIp, (this.ipActive.get(clientIp) ?? 0) + 1);
    this.emit(job);

    void this.queue.add(async () => {
      try {
        job.state = "processing"; job.position = null; this.emit(job);
        const args = buildFfmpegArgs(inputPath, outputPath, target, meta, this.cfg);
        const handle = runFfmpeg(args, {
          timeoutMs: this.cfg.jobTimeoutMs,
          totalSec: meta.durationSec,
          onProgress: (p) => { if (p !== job.percent) { job.percent = p; this.emit(job); } },
        });
        this.cancels.set(id, handle.cancel);
        await handle.promise;
        job.state = "done"; job.percent = 100; job.outputPath = outputPath; this.emit(job);
      } catch {
        // Any failure (build error, ffmpeg non-zero, timeout, OOM kill) → clean terminal state.
        job.state = "error";
        job.error = "Conversion failed. Please try a different format or a shorter clip.";
        this.emit(job);
        await unlink(outputPath).catch(() => {}); // drop any partial output
      } finally {
        this.cancels.delete(id);
        this.releaseIp(clientIp);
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

  // Cancel any running job and drain the queue (called on graceful shutdown).
  async shutdown(): Promise<void> {
    this.queue.clear();
    for (const cancel of this.cancels.values()) cancel();
    await this.queue.onIdle().catch(() => {});
  }

  all(): Job[] { return [...this.jobs.values()]; }
}
