export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly httpStatus: number,
    public readonly userMessage: string,
  ) {
    super(userMessage);
    this.name = "AppError";
  }
}

export const errTooLarge = (limitBytes: number) =>
  new AppError("FILE_TOO_LARGE", 413, `File is too large. Maximum is ${Math.round(limitBytes / 1_048_576)} MB.`);
export const errNotVideo = () =>
  new AppError("NOT_VIDEO", 422, "This file has no playable video stream, or the format is not supported.");
export const errTooLong = (limitSec: number, actualSec: number) =>
  new AppError("TOO_LONG", 422, `Video is ${Math.round(actualSec)}s; maximum is ${limitSec}s. Trim it and try again.`);
export const errTooManyPixels = (w: number, h: number, maxPixels: number) =>
  new AppError("RESOLUTION_TOO_HIGH", 422, `Source resolution ${w}x${h} exceeds the allowed maximum of ${maxPixels} pixels.`);
export const errBadOption = (msg: string) =>
  new AppError("BAD_OPTION", 400, msg);
export const errBusy = () =>
  new AppError("BUSY", 503, "The server is busy right now. Please try again in a minute.");
export const errLowDisk = () =>
  new AppError("LOW_DISK", 503, "The server is low on temporary space. Please try again shortly.");
export const errUnknownJob = () =>
  new AppError("UNKNOWN_JOB", 410, "This job has expired or does not exist. Please convert again.");
