import { execa } from "execa";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Generate a tiny 2-second 320x240 test clip; returns its path.
export async function makeSampleMp4(): Promise<{ dir: string; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), "vc-test-"));
  const path = join(dir, "sample.mp4");
  await execa("ffmpeg", [
    "-f", "lavfi", "-i", "testsrc=size=320x240:rate=15:duration=2",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-y", path,
  ]);
  return { dir, path };
}
