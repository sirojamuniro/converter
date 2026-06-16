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
