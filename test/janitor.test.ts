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
