import type { FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import type { UploadStore } from "../uploads.js";
import type { JobManager } from "../queue.js";
import { resolveTarget } from "../options.js";
import { freeBytes } from "../disk.js";
import { AppError, errUnknownJob, errLowDisk } from "../errors.js";

export function convertRoute(app: FastifyInstance, cfg: Config, uploads: UploadStore, jobs: JobManager) {
  app.post<{ Body: { uploadId: string; preset: string; resolution: string; aspectRatio?: string; sharpen?: string; fps?: string | number; bitrateMbps?: string | number } }>(
    "/api/convert",
    { config: { rateLimit: { max: cfg.rateLimitMax, timeWindow: cfg.rateLimitWindowMs } } },
    async (req, reply) => {
      const { uploadId, preset, resolution, aspectRatio, sharpen, fps, bitrateMbps } = req.body ?? ({} as never);
      const up = uploads.get(uploadId);
      if (!up) { const e = errUnknownJob(); return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage }); }
      try {
        const target = resolveTarget({ preset, resolution, aspectRatio, sharpen, fps, bitrateMbps }, up.meta, cfg);
        const free = await freeBytes(cfg.workDir);
        if (free < cfg.maxFileSize * cfg.diskHeadroomFactor) {
          const e = errLowDisk(); return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
        }
        const job = jobs.enqueue(req.ip, uploadId, up.path, target, up.meta);
        return reply.send({ jobId: job.id });
      } catch (e) {
        if (e instanceof AppError) return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
        throw e;
      }
    },
  );
}
