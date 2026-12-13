import { randomUUID } from "node:crypto";
import { beginUploadSchema, completeUploadSchema } from "@virallens/shared";
import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { withUser } from "../../db/pool.js";
import {
  NotFoundError,
  ProviderError,
  TooLargeError,
  ValidationError,
} from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import {
  createPrivateDownloadUrl,
  deleteCloudinaryAsset,
  requireCloudinary,
  signCloudinaryUpload,
  verifyCloudinaryUpload,
} from "../../lib/storage.js";
import { validateBody } from "../../lib/validate.js";
import { authenticatedUserId, requireAuth } from "../auth/auth.middleware.js";
import { inngest } from "../ingestion/worker.js";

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
    requireCloudinary();
    if (input.size > env.MAX_UPLOAD_BYTES)
      throw new TooLargeError(env.MAX_UPLOAD_BYTES);
    if (!input.name.toLowerCase().endsWith(".pdf"))
      throw new ValidationError({ name: ["Choose a PDF file."] });
    const fileName = cleanName(input.name);
    const id = randomUUID();
    const publicId = `virallens/users/${userId}/${id}.pdf`;
    const multipartUploadId = randomUUID();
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
          publicId,
          multipartUploadId,
          version,
          prev.rows[0]?.id ?? null,
        ],
      );
      return result.rows[0];
    });
    res.status(201).json({
      ...rows,
      uploadId: id,
      uniqueUploadId: multipartUploadId,
      partSize: PART_BYTES,
    });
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
  res.json({
    ...signCloudinaryUpload(doc.object_key),
    uniqueUploadId: doc.multipart_upload_id,
  });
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
    if (!doc)
      throw new NotFoundError(
        "This upload has expired or is no longer available.",
      );
    await verifyCloudinaryUpload(doc.object_key, doc.byte_size);
    await withUser(userId, (db) =>
      db
        .query(
          "UPDATE documents SET status='queued',processing_stage='queued',updated_at=now() WHERE id=$1 AND owner_id=$2",
          [uploadId, userId],
        )
        .then(() => undefined),
    );
    try {
      await inngest.send({
        id: `document-ingest-${uploadId}`,
        name: "virallens/document.ingest.requested",
        data: { documentId: uploadId, ownerId: userId },
      });
    } catch (error) {
      logger.error(
        { err: error, requestId: req.id, documentId: uploadId },
        "Could not enqueue document indexing",
      );
      await withUser(userId, (db) =>
        db
          .query(
            "UPDATE documents SET status='failed',processing_stage='failed',failure_message=$3,updated_at=now() WHERE id=$1 AND owner_id=$2",
            [
              uploadId,
              userId,
              "We couldn't start document processing. Please remove this file and upload it again.",
            ],
          )
          .then(() => undefined),
      );
      throw new ProviderError(
        "We couldn't start document processing. Please try the upload again shortly.",
      );
    }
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
  const url = createPrivateDownloadUrl(doc.object_key);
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
    await deleteCloudinaryAsset(doc.object_key);
  } catch {
    complete = false;
    try {
      await inngest.send({
        name: "virallens/document.delete.requested",
        data: {
          documentId: String(req.params.id),
          ownerId: userId,
          objectKey: doc.object_key,
        },
      });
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
