import { describe, it, expect } from "vitest";
import { PRESETS, allowedOptions, resolveTarget } from "../src/options.js";
import { parseFfprobe } from "../src/probe.js";
import { loadConfig } from "../src/config.js";

const cfg = loadConfig({ GIF_MAX_HEIGHT: "480" });
const meta = parseFfprobe(JSON.stringify({
  format: { format_name: "mp4", duration: "5" },
  streams: [{ codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1" }],
}), 1000);

describe("allowedOptions", () => {
  it("lists all 6 presets and resolution choices", () => {
    const opts = allowedOptions(meta);
    expect(opts.presets.map((p) => p.id)).toContain("mp4_h264");
    expect(opts.presets).toHaveLength(6);
    expect(opts.resolutions).toContain(720);
  });
});

describe("resolveTarget", () => {
  it("resolves a valid preset + resolution to even height", () => {
    const t = resolveTarget({ preset: "mp4_h264", resolution: "720" }, meta, cfg);
    expect(t.container).toBe("mp4");
    expect(t.codec).toBe("h264");
    expect(t.height).toBe(720);
  });
  it("supports 'keep' resolution", () => {
    const t = resolveTarget({ preset: "webm_vp9", resolution: "keep" }, meta, cfg);
    expect(t.height).toBe("keep");
  });
  it("rejects an unknown preset", () => {
    expect(() => resolveTarget({ preset: "evil", resolution: "720" }, meta, cfg)).toThrow(/unknown format/i);
  });
  it("rejects an unknown resolution", () => {
    expect(() => resolveTarget({ preset: "mp4_h264", resolution: "999" }, meta, cfg)).toThrow(/resolution/i);
  });
  it("clamps GIF height to the GIF max", () => {
    const t = resolveTarget({ preset: "gif", resolution: "1080" }, meta, cfg);
    expect(t.height).toBe(480);
  });
});
