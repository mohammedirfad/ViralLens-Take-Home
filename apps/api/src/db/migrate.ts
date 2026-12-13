import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { env } from "../config/env.js";

const migration = await readFile(
  fileURLToPath(new URL("./schema.sql", import.meta.url)),
  "utf8",
);
const adminUrl = env.DATABASE_ADMIN_URL;
if (!adminUrl)
  throw new Error("DATABASE_ADMIN_URL is required to run database migrations.");
const admin = new pg.Pool({ connectionString: adminUrl, max: 1 });
try {
  await admin.query(migration);
  console.info("Database schema is up to date.");
} finally {
  await admin.end();
}
