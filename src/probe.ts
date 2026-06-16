import { execa } from "execa";
import { stat } from "node:fs/promises";
import type { Config } from "./config.js";
import type { VideoMetadata } from "./types.js";
import { errNotVideo, errTooLong, errTooManyPixels } from "./errors.js";

function parseFps(raw: string | undefined): number {
  if (!raw || raw === "0/0") return 0;
  const [n, d] = raw.split("/").map(Number);
  if (!n || !d) return 0;
  return n / d;
}

export function parseFfprobe(json: string, sizeBytes: number): VideoMetadata {
  const data = JSON.parse(json) as {
    format?: { format_name?: string; duration?: string; bit_rate?: string };
    streams?: Array<Record<string, unknown>>;
  };
  const streams = data.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video");
  const a = streams.find((s) => s.codec_type === "audio");
  return {
    container: data.format?.format_name ?? "",
    videoCodec: (v?.codec_name as string) ?? "",
    audioCodec: (a?.codec_name as string) ?? null,
    width: Number(v?.width ?? 0),
    height: Number(v?.height ?? 0),
    durationSec: Number(data.format?.duration ?? 0),
    fps: parseFps(v?.avg_frame_rate as string | undefined),
    bitrate: data.format?.bit_rate ? Number(data.format.bit_rate) : null,
    sizeBytes,
  };
}

export function assertAllowed(meta: VideoMetadata, cfg: Config): void {
  if (!meta.videoCodec || meta.width <= 0 || meta.height <= 0) throw errNotVideo();
  if (meta.durationSec > cfg.maxDurationSec) throw errTooLong(cfg.maxDurationSec, meta.durationSec);
  if (meta.width * meta.height > cfg.maxPixels) throw errTooManyPixels(meta.width, meta.height, cfg.maxPixels);
}

export async function probeFile(path: string, cfg: Config): Promise<VideoMetadata> {
  let stdout: string;
  try {
    ({ stdout } = await execa(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", "-i", path],
      { timeout: 15_000 },
    ));
  } catch {
    throw errNotVideo();
  }
  const { size } = await stat(path);
  const meta = parseFfprobe(stdout, size);
  assertAllowed(meta, cfg);
  return meta;
}
