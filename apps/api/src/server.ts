import "./lib/request.js";
import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { env } from "./config/env.js";
import { pool } from "./db/pool.js";
import { errorHandler } from "./lib/error-handler.js";
import { logger } from "./lib/logger.js";
import { boss } from "./lib/queue.js";
import { csrfProtection } from "./middleware/csrf.js";
import { addRequestId } from "./middleware/request-id.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { chatRouter } from "./modules/chat/chat.routes.js";
import { documentsRouter } from "./modules/documents/documents.routes.js";
import { startWorkers } from "./modules/ingestion/worker.js";
import { ensureStorageBucket } from "./lib/storage.js";

const app = express();
await ensureStorageBucket();
app.disable("x-powered-by");
app.use(addRequestId);
app.use(
  pinoHttp({
    logger,
    genReqId: (req) => (req as typeof req & { id?: string }).id ?? randomUUID(),
    redact: ["req.headers.cookie", "req.headers.authorization"],
  }),
);
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "same-site" },
    contentSecurityPolicy: false,
  }),
);
app.use(
  cors({
    origin: env.WEB_ORIGIN,
    credentials: true,
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Protection"],
  }),
);
app.use(express.json({ limit: "32kb", type: "application/json" }));
app.use(cookieParser());
app.use(csrfProtection);
const tooManyRequests = (_req: express.Request, res: express.Response) =>
  res
    .status(429)
    .type("application/problem+json")
    .json({
      type: "https://virallens.app/problems/rate-limit",
      title: "Slow down",
      status: 429,
      detail: "Too many requests. Please wait a moment and try again.",
      requestId: res.getHeader("X-Request-Id"),
    });
app.use(
  "/api",
  rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: tooManyRequests,
  }),
);
app.use(
  "/api/auth",
  rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: tooManyRequests,
  }),
);

app.get("/healthz", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});
app.use("/api/auth", authRouter);
app.use("/api/documents", documentsRouter);
app.use("/api/chat", chatRouter);
app.use((_req, res) =>
  res
    .status(404)
    .type("application/problem+json")
    .json({
      type: "https://virallens.app/problems/not-found",
      title: "Not found",
      status: 404,
      detail: "That page or action isn't available.",
      requestId: res.getHeader("X-Request-Id"),
    }),
);
app.use(errorHandler);

const server = app.listen(env.API_PORT, () =>
  logger.info({ port: env.API_PORT }, "ViralLens API listening"),
);
void startWorkers().catch((error) =>
  logger.fatal({ err: error }, "Background workers failed to start"),
);
let closing = false;
async function shutdown(signal: string, error?: unknown) {
  if (closing) return;
  closing = true;
  if (error)
    logger.fatal({ err: error, signal }, "Fatal process error; shutting down");
  else logger.info({ signal }, "Graceful shutdown started");
  const forceTimer = setTimeout(() => process.exit(1), 10_000).unref();
  server.close(async () => {
    try {
      await boss.stop({ graceful: true, timeout: 5_000 });
      await pool.end();
      clearTimeout(forceTimer);
      process.exit(error ? 1 : 0);
    } catch (shutdownError) {
      logger.error({ err: shutdownError }, "Shutdown failed");
      process.exit(1);
    }
  });
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on(
  "unhandledRejection",
  (error) => void shutdown("unhandledRejection", error),
);
process.on(
  "uncaughtException",
  (error) => void shutdown("uncaughtException", error),
);
