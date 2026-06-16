import { describe, it, expect } from "vitest";
import { parseOutTimeUs, ProgressTracker } from "../src/progress.js";

describe("parseOutTimeUs", () => {
  it("reads out_time_us", () => {
    expect(parseOutTimeUs("frame=1\nout_time_us=2500000\nprogress=continue\n")).toBe(2_500_000);
  });
  it("falls back to out_time_ms (which ffmpeg emits in microseconds)", () => {
    expect(parseOutTimeUs("out_time_ms=1000000\n")).toBe(1_000_000);
  });
  it("returns null when absent", () => {
    expect(parseOutTimeUs("frame=10\n")).toBeNull();
  });
});

describe("ProgressTracker", () => {
  it("computes percent against total duration, clamped 0..99 until end", () => {
    const t = new ProgressTracker(10); // 10 seconds
    expect(t.push("out_time_us=5000000\n")).toBe(50);
    expect(t.push("out_time_us=9999000\n")).toBeLessThanOrEqual(99);
  });
  it("never decreases (monotonic)", () => {
    const t = new ProgressTracker(10);
    t.push("out_time_us=8000000\n");
    expect(t.push("out_time_us=2000000\n")).toBe(80);
  });
  it("reports 100 only on progress=end", () => {
    const t = new ProgressTracker(10);
    t.push("out_time_us=5000000\n");
    expect(t.push("progress=end\n")).toBe(100);
  });
  it("returns 0 for unknown total (indeterminate)", () => {
    const t = new ProgressTracker(0);
    expect(t.push("out_time_us=5000000\n")).toBe(0);
  });
});
