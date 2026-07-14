/**
 * PR Review Agent — Backend API
 *
 * Express server that:
 * - Receives GitHub webhooks on PR events
 * - Triggers the review engine
 * - Stores results in Postgres via Prisma
 * - Serves a REST API for the frontend dashboard
 */

import cors from "cors";
import express from "express";
import { env } from "./env.js";
import { log } from "./logger.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { findingsRouter } from "./routes/findings.js";
import { reposRouter } from "./routes/repos.js";
import { reviewsRouter } from "./routes/reviews.js";
import { settingsRouter } from "./routes/settings.js";
import { webhookRouter } from "./routes/webhook.js";

export function buildApp(): express.Express {
  const app = express();

  app.use(cors());

  // Webhook needs raw body for HMAC verification, so mount it BEFORE express.json.
  app.use("/api/webhook", webhookRouter);

  app.use(express.json({ limit: "10mb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  app.use("/api/repos", reposRouter);
  app.use("/api/reviews", reviewsRouter);
  app.use("/api/findings", findingsRouter);
  app.use("/api/settings", settingsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

// Only start the server when invoked as a script, not when imported by tests.
const isEntry = import.meta.url === `file://${process.argv[1]}`;
if (isEntry) {
  const app = buildApp();
  app.listen(env.PORT, () => {
    log.info("backend listening", { port: env.PORT, url: `http://localhost:${env.PORT}` });
  });
}

export default buildApp;
