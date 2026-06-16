import { describe, it, expect } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("parses numeric env and defaults ACCESS_PASSWORD to null when empty", () => {
    const cfg = loadConfig({
      PORT: "4000", WORK_DIR: "/tmp/w", MAX_FILE_SIZE: "100", MAX_DURATION: "60",
      MAX_PIXELS: "1000", CONCURRENCY: "1", JOB_TIMEOUT_MS: "1000", JOB_TTL_MS: "2000",
      DISK_HEADROOM_FACTOR: "4", GIF_MAX_DURATION: "12", GIF_MAX_HEIGHT: "480",
      GIF_FPS: "12", RATE_LIMIT_MAX: "30", RATE_LIMIT_WINDOW_MS: "60000",
      QUEUE_MAX: "10", ACCESS_PASSWORD: "",
    });
    expect(cfg.port).toBe(4000);
    expect(cfg.maxFileSize).toBe(100);
    expect(cfg.accessPassword).toBeNull();
    expect(cfg.concurrency).toBe(1);
  });

  it("keeps a non-empty ACCESS_PASSWORD", () => {
    const cfg = loadConfig({ ACCESS_PASSWORD: "secret" });
    expect(cfg.accessPassword).toBe("secret");
    expect(cfg.port).toBe(3000);
    expect(cfg.concurrency).toBe(1);
  });
});
