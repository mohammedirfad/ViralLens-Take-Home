import "./lib/request.js";
import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import helmet, { type HelmetOptions } from "helmet";
import { pinoHttp } from "pino-http";
import { serve } from "inngest/express";
import { env } from "./config/env.js";
import { pool } from "./db/pool.js";
import { errorHandler } from "./lib/error-handler.js";
import { logger } from "./lib/logger.js";
import { csrfProtection } from "./middleware/csrf.js";
import { addRequestId } from "./middleware/request-id.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { chatRouter } from "./modules/chat/chat.routes.js";
import { documentsRouter } from "./modules/documents/documents.routes.js";
import { functions, inngest } from "./modules/ingestion/worker.js";

const app = express();
// Helmet 8's ESM default is callable at runtime. TypeScript in Vercel's
// framework build can resolve its CJS declaration as a module namespace, so
// make that interop boundary explicit while retaining Helmet's option types.
const applyHelmet = helmet as unknown as (
  options: HelmetOptions,
) => RequestHandler;
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(addRequestId);
app.use(
  pinoHttp({
    logger,
    genReqId: (req) => (req as typeof req & { id?: string }).id ?? randomUUID(),
    redact: [
      "req.headers.cookie",
      "req.headers.authorization",
      "req.headers.x-inngest-signature",
      "req.body.password",
      "req.body.token",
    ],
  }),
);
app.use(
  applyHelmet({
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

// Inngest verifies signed webhook requests itself. Mount its route before our
// browser-only CSRF and user API rate-limit middleware.
app.use("/api/inngest", serve({ client: inngest, functions }));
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

export default app;
