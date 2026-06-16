import { describe, it, expect, afterAll } from "vitest";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { execa } from "execa";
import { buildFfmpegArgs } from "../src/ffmpegCommand.js";
import { runFfmpeg } from "../src/runner.js";
import { resolveTarget } from "../src/options.js";
import { loadConfig } from "../src/config.js";
import { parseFfprobe } from "../src/probe.js";
import { makeSampleMp4 } from "./helpers/sample.js";

// End-to-end engine tests: these actually RUN the args the builder produces through
// ffmpeg and ffprobe the result. They exist because the unit tests only string-assert
// the command — a broken filtergraph (e.g. a self-referencing scale) would pass those
// but fail here.
const cfg = loadConfig({});
const meta = parseFfprobe(JSON.stringify({
  format: { format_name: "mp4", duration: "2" },
  streams: [{ codec_type: "video", codec_name: "h264", width: 320, height: 240, avg_frame_rate: "15/1" }],
}), 1000);

const cleanup: string[] = [];
afterAll(async () => { for (const d of cleanup) await rm(d, { recursive: true, force: true }); });

async function probeStreams(path: string) {
  const { stdout } = await execa("ffprobe", [
    "-v", "error", "-print_format", "json", "-show_format", "-show_streams", "-i", path,
  ]);
  return JSON.parse(stdout) as { streams: Array<{ codec_type: string; codec_name: string; height?: number }> };
}

describe("conversion engine (real ffmpeg)", () => {
  it("applies the scale filter and outputs the requested even height", async () => {
    const { dir, path } = await makeSampleMp4();
    cleanup.push(dir);
    const out = join(dir, "scaled.mp4");
    const target = resolveTarget({ preset: "mp4_h264", resolution: "720" }, meta, cfg);
    const args = buildFfmpegArgs(path, out, target, meta, cfg);
    await runFfmpeg(args, { timeoutMs: 30_000, totalSec: 2 }).promise;
    const v = (await probeStreams(out)).streams.find((s) => s.codec_type === "video");
    expect(v).toBeTruthy();
    expect(v!.height).toBe(720);
  });

  const cases = [
    { preset: "mp4_h264", ext: "mp4", vcodec: "h264" },
    { preset: "mp4_h265", ext: "mp4", vcodec: "hevc" },
    { preset: "mkv_h265", ext: "mkv", vcodec: "hevc" },
    { preset: "webm_vp9", ext: "webm", vcodec: "vp9" },
    { preset: "mov_h264", ext: "mov", vcodec: "h264" },
    { preset: "gif", ext: "gif", vcodec: "gif" },
  ];

  for (const c of cases) {
    it(`converts to ${c.preset} producing a valid ${c.vcodec} stream`, async () => {
      const { dir, path } = await makeSampleMp4();
      cleanup.push(dir);
      const out = join(dir, `out.${c.ext}`);
      const target = resolveTarget({ preset: c.preset, resolution: "360" }, meta, cfg);
      const args = buildFfmpegArgs(path, out, target, meta, cfg);
      await runFfmpeg(args, { timeoutMs: 60_000, totalSec: 2 }).promise;
      const v = (await probeStreams(out)).streams.find((s) => s.codec_type === "video");
      expect(v).toBeTruthy();
      expect(v!.codec_name).toBe(c.vcodec);
    });
  }
});
