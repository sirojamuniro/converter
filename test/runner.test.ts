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
