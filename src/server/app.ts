import path from "node:path";
import express, { type Express } from "express";
import { REPO_ROOT } from "../data/catalogs.js";
import { createErrorHandler, securityHeadersMiddleware } from "./middleware/errorHandler.js";
import { createDemoRouter } from "./routes/demo.js";
import { createHealthRouter } from "./routes/health.js";
import { createWebhookRouter } from "./routes/webhook.js";
import type { GowaAdapter, PipelineDependencies } from "../types/contracts.js";

export function createApp(deps: PipelineDependencies, gowa: GowaAdapter): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeadersMiddleware);

  app.use(createHealthRouter(deps));
  app.use(createWebhookRouter(deps, gowa));
  app.use(createDemoRouter(deps));

  const webDir = path.join(REPO_ROOT, "web");
  app.use(express.static(webDir, { index: "index.html", maxAge: 0 }));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  app.use(createErrorHandler(deps.logger));
  return app;
}
