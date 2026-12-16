import "dotenv/config";
import { loadConfig } from "./config/env.js";
import { createRuntimeDependencies } from "./config/runtimeDeps.js";
import { createApp } from "./server/app.js";

const config = loadConfig();
const { deps, gowa, dispose } = createRuntimeDependencies(config);
const app = createApp(deps, gowa);

const server = app.listen(config.port, () => {
  deps.logger.info("server_started", {
    port: config.port,
    nodeEnv: config.nodeEnv,
    appMode: config.appMode,
    geminiMockMode: deps.gemini.isMockMode
  });
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  deps.logger.info("server_shutting_down", { signal });

  const forceTimer = setTimeout(() => {
    deps.logger.warn("server_forced_exit", { signal });
    dispose();
    process.exit(0);
  }, 10_000);
  forceTimer.unref();

  server.close(() => {
    clearTimeout(forceTimer);
    dispose();
    deps.logger.info("server_stopped", { signal });
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
