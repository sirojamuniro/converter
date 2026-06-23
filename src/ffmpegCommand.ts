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

// Determine the effective sharpen mode.  When the user hasn't selected any
// sharpening but the conversion is an upscale, we automatically apply "light"
// sharpening as a quality safety-net.
function effectiveSharpen(
  requested: ResolvedTarget["sharpen"],
  targetHeight: number | "keep",
  sourceHeight: number,
): ResolvedTarget["sharpen"] {
  if (requested !== "none") return requested;
  if (typeof targetHeight === "number" && targetHeight > sourceHeight) return "light";
  return "none";
}

// Build the sharpening filter fragment for a given sharpen level.
function sharpenFilter(level: "none" | "light" | "strong"): string {
  switch (level) {
    case "light":  return "cas=0.35";
    case "strong": return "cas=0.7";
    default:       return "";
  }
}

// Build the denoising filter fragment.  Applied before scaling when we are
// upscaling so that compression artifacts from the source don't get amplified.
function denoiseFilter(isUpscaling: boolean): string {
  if (!isUpscaling) return "";
  return "hqdn3d=4:3:6:4.5";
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

  const isSocial = t.preset === "shopee" || t.preset === "tiktok" || t.preset === "instagram" || t.preset === "social_all";
  const isUpscaling = typeof t.height === "number" && t.height > _meta.height;
  const sharpen = effectiveSharpen(t.sharpen, t.height, _meta.height);

  if (t.codec === "gif") {
    const fps = cfg.gifFps;
    const sc = scale ? `,${scale}` : "";
    // single-graph palette: split -> palettegen -> paletteuse
    const vf = `fps=${fps}${sc},split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`;
    // GIF gets its own hard duration cap (its size/CPU cost scales badly with length).
    return [...pre, ...progress, "-an", "-t", String(cfg.gifMaxDurationSec), "-vf", vf, output];
  }

  let filterArgs: string[] = [];
  if (t.aspectRatio !== "keep") {
    let W: number;
    let H: number;
    if (t.height === "keep") {
      if (_meta.height >= _meta.width) {
        W = _meta.width;
        H = _meta.height;
      } else {
        W = _meta.height;
        H = Math.round(W * 16 / 9);
      }
    } else {
      W = t.height;
      H = Math.round(W * 16 / 9);
    }
    if (W % 2 !== 0) W = Math.round(W / 2) * 2;
    if (H % 2 !== 0) H = Math.round(H / 2) * 2;

    // Build the denoise prefix for the filter_complex input when upscaling.
    // When upscaling we first pipe through hqdn3d to clean compression artifacts
    // BEFORE the split/scale so both the blurred-background copy and the
    // foreground copy benefit from a cleaner source.
    const dnFilter = denoiseFilter(isUpscaling);
    const inputRef = dnFilter ? `[0:v]${dnFilter}[clean];[clean]` : "[0:v]";

    let filterComplex = "";
    if (t.aspectRatio === "916_blur") {
      filterComplex = `${inputRef}split[original][copy];[copy]scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},boxblur=20:5[blurred];[original]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos[scaled];[blurred][scaled]overlay=(main_w-overlay_w)/2:(main_h-overlay_h)/2`;
    } else if (t.aspectRatio === "916_pad") {
      filterComplex = `${inputRef}scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`;
    } else if (t.aspectRatio === "916_crop") {
      filterComplex = `${inputRef}scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H}`;
    }

    const sf = sharpenFilter(sharpen);
    if (sf) {
      filterComplex += `,${sf}`;
    }

    if (t.fps !== "keep") {
      filterComplex += `,framerate=fps=${t.fps}`;
    }

    filterArgs = ["-filter_complex", `${filterComplex}[v]`, "-map", "[v]", "-map", "0:a?"];
  } else {
    // Keep aspect ratio
    const vfParts: string[] = [];

    // Denoise before scale when upscaling
    const dn = denoiseFilter(isUpscaling);
    if (dn) vfParts.push(dn);

    if (scale) {
      vfParts.push(scale);
    }

    const sf = sharpenFilter(sharpen);
    if (sf) vfParts.push(sf);

    if (t.fps !== "keep") {
      vfParts.push(`framerate=fps=${t.fps}`);
    }

    if (vfParts.length > 0) {
      filterArgs = ["-vf", vfParts.join(",")];
    }
  }

  let video: string[];
  if (isSocial) {
    // Social media presets: optimized for maximum quality on platforms that
    // re-compress uploads.  Use -preset slow for better quality-per-bit,
    // -tune film for detail preservation, and adaptive quantization.
    const crf = isUpscaling ? "15" : "18";
    video = [
      "-c:v", "libx264",
      "-preset", "slow",
      "-tune", "film",
      ...(t.bitrateMbps === "auto"
        ? ["-crf", crf]
        : ["-b:v", `${t.bitrateMbps}M`, "-maxrate", `${t.bitrateMbps * 1.5}M`, "-bufsize", `${t.bitrateMbps * 2}M`]),
      "-pix_fmt", "yuv420p",
      "-profile:v", "high",
      "-level:v", "4.1",
      "-g", "60",
      "-keyint_min", "60",
      "-sc_threshold", "0",
      "-bf", "2",
      "-x264-params", "aq-mode=3:deblock=-1,-1",
    ];
  } else {
    switch (t.codec) {
      case "h264":
        video = [
          "-c:v", "libx264",
          "-preset", "medium",
          ...(t.bitrateMbps === "auto" ? ["-crf", "23"] : ["-b:v", `${t.bitrateMbps}M`, "-maxrate", `${t.bitrateMbps * 1.5}M`, "-bufsize", `${t.bitrateMbps * 2}M`]),
          "-pix_fmt", "yuv420p"
        ];
        break;
      case "h265":
        video = [
          "-c:v", "libx265",
          "-preset", "fast",
          ...(t.bitrateMbps === "auto" ? ["-crf", "28"] : ["-b:v", `${t.bitrateMbps}M`, "-maxrate", `${t.bitrateMbps * 1.5}M`, "-bufsize", `${t.bitrateMbps * 2}M`]),
          "-pix_fmt", "yuv420p",
          "-tag:v", "hvc1"
        ];
        break;
      case "vp9":
        video = [
          "-c:v", "libvpx-vp9",
          ...(t.bitrateMbps === "auto" ? ["-crf", "31", "-b:v", "0"] : ["-b:v", `${t.bitrateMbps}M`, "-maxrate", `${t.bitrateMbps * 1.5}M`, "-bufsize", `${t.bitrateMbps * 2}M`]),
          "-row-mt", "1",
          "-cpu-used", "4"
        ];
        break;
      default:
        throw new Error(`unhandled codec ${t.codec}`);
    }
  }

  const audio = isSocial
    ? ["-c:a", "aac", "-b:a", "192k", "-ar", "44100"]
    : (t.container === "webm" ? ["-c:a", "libopus", "-b:a", "128k"] : ["-c:a", "aac", "-b:a", "128k"]);

  const faststart = t.container === "mp4" || t.container === "mov" ? ["-movflags", "+faststart"] : [];

  return [...pre, ...progress, ...filterArgs, ...video, ...audio, ...faststart, output];
}
