import app from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { pool } from "./db/pool.js";

const server = app.listen(env.API_PORT, () =>
  logger.info({ port: env.API_PORT }, "ViralLens API listening"),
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
process.on("unhandledRejection", (error) => void shutdown("unhandledRejection", error));
process.on("uncaughtException", (error) => void shutdown("uncaughtException", error));
