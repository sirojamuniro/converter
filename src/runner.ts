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

  let killTimer: NodeJS.Timeout | undefined;
  const timer = setTimeout(() => {
    timedOut = true;
    killGroup("SIGTERM");
    killTimer = setTimeout(() => killGroup("SIGKILL"), 3000); // escalate only if SIGTERM is ignored
  }, opts.timeoutMs);
  const clearTimers = () => { clearTimeout(timer); if (killTimer) clearTimeout(killTimer); };

  child.stdout.on("data", (b: Buffer) => {
    const pct = tracker.push(b.toString());
    opts.onProgress?.(pct);
  });
  child.stderr.on("data", (b: Buffer) => { stderr += b.toString(); if (stderr.length > 8192) stderr = stderr.slice(-8192); });

  const promise = new Promise<void>((resolve, reject) => {
    child.on("error", (e) => { clearTimers(); reject(e); });
    child.on("close", (code) => {
      clearTimers();
      if (timedOut) return reject(new Error("Conversion timed out."));
      if (code === 0) { opts.onProgress?.(100); return resolve(); }
      reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`));
    });
  });

  return { promise, cancel: () => { timedOut = true; killGroup("SIGKILL"); } };
}
