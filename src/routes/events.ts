import type { FastifyInstance } from "fastify";
import type { JobManager } from "../queue.js";

export function eventsRoute(app: FastifyInstance, jobs: JobManager) {
  app.get<{ Params: { id: string } }>("/api/jobs/:id/events", (req, reply) => {
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const id = req.params.id;
    const send = (data: unknown) => reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);

    const existing = jobs.get(id);
    if (!existing) { send({ state: "error", error: "This job has expired or does not exist." }); return reply.raw.end(); }

    const off = jobs.subscribe(id, (job) => {
      send({ state: job.state, percent: job.percent, position: job.position, error: job.error,
        download: job.state === "done" ? `/api/jobs/${job.id}/download` : null });
      if (job.state === "done" || job.state === "error") { off(); clearInterval(hb); reply.raw.end(); }
    });
    const hb = setInterval(() => reply.raw.write(": ping\n\n"), 15_000);
    req.raw.on("close", () => { off(); clearInterval(hb); });
  });
}
