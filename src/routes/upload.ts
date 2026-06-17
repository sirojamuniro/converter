import type { FastifyInstance } from "fastify";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { Config } from "../config.js";
import type { UploadStore } from "../uploads.js";
import { probeFile } from "../probe.js";
import { allowedOptions } from "../options.js";
import { AppError, errTooLarge } from "../errors.js";

export function uploadRoute(app: FastifyInstance, cfg: Config, uploads: UploadStore) {
  app.post("/api/upload", { config: { rateLimit: { max: cfg.rateLimitMax, timeWindow: cfg.rateLimitWindowMs } } }, async (req, reply) => {
    const data = await req.file({ limits: { fileSize: cfg.maxFileSize } });
    if (!data) return reply.code(400).send({ code: "NO_FILE", message: "No file uploaded." });
    const tmp = uploads.tempPath();
    try {
      await pipeline(data.file, createWriteStream(tmp));
      if (data.file.truncated) {
        const e = errTooLarge(cfg.maxFileSize);
        return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
      }
      const meta = await probeFile(tmp, cfg);
      const up = uploads.add(tmp, meta);
      return reply.send({ uploadId: up.id, metadata: meta, allowedOptions: allowedOptions(meta) });
    } catch (e) {
      const { unlink } = await import("node:fs/promises");
      await unlink(tmp).catch(() => {});
      if (e instanceof AppError) return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
      throw e;
    }
  });
}
