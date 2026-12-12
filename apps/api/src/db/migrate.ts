import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { env } from "../config/env.js";

const migration = await readFile(
  fileURLToPath(new URL("./schema.sql", import.meta.url)),
  "utf8",
);
const admin = new pg.Pool({ connectionString: env.DATABASE_ADMIN_URL, max: 1 });
try {
  await admin.query(migration);
  console.info("Database schema is up to date.");
} finally {
  await admin.end();
}
