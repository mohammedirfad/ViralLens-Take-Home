import { randomUUID } from "node:crypto";
import {
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { beginUploadSchema, completeUploadSchema } from "@virallens/shared";
import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { withUser } from "../../db/pool.js";
import {
  NotFoundError,
  TooLargeError,
  ValidationError,
} from "../../lib/errors.js";
import { boss } from "../../lib/queue.js";
import { logger } from "../../lib/logger.js";
import { s3 } from "../../lib/storage.js";
import { validateBody } from "../../lib/validate.js";
import { authenticatedUserId, requireAuth } from "../auth/auth.middleware.js";

export const documentsRouter = Router();
const PART_BYTES = 8 * 1024 * 1024;
const cleanName = (name: string) =>
  name
    .replace(/[\\/\p{Cc}]/gu, "_")
    .replace(/\s+/g, " ")
    .slice(0, 255);

documentsRouter.use(requireAuth);

documentsRouter.get("/", async (req, res) => {
  const userId = authenticatedUserId(req);
  const rows = await withUser(
    userId,
    async (db) =>
      (
        await db.query(
          `SELECT id,file_name,byte_size,status,version,is_current,page_count,processing_stage,failure_message,created_at,updated_at
     FROM documents WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 200`,
          [userId],
        )
      ).rows,
  );
  res.json({ documents: rows });
});

documentsRouter.post(
  "/uploads",
  validateBody(beginUploadSchema),
  async (req, res) => {
    const userId = authenticatedUserId(req);
    const input = beginUploadSchema.parse(req.body);
    if (input.size > env.MAX_UPLOAD_BYTES)
      throw new TooLargeError(env.MAX_UPLOAD_BYTES);
    if (!input.name.toLowerCase().endsWith(".pdf"))
      throw new ValidationError({ name: ["Choose a PDF file."] });
    const fileName = cleanName(input.name);
    const id = randomUUID();
    const objectKey = `users/${userId}/${id}.pdf`;
    const multi = await s3.send(
      new CreateMultipartUploadCommand({
        Bucket: env.S3_BUCKET,
        Key: objectKey,
        ContentType: "application/pdf",
        Metadata: { owner: userId, sha256: input.sha256 },
      }),
    );
    if (!multi.UploadId)
      throw new Error("Storage did not return a multipart upload ID");
    try {
      const rows = await withUser(userId, async (db) => {
        await db.query(
          "SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))",
          [userId, fileName],
        );
        const prev = await db.query<{ id: string; version: number }>(
          "SELECT id,version FROM documents WHERE owner_id=$1 AND file_name=$2 ORDER BY version DESC LIMIT 1",
          [userId, fileName],
        );
        const version = (prev.rows[0]?.version ?? 0) + 1;
        const result = await db.query(
          `INSERT INTO documents(id,owner_id,file_name,content_type,byte_size,sha256,object_key,multipart_upload_id,version,replaced_document_id)
         VALUES($1,$2,$3,'application/pdf',$4,$5,$6,$7,$8,$9) RETURNING id,version`,
          [
            id,
            userId,
            fileName,
            input.size,
            input.sha256.toLowerCase(),
            objectKey,
            multi.UploadId,
            version,
            prev.rows[0]?.id ?? null,
          ],
        );
        return result.rows[0];
      });
      res.status(201).json({
        ...rows,
        uploadId: id,
        multipartUploadId: multi.UploadId,
        partSize: PART_BYTES,
        maxParts: 10_000,
      });
    } catch (error) {
      await s3.send(
        new (await import("@aws-sdk/client-s3")).AbortMultipartUploadCommand({
          Bucket: env.S3_BUCKET,
          Key: objectKey,
          UploadId: multi.UploadId,
        }),
      );
      throw error;
    }
  },
);

documentsRouter.post("/uploads/:id/part-url", async (req, res) => {
  const userId = authenticatedUserId(req);
  const uploadId = String(req.params.id);
  const parsedId = z.uuid().safeParse(uploadId).success;
  const partNumber = Number(req.body?.partNumber);
  if (
    !parsedId ||
    !Number.isInteger(partNumber) ||
    partNumber < 1 ||
    partNumber > 10_000
  )
    throw new ValidationError({
      partNumber: ["Upload part is invalid. Refresh and try again."],
    });
  const doc = await withUser(
    userId,
    async (db) =>
      (
        await db.query<{
          object_key: string;
          multipart_upload_id: string;
          byte_size: number;
        }>(
          "SELECT object_key,multipart_upload_id,byte_size FROM documents WHERE id=$1 AND owner_id=$2 AND status='uploading'",
          [uploadId, userId],
        )
      ).rows[0],
  );
  if (!doc)
    throw new NotFoundError(
      "This upload has expired or is no longer available. Start it again.",
    );
  const partCount = Math.ceil(doc.byte_size / PART_BYTES);
  if (partNumber > partCount)
    throw new ValidationError({
      partNumber: ["Upload part is outside the expected file size."],
    });
  const url = await getSignedUrl(
    s3,
    new UploadPartCommand({
      Bucket: env.S3_BUCKET,
      Key: doc.object_key,
      UploadId: doc.multipart_upload_id,
      PartNumber: partNumber,
    }),
    { expiresIn: 900 },
  );
  res.json({ url });
});

documentsRouter.post(
  "/uploads/:id/complete",
  validateBody(completeUploadSchema),
  async (req, res) => {
    const userId = authenticatedUserId(req);
    const body = completeUploadSchema.parse(req.body);
    const uploadId = String(req.params.id);
    if (body.uploadId !== uploadId)
      throw new ValidationError({
        uploadId: ["Upload reference doesn't match. Refresh and retry."],
      });
    const doc = await withUser(
      userId,
      async (db) =>
        (
          await db.query<{
            object_key: string;
            multipart_upload_id: string;
            byte_size: number;
          }>(
            "SELECT object_key,multipart_upload_id,byte_size FROM documents WHERE id=$1 AND owner_id=$2 AND status='uploading'",
            [uploadId, userId],
          )
        ).rows[0],
    );
    if (!doc || doc.multipart_upload_id !== body.multipartUploadId)
      throw new NotFoundError(
        "This upload has expired or is no longer available.",
      );
    const expected = Math.ceil(doc.byte_size / PART_BYTES);
    if (
      body.parts.length !== expected ||
      body.parts.some((part, index) => part.partNumber !== index + 1)
    )
      throw new ValidationError({
        parts: ["Some upload parts are missing. Retry the upload."],
      });
    await s3.send(
      new CompleteMultipartUploadCommand({
        Bucket: env.S3_BUCKET,
        Key: doc.object_key,
        UploadId: doc.multipart_upload_id,
        MultipartUpload: {
          Parts: body.parts.map((part) => ({
            PartNumber: part.partNumber,
            ETag: part.etag,
          })),
        },
      }),
    );
    await withUser(userId, (db) =>
      db
        .query(
          "UPDATE documents SET status='queued',processing_stage='queued',updated_at=now() WHERE id=$1 AND owner_id=$2",
          [uploadId, userId],
        )
        .then(() => undefined),
    );
    await boss.send(
      "ingest-document",
      { documentId: uploadId, ownerId: userId },
      {
        singletonKey: uploadId,
        retryLimit: 5,
        retryDelay: 30,
        retryBackoff: true,
      },
    );
    res.status(202).json({
      id: uploadId,
      status: "queued",
      message: "Upload complete. We’re preparing your document for chat.",
    });
  },
);

documentsRouter.get("/:id/file-url", async (req, res) => {
  const userId = authenticatedUserId(req);
  const doc = await withUser(
    userId,
    async (db) =>
      (
        await db.query<{ object_key: string; file_name: string }>(
          "SELECT object_key,file_name FROM documents WHERE id=$1 AND owner_id=$2 AND status='ready'",
          [req.params.id, userId],
        )
      ).rows[0],
  );
  if (!doc) throw new NotFoundError("This document isn't ready to view yet.");
  const url = await getSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: doc.object_key,
      ResponseContentType: "application/pdf",
      ResponseContentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`,
    }),
    { expiresIn: 300 },
  );
  res.json({ url, expiresIn: 300 });
});

documentsRouter.delete("/:id", async (req, res) => {
  const userId = authenticatedUserId(req);
  const doc = await withUser(userId, async (db) => {
    const changed = await db.query<{
      object_key: string;
      multipart_upload_id: string;
      status: string;
    }>(
      "UPDATE documents SET status='deleting',is_current=false,updated_at=now() WHERE id=$1 AND owner_id=$2 AND status <> 'deleting' RETURNING object_key,multipart_upload_id,status",
      [req.params.id, userId],
    );
    if (changed.rows[0]) return changed.rows[0];
    return (
      await db.query<{
        object_key: string;
        multipart_upload_id: string;
        status: string;
      }>(
        "SELECT object_key,multipart_upload_id,status FROM documents WHERE id=$1 AND owner_id=$2 AND status='deleting'",
        [req.params.id, userId],
      )
    ).rows[0];
  });
  if (!doc)
    throw new NotFoundError(
      "This document was already deleted or doesn't exist.",
    );
  let complete = true;
  let cleanupQueued = false;
  try {
    if (doc.status === "uploading") {
      const { AbortMultipartUploadCommand } = await import(
        "@aws-sdk/client-s3"
      );
      await s3.send(
        new AbortMultipartUploadCommand({
          Bucket: env.S3_BUCKET,
          Key: doc.object_key,
          UploadId: doc.multipart_upload_id,
        }),
      );
    }
    await s3.send(
      new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: doc.object_key }),
    );
  } catch {
    complete = false;
    try {
      await boss.send(
        "delete-document-object",
        {
          documentId: String(req.params.id),
          ownerId: userId,
          objectKey: doc.object_key,
        },
        {
          singletonKey: String(req.params.id),
          retryLimit: 10,
          retryDelay: 60,
          retryBackoff: true,
        },
      );
      cleanupQueued = true;
    } catch (queueError) {
      logger.error(
        { err: queueError, requestId: req.id, documentId: req.params.id },
        "Could not queue document deletion retry",
      );
    }
  }
  if (complete)
    await withUser(userId, (db) =>
      db
        .query("DELETE FROM documents WHERE id=$1 AND owner_id=$2", [
          req.params.id,
          userId,
        ])
        .then(() => undefined),
    );
  res.status(complete ? 200 : 202).json({
    deleted: complete,
    status: complete ? "deleted" : "deleting",
    message: complete
      ? "Document and indexed content deleted."
      : cleanupQueued
        ? "Deletion is in progress. The file is hidden and cleanup will retry automatically."
        : "The file is hidden, but automatic cleanup could not be queued. Retry deletion shortly.",
  });
});
