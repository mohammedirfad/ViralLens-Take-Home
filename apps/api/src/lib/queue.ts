import { PgBoss } from "pg-boss";
import { env } from "../config/env.js";
import { logger } from "./logger.js";

export const boss = new PgBoss(env.DATABASE_URL);
boss.on("error", (error: Error) =>
  logger.error({ err: error }, "Background job queue error"),
);
