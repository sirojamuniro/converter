import { describe, it, expect, afterAll } from "vitest";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import FormData from "form-data";
import { buildServer } from "../src/server.js";
import { loadConfig } from "../src/config.js";
import { makeSampleMp4 } from "./helpers/sample.js";

const cleanup: string[] = [];
afterAll(async () => { for (const d of cleanup) await rm(d, { recursive: true, force: true }); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("API", () => {
  it("upload → convert → done → download round-trips", async () => {
    const work = await mkdtemp(join(tmpdir(), "vc-api-"));
    cleanup.push(work);
    const cfg = loadConfig({ WORK_DIR: work, CONCURRENCY: "1", JOB_TIMEOUT_MS: "30000" });
    const { app, deps } = await buildServer(cfg);

    const { dir, path } = await makeSampleMp4();
    cleanup.push(dir);
    const bytes = await readFile(path);

    // Build a real multipart body with form-data.
    const form = new FormData();
    form.append("file", bytes, { filename: "sample.mp4", contentType: "video/mp4" });
    const up = await app.inject({
      method: "POST", url: "/api/upload",
      payload: form, headers: form.getHeaders(),
    });
    expect(up.statusCode).toBe(200);
    const { uploadId } = up.json() as { uploadId: string };
    expect(uploadId).toBeTruthy();

    // Start conversion.
    const conv = await app.inject({
      method: "POST", url: "/api/convert",
      payload: { uploadId, preset: "mp4_h264", resolution: "keep" },
    });
    expect(conv.statusCode).toBe(200);
    const { jobId } = conv.json() as { jobId: string };
    expect(jobId).toBeTruthy();

    // Poll the job until it finishes (with an overall timeout).
    const deadline = Date.now() + 30_000;
    let state = "queued";
    while (Date.now() < deadline) {
      const job = deps.jobs.get(jobId);
      state = job?.state ?? "error";
      if (state === "done" || state === "error") break;
      await sleep(100);
    }
    expect(state).toBe("done");

    // Download the result.
    const dl = await app.inject({ method: "GET", url: `/api/jobs/${jobId}/download` });
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.length).toBeGreaterThan(0);
    expect(dl.headers["content-disposition"]).toBeTruthy();

    await app.close();
  }, 60_000);
});
