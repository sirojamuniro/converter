import { describe, it, expect } from "vitest";
import { parseFfprobe, assertAllowed } from "../src/probe.js";
import { loadConfig } from "../src/config.js";

const cfg = loadConfig({ MAX_DURATION: "600", MAX_PIXELS: "8294400" });

const sampleJson = JSON.stringify({
  format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "5.0", bit_rate: "800000" },
  streams: [
    { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1" },
    { codec_type: "audio", codec_name: "aac" },
  ],
});

describe("parseFfprobe", () => {
  it("extracts metadata from ffprobe JSON", () => {
    const m = parseFfprobe(sampleJson, 1_000_000);
    expect(m.videoCodec).toBe("h264");
    expect(m.audioCodec).toBe("aac");
    expect(m.width).toBe(1920);
    expect(m.height).toBe(1080);
    expect(m.durationSec).toBeCloseTo(5.0);
    expect(m.fps).toBeCloseTo(30);
    expect(m.sizeBytes).toBe(1_000_000);
  });

  it("returns null audioCodec when no audio stream", () => {
    const json = JSON.stringify({
      format: { format_name: "mp4", duration: "2.0" },
      streams: [{ codec_type: "video", codec_name: "h264", width: 640, height: 480, avg_frame_rate: "25/1" }],
    });
    expect(parseFfprobe(json, 100).audioCodec).toBeNull();
  });
});

describe("assertAllowed", () => {
  const base = parseFfprobe(sampleJson, 1_000_000);
  it("passes for a normal clip", () => {
    expect(() => assertAllowed(base, cfg)).not.toThrow();
  });
  it("rejects when no video stream", () => {
    const audioOnly = parseFfprobe(JSON.stringify({
      format: { format_name: "mp3", duration: "5" },
      streams: [{ codec_type: "audio", codec_name: "mp3" }],
    }), 100);
    expect(() => assertAllowed(audioOnly, cfg)).toThrow(/no playable video/i);
  });
  it("rejects when too long", () => {
    expect(() => assertAllowed({ ...base, durationSec: 999 }, cfg)).toThrow(/maximum is 600s/);
  });
  it("rejects when too many pixels", () => {
    expect(() => assertAllowed({ ...base, width: 7680, height: 4320 }, cfg)).toThrow(/exceeds the allowed maximum/);
  });
});
