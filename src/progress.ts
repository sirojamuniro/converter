export function parseOutTimeUs(chunk: string): number | null {
  const us = chunk.match(/out_time_us=(\d+)/);
  if (us) return Number(us[1]);
  const ms = chunk.match(/out_time_ms=(\d+)/); // ffmpeg emits microseconds here too
  if (ms) return Number(ms[1]);
  return null;
}

export class ProgressTracker {
  private last = 0;
  constructor(private readonly totalSec: number) {}

  // Feed a chunk of ffmpeg -progress output; returns current monotonic percent.
  push(chunk: string): number {
    if (/progress=end/.test(chunk)) {
      this.last = 100;
      return 100;
    }
    if (this.totalSec <= 0) return 0; // indeterminate
    const us = parseOutTimeUs(chunk);
    if (us === null) return this.last;
    const pct = Math.min(99, Math.floor((us / 1_000_000 / this.totalSec) * 100));
    if (pct > this.last) this.last = pct;
    return this.last;
  }
}
