export interface VideoMetadata {
  container: string;          // ffprobe format_name
  videoCodec: string;         // e.g. "h264"
  audioCodec: string | null;  // e.g. "aac" or null
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  bitrate: number | null;     // bits/sec
  sizeBytes: number;
}

export type Container = "mp4" | "mkv" | "webm" | "mov" | "gif";
export type Codec = "h264" | "h265" | "vp9" | "gif";
export type PresetId =
  | "mp4_h264" | "mp4_h265" | "mkv_h265" | "webm_vp9" | "mov_h264" | "gif"
  | "shopee" | "tiktok" | "instagram" | "social_all";

export interface PresetSpec {
  id: PresetId;
  label: string;
  container: Container;
  codec: Codec;
}

export const RESOLUTIONS = [360, 480, 720, 1080, 1440, 2160] as const;
export type ResolutionHeight = (typeof RESOLUTIONS)[number];

export interface ResolvedTarget {
  preset: PresetId;
  container: Container;
  codec: Codec;
  height: number | "keep"; // even target height, or keep source
  aspectRatio: "keep" | "916_blur" | "916_pad" | "916_crop";
  sharpen: "none" | "light" | "strong";
  fps: number | "keep";
  bitrateMbps: number | "auto";
}

export type JobState = "queued" | "processing" | "done" | "error";

export interface Job {
  id: string;
  uploadId: string;
  state: JobState;
  percent: number;            // 0..100
  position: number | null;    // queue position when state === "queued"
  error: string | null;       // user-facing message when state === "error"
  inputPath: string;
  outputPath: string | null;
  outputName: string | null;  // download filename
  createdAt: number;
  expiresAt: number;
}
