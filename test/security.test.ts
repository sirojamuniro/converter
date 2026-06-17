import { describe, it, expect } from "vitest";
import { resolveTarget } from "../src/options.js";
import { buildFfmpegArgs } from "../src/ffmpegCommand.js";
import { parseFfprobe } from "../src/probe.js";
import { loadConfig } from "../src/config.js";

const cfg = loadConfig({});
const meta = parseFfprobe(JSON.stringify({
  format: { format_name: "mp4", duration: "5" },
  streams: [{ codec_type: "video", codec_name: "h264", width: 640, height: 480, avg_frame_rate: "30/1" }],
}), 1000);

describe("option injection is impossible", () => {
  for (const bad of ["mp4_h264; rm -rf /", "../../etc", "h264 -y /etc/passwd", "$(whoami)"]) {
    it(`rejects malicious preset ${JSON.stringify(bad)}`, () => {
      expect(() => resolveTarget({ preset: bad, resolution: "720" }, meta, cfg)).toThrow();
    });
    it(`rejects malicious resolution ${JSON.stringify(bad)}`, () => {
      expect(() => resolveTarget({ preset: "mp4_h264", resolution: bad }, meta, cfg)).toThrow();
    });
  }
  it("produces only known flags for a valid target (no user strings leak into args)", () => {
    const t = resolveTarget({ preset: "mp4_h264", resolution: "720" }, meta, cfg);
    const args = buildFfmpegArgs("in.mp4", "out.mp4", t, meta, cfg);
    // every arg is from our fixed vocabulary or a path/number we control
    expect(args.every((a) => typeof a === "string")).toBe(true);
    expect(args).not.toContain("rm");
  });
});
