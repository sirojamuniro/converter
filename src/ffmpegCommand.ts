import type { Config } from "./config.js";
import type { ResolvedTarget, VideoMetadata } from "./types.js";

// Returns the scale filter string, or null when height === "keep".
// `-2` lets ffmpeg compute a width that preserves aspect ratio AND is divisible
// by 2 (required by most encoders). Do NOT reference `ow` here — a width
// expression that references the output width is self-referential and ffmpeg
// rejects it ("Width expression cannot be self-referencing").
function scaleFilter(height: number | "keep"): string | null {
  if (height === "keep") return null;
  return `scale=-2:${height}:flags=lanczos`;
}

export function buildFfmpegArgs(
  input: string,
  output: string,
  t: ResolvedTarget,
  _meta: VideoMetadata,
  cfg: Config,
): string[] {
  const pre = ["-nostdin", "-y", "-i", input];
  const progress = ["-progress", "pipe:1"];
  const scale = scaleFilter(t.height);

  if (t.codec === "gif") {
    const fps = cfg.gifFps;
    const sc = scale ? `,${scale}` : "";
    // single-graph palette: split -> palettegen -> paletteuse
    const vf = `fps=${fps}${sc},split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`;
    // GIF gets its own hard duration cap (its size/CPU cost scales badly with length).
    return [...pre, ...progress, "-an", "-t", String(cfg.gifMaxDurationSec), "-vf", vf, output];
  }

  const vf = scale ? ["-vf", scale] : [];
  let video: string[];
  switch (t.codec) {
    case "h264":
      video = ["-c:v", "libx264", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p"];
      break;
    case "h265":
      video = ["-c:v", "libx265", "-preset", "fast", "-crf", "28", "-pix_fmt", "yuv420p", "-tag:v", "hvc1"];
      break;
    case "vp9":
      video = ["-c:v", "libvpx-vp9", "-crf", "31", "-b:v", "0", "-row-mt", "1", "-cpu-used", "4"];
      break;
    default:
      throw new Error(`unhandled codec ${t.codec}`);
  }
  const audio = t.container === "webm" ? ["-c:a", "libopus", "-b:a", "128k"] : ["-c:a", "aac", "-b:a", "128k"];
  const faststart = t.container === "mp4" || t.container === "mov" ? ["-movflags", "+faststart"] : [];

  return [...pre, ...progress, ...vf, ...video, ...audio, ...faststart, output];
}
