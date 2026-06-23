import type { Config } from "./config.js";
import type { PresetId, PresetSpec, ResolvedTarget, VideoMetadata } from "./types.js";
import { RESOLUTIONS } from "./types.js";
import { errBadOption } from "./errors.js";

export const PRESETS: Record<PresetId, PresetSpec> = {
  mp4_h264: { id: "mp4_h264", label: "MP4 — most compatible (H.264)", container: "mp4", codec: "h264" },
  mp4_h265: { id: "mp4_h265", label: "MP4 — smaller file (H.265)", container: "mp4", codec: "h265" },
  mkv_h265: { id: "mkv_h265", label: "MKV (H.265)", container: "mkv", codec: "h265" },
  webm_vp9: { id: "webm_vp9", label: "WebM (VP9)", container: "webm", codec: "vp9" },
  mov_h264: { id: "mov_h264", label: "MOV — Apple/editing (H.264)", container: "mov", codec: "h264" },
  gif: { id: "gif", label: "GIF — short clip", container: "gif", codec: "gif" },
  shopee: { id: "shopee", label: "Shopee Video (MP4 — H.264 Optimized)", container: "mp4", codec: "h264" },
  tiktok: { id: "tiktok", label: "TikTok (MP4 — H.264 Optimized)", container: "mp4", codec: "h264" },
  instagram: { id: "instagram", label: "Instagram Reels (MP4 — H.264 Optimized)", container: "mp4", codec: "h264" },
  social_all: { id: "social_all", label: "Auto All Platforms (Shopee, TikTok, IG, FB, YT, WA)", container: "mp4", codec: "h264" },
};

export function allowedOptions(_meta: VideoMetadata) {
  return { presets: Object.values(PRESETS), resolutions: [...RESOLUTIONS] as number[] };
}

export function resolveTarget(
  input: { preset: string; resolution: string; aspectRatio?: string; sharpen?: string; fps?: string | number; bitrateMbps?: string | number },
  _meta: VideoMetadata,
  cfg: Config,
): ResolvedTarget {
  const preset = PRESETS[input.preset as PresetId];
  if (!preset) throw errBadOption("Unknown format choice.");

  let height: number | "keep";
  if (input.resolution === "keep") {
    height = "keep";
  } else {
    const r = Number(input.resolution);
    if (!RESOLUTIONS.includes(r as (typeof RESOLUTIONS)[number])) {
      throw errBadOption(`Unsupported target resolution: ${input.resolution}.`);
    }
    height = r;
  }

  // GIF gets its own strict height cap.
  if (preset.codec === "gif") {
    const cap = cfg.gifMaxHeight;
    height = height === "keep" ? cap : Math.min(height, cap);
  }
  // Ensure even height for codecs that require it.
  if (typeof height === "number" && height % 2 !== 0) height -= 1;

  // Validate aspectRatio
  const aspectChoices = ["keep", "916_blur", "916_pad", "916_crop"];
  const aspectRatio = input.aspectRatio && aspectChoices.includes(input.aspectRatio)
    ? (input.aspectRatio as ResolvedTarget["aspectRatio"])
    : "keep";

  // Validate sharpen
  const sharpenChoices = ["none", "light", "strong"];
  const sharpen = input.sharpen && sharpenChoices.includes(input.sharpen)
    ? (input.sharpen as ResolvedTarget["sharpen"])
    : "none";

  // Validate fps
  const fpsChoices = [24, 25, 30, 50, 60];
  let fps: ResolvedTarget["fps"] = "keep";
  if (input.fps !== undefined && input.fps !== "keep") {
    const f = Number(input.fps);
    if (fpsChoices.includes(f)) {
      fps = f;
    }
  }

  // Validate bitrateMbps
  const bitrateChoices = [5, 10, 20, 50, 100];
  let bitrateMbps: ResolvedTarget["bitrateMbps"] = "auto";
  if (input.bitrateMbps !== undefined && input.bitrateMbps !== "auto") {
    const b = Number(input.bitrateMbps);
    if (bitrateChoices.includes(b)) {
      bitrateMbps = b;
    }
  }

  return {
    preset: preset.id,
    container: preset.container,
    codec: preset.codec,
    height,
    aspectRatio,
    sharpen,
    fps,
    bitrateMbps,
  };
}
