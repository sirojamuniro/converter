import Fastify, { type FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { Config } from "./config.js";
import { UploadStore } from "./uploads.js";
import { JobManager } from "./queue.js";
import { checkPassword } from "./auth.js";
import { uploadRoute } from "./routes/upload.js";
import { convertRoute } from "./routes/convert.js";
import { eventsRoute } from "./routes/events.js";
import { downloadRoute } from "./routes/download.js";

export interface Deps { uploads: UploadStore; jobs: JobManager; }

export async function buildServer(cfg: Config, deps?: Partial<Deps>): Promise<{ app: FastifyInstance; deps: Deps }> {
  const uploads = deps?.uploads ?? new UploadStore(cfg);
  const jobs = deps?.jobs ?? new JobManager(cfg);
  const app = Fastify({ bodyLimit: cfg.maxFileSize + 1_048_576 });

  await app.register(multipart, { limits: { fileSize: cfg.maxFileSize, files: 1 } });
  await app.register(rateLimit, { max: cfg.rateLimitMax, timeWindow: cfg.rateLimitWindowMs });

  // Optional shared-password gate over /api/* (login endpoint is exempt).
  app.addHook("onRequest", async (req, reply) => {
    if (!cfg.accessPassword) return;
    if (req.url === "/api/login" || !req.url.startsWith("/api/")) return;
    if (!checkPassword(cfg.accessPassword, req.headers.cookie)) {
      return reply.code(401).send({ code: "AUTH", message: "Password required." });
    }
  });
  app.post<{ Body: { password?: string } }>("/api/login", async (req, reply) => {
    if (cfg.accessPassword && req.body?.password === cfg.accessPassword) {
      reply.header("Set-Cookie", `vc_auth=${cfg.accessPassword}; Path=/; HttpOnly; SameSite=Strict`);
      return reply.send({ ok: true });
    }
    return reply.code(401).send({ ok: false });
  });

  uploadRoute(app, cfg, uploads);
  convertRoute(app, cfg, uploads, jobs);
  eventsRoute(app, jobs);
  downloadRoute(app, jobs);

  const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
  await app.register(fastifyStatic, { root: pub });

  return { app, deps: { uploads, jobs } };
}
