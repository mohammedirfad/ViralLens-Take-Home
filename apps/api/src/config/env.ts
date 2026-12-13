import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

if (!process.env.VERCEL) {
  dotenv.config({
    path: fileURLToPath(new URL("../../../../.env", import.meta.url)),
  });
}

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DATABASE_URL: z.string().min(1),
  DATABASE_ADMIN_URL: z.string().optional(),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z.url().default("http://localhost:3000"),
  SESSION_SECRET: z.string().min(32),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  CLOUDINARY_CLOUD_NAME: z
    .string()
    .optional()
    .transform((v) => v?.trim() || undefined),
  CLOUDINARY_API_KEY: z
    .string()
    .optional()
    .transform((v) => v?.trim() || undefined),
  CLOUDINARY_API_SECRET: z
    .string()
    .optional()
    .transform((v) => v?.trim() || undefined),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(104857600),
  MAX_PDF_PAGES: z.coerce.number().int().positive().default(500),
  AI_BASE_URL: z.url().default("http://localhost:11434/v1"),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default("qwen3:1.7b"),
  AI_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(120_000).default(45_000),
  INNGEST_DEV: z
    .string()
    .default(process.env.VERCEL ? "" : "1"),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("\n");
  throw new Error(`Invalid environment configuration:\n${details}`);
}

export const env = parsed.data;
