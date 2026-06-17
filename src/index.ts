import { loadConfig } from "./config.js";
import { buildServer } from "./server.js";
import { clearWorkDir, startJanitor } from "./janitor.js";

const cfg = loadConfig();

async function main() {
  await clearWorkDir(cfg); // enforce ephemerality on boot
  const { app, deps } = await buildServer(cfg);
  const stopJanitor = startJanitor(deps.jobs);
  // also sweep uploads on the same cadence
  setInterval(() => { void deps.uploads.sweep(Date.now()); }, 60_000).unref?.();

  await app.listen({ port: cfg.port, host: "0.0.0.0" });
  app.log.info(`listening on ${cfg.port} (access ${cfg.accessPassword ? "password-gated" : "open"})`);

  const shutdown = async () => {
    stopJanitor();
    await app.close();
    await deps.jobs.shutdown().catch(() => {}); // cancel running ffmpeg before wiping WORK_DIR
    await clearWorkDir(cfg).catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((e) => { console.error(e); process.exit(1); });
