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

const meta720 = parseFfprobe(JSON.stringify({
  format: { format_name: "mp4", duration: "5" },
  streams: [{ codec_type: "video", codec_name: "h264", width: 1280, height: 720, avg_frame_rate: "30/1" }],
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
    expect(a).toContain("scale=-2:720");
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
  it("social presets use optimized CRF, profile, level, GOP, tune, and audio", () => {
    const a = buildFfmpegArgs("in.mp4", "out", resolveTarget({ preset: "shopee", resolution: "1080" }, meta, cfg), meta, cfg).join(" ");
    expect(a).toContain("-crf 18");
    expect(a).toContain("-preset slow");
    expect(a).toContain("-tune film");
    expect(a).toContain("-profile:v high");
    expect(a).toContain("-level:v 4.1");
    expect(a).toContain("-g 60");
    expect(a).toContain("-c:a aac -b:a 192k");
    expect(a).toContain("aq-mode=3:deblock=-1,-1");
  });
  it("social upscale uses CRF 15 instead of 18 and includes hqdn3d denoising", () => {
    const a = buildFfmpegArgs(
      "in.mp4",
      "out",
      resolveTarget({ preset: "shopee", resolution: "1080" }, meta720, cfg),
      meta720,
      cfg,
    ).join(" ");
    expect(a).toContain("-crf 15");
    expect(a).toContain("hqdn3d=4:3:6:4.5");
    expect(a).toContain("-preset slow");
  });
  it("generates correct filter complexes for vertical layout 916_blur with lanczos flags", () => {
    const a = buildFfmpegArgs(
      "in.mp4",
      "out",
      resolveTarget({ preset: "tiktok", resolution: "720", aspectRatio: "916_blur", sharpen: "light" }, meta, cfg),
      meta,
      cfg,
    ).join(" ");
    expect(a).toContain("-filter_complex");
    expect(a).toContain("split[original][copy]");
    expect(a).toContain("boxblur=");
    expect(a).toContain("overlay=");
    expect(a).toContain("flags=lanczos");
    expect(a).toContain("cas=0.35");
  });
  it("upscaling with 916_blur includes denoising and lanczos on all scale operations", () => {
    const a = buildFfmpegArgs(
      "in.mp4",
      "out",
      resolveTarget({ preset: "tiktok", resolution: "1080", aspectRatio: "916_blur" }, meta720, cfg),
      meta720,
      cfg,
    ).join(" ");
    expect(a).toContain("hqdn3d=4:3:6:4.5");
    expect(a).toContain("flags=lanczos");
    // Auto-sharpen should kick in for upscale
    expect(a).toContain("cas=0.35");
  });
  it("strong sharpen uses stronger CAS parameters", () => {
    const a = buildFfmpegArgs(
      "in.mp4",
      "out",
      resolveTarget({ preset: "mp4_h264", resolution: "1080", sharpen: "strong" }, meta, cfg),
      meta,
      cfg,
    ).join(" ");
    expect(a).toContain("cas=0.7");
  });
  it("no denoising when downscaling", () => {
    const a = args({ preset: "mp4_h264", resolution: "720" }).join(" ");
    expect(a).not.toContain("hqdn3d");
  });
  it("appends target frame rate (framerate filter) and target bitrate (-b:v, -maxrate) when custom settings are chosen", () => {
    const a = buildFfmpegArgs(
      "in.mp4",
      "out",
      resolveTarget({ preset: "mp4_h264", resolution: "1080", fps: "60", bitrateMbps: "20" }, meta, cfg),
      meta,
      cfg,
    ).join(" ");
    expect(a).toContain("framerate=fps=60");
    expect(a).not.toContain("-r ");
    expect(a).toContain("-b:v 20M");
    expect(a).toContain("-maxrate 30M");
    expect(a).toContain("-bufsize 40M");
    expect(a).not.toContain("-crf 23");
  });
  it("social_all preset is recognized as a social preset and uses CAS & Slow preset", () => {
    const a = buildFfmpegArgs(
      "in.mp4",
      "out",
      resolveTarget({ preset: "social_all", resolution: "1080" }, meta720, cfg),
      meta720,
      cfg,
    ).join(" ");
    expect(a).toContain("-crf 15");
    expect(a).toContain("hqdn3d=4:3:6:4.5");
    expect(a).toContain("-preset slow");
    expect(a).toContain("-tune film");
  });
  it("never embeds raw user input — args are an array, not a shell string", () => {
    const a = args({ preset: "mp4_h264", resolution: "720" });
    expect(Array.isArray(a)).toBe(true);
  });
});
