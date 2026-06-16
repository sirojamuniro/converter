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

    const job = jm.enqueue("ip1", "u1", path, target, meta);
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
    jm.enqueue("ipA", "u1", path, target, meta); // fills the single slot
    // Different IP so the rejection is from the global queue bound, not the per-IP guard.
    expect(() => jm.enqueue("ipB", "u2", path, target, meta)).toThrow(/busy/i);
  });
});
