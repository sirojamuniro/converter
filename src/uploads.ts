import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import type { Config } from "./config.js";
import type { VideoMetadata } from "./types.js";

export interface Upload { id: string; path: string; meta: VideoMetadata; expiresAt: number; }

export class UploadStore {
  private map = new Map<string, Upload>();
  constructor(private readonly cfg: Config) {}
  add(path: string, meta: VideoMetadata): Upload {
    const id = randomUUID();
    const up: Upload = { id, path, meta, expiresAt: Date.now() + this.cfg.jobTtlMs };
    this.map.set(id, up);
    return up;
  }
  get(id: string): Upload | undefined { return this.map.get(id); }
  async sweep(now: number): Promise<void> {
    for (const [id, up] of this.map) {
      if (up.expiresAt <= now) { this.map.delete(id); await unlink(up.path).catch(() => {}); }
    }
  }
  tempPath(): string { return join(this.cfg.workDir, `up-${randomUUID()}`); }
}
