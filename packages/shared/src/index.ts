import { z } from "zod";

export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string().optional(),
  requestId: z.string(),
  errors: z.record(z.string(), z.array(z.string())).optional(),
});

export const signUpSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((value) => value.trim().toLowerCase()),
  password: z.string().min(12).max(128),
});

export const signInSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((value) => value.trim().toLowerCase()),
  password: z.string().min(1).max(128),
});

export const chatSchema = z.object({
  documentId: z.uuid().optional(),
  conversationId: z.uuid().optional(),
  question: z.string().trim().min(1).max(4000),
});

export const beginUploadSchema = z.object({
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
  contentType: z.literal("application/pdf"),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i),
});

export const completeUploadSchema = z.object({
  uploadId: z.uuid(),
  multipartUploadId: z.string().min(1).max(256),
  parts: z
    .array(
      z.object({
        partNumber: z.number().int().min(1).max(10000),
        etag: z.string().min(1).max(256),
      }),
    )
    .min(1)
    .max(10000),
});

export const documentStatusSchema = z.enum([
  "uploading",
  "queued",
  "processing",
  "ready",
  "failed",
  "deleting",
]);
export type DocumentStatus = z.infer<typeof documentStatusSchema>;
export type Problem = z.infer<typeof problemSchema>;
