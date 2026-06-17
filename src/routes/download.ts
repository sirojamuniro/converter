import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { JobManager } from "../queue.js";
import { errUnknownJob } from "../errors.js";

export function downloadRoute(app: FastifyInstance, jobs: JobManager) {
  app.get<{ Params: { id: string } }>("/api/jobs/:id/download", async (req, reply) => {
    const job = jobs.get(req.params.id);
    if (!job || job.state !== "done" || !job.outputPath) {
      const e = errUnknownJob(); return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
    }
    let size: number;
    try {
      ({ size } = await stat(job.outputPath)); // file kept until TTL → re-downloadable
    } catch {
      // Output vanished (TTL race, manual delete, disk error) → consistent 410, not a bare 500.
      const e = errUnknownJob(); return reply.code(e.httpStatus).send({ code: e.code, message: e.userMessage });
    }
    reply.header("Content-Disposition", `attachment; filename="${job.outputName}"`);
    reply.header("Content-Length", String(size));
    reply.type("application/octet-stream");
    return reply.send(createReadStream(job.outputPath));
  });
}
