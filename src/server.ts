import Fastify, { type FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { join } from "node:path";
import type { Config } from "./config.js";
import { UploadStore } from "./uploads.js";
import { JobManager } from "./queue.js";
import { checkPassword, safeEqual } from "./auth.js";
import { uploadRoute } from "./routes/upload.js";
import { convertRoute } from "./routes/convert.js";
import { eventsRoute } from "./routes/events.js";
import { downloadRoute } from "./routes/download.js";

export interface Deps { uploads: UploadStore; jobs: JobManager; }

export async function buildServer(cfg: Config, deps?: Partial<Deps>): Promise<{ app: FastifyInstance; deps: Deps }> {
  const uploads = deps?.uploads ?? new UploadStore(cfg);
  const jobs = deps?.jobs ?? new JobManager(cfg);
  // trustProxy: the app always runs behind Caddy, so derive the real client IP from
  // X-Forwarded-For. Without this, rate-limiting / per-IP guards see only Caddy's IP.
  const app = Fastify({ bodyLimit: cfg.maxFileSize + 1_048_576, trustProxy: true });

  await app.register(multipart, { limits: { fileSize: cfg.maxFileSize, files: 1 } });
  // global:false → only the expensive routes (upload/convert) opt into the limit, so
  // SSE reconnects and re-downloads don't consume the budget and trip 429 on normal use.
  await app.register(rateLimit, { global: false, max: cfg.rateLimitMax, timeWindow: cfg.rateLimitWindowMs });

  // Optional shared-password gate over /api/* (login endpoint is exempt).
  app.addHook("onRequest", async (req, reply) => {
    if (!cfg.accessPassword) return;
    if (req.url === "/api/login" || !req.url.startsWith("/api/")) return;
    if (!checkPassword(cfg.accessPassword, req.headers.cookie)) {
      return reply.code(401).send({ code: "AUTH", message: "Password required." });
    }
  });
  app.post<{ Body: { password?: string } }>("/api/login", async (req, reply) => {
    const pw = req.body?.password;
    if (cfg.accessPassword && typeof pw === "string" && safeEqual(pw, cfg.accessPassword)) {
      reply.header("Set-Cookie", `vc_auth=${cfg.accessPassword}; Path=/; HttpOnly; SameSite=Strict; Secure`);
      return reply.send({ ok: true });
    }
    return reply.code(401).send({ ok: false });
  });

  uploadRoute(app, cfg, uploads);
  convertRoute(app, cfg, uploads, jobs);
  eventsRoute(app, jobs);
  downloadRoute(app, jobs);

  // Vite builds the frontend into ./public. The container WORKDIR is /app and the
  // Dockerfile copies public/ to /app/public, so anchor to cwd (not the compiled
  // dist/src/ location of this module).
  await app.register(fastifyStatic, { root: join(process.cwd(), "public") });

  return { app, deps: { uploads, jobs } };
}
