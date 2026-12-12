import { createHash } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import OpenAI from "openai";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Job } from "pg-boss";
import { env } from "../../config/env.js";
import { withUser } from "../../db/pool.js";
import { logger } from "../../lib/logger.js";
import { boss } from "../../lib/queue.js";
import { s3 } from "../../lib/storage.js";

const ai = () =>
  env.OPENAI_API_KEY
    ? new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 45_000, maxRetries: 2 })
    : null;
type IngestJob = { documentId: string; ownerId: string };
type DeleteJob = { documentId: string; ownerId: string; objectKey: string };

function splitPage(
  text: string,
  pageNumber: number,
): Array<{ pageNumber: number; content: string }> {
  const cleaned = text
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
  if (!cleaned) return [];
  const paragraphs = cleaned
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  for (const paragraph of paragraphs) {
    const pieces =
      paragraph.length > 1600
        ? (paragraph.match(/.{1,1500}(?:\s|$)/g) ?? [paragraph])
        : [paragraph];
    for (const piece of pieces) {
      if (current && current.length + piece.length > 1800) {
        chunks.push(current);
        current = "";
      }
      current = current ? `${current}\n\n${piece.trim()}` : piece.trim();
    }
  }
  if (current) chunks.push(current);
  return chunks.map((content) => ({ pageNumber, content }));
}

async function ingest({ documentId, ownerId }: IngestJob) {
  const doc = await withUser(
    ownerId,
    async (db) =>
      (
        await db.query<{
          object_key: string;
          status: string;
          file_name: string;
          sha256: string;
          byte_size: number;
        }>(
          "SELECT object_key,status,file_name,sha256,byte_size FROM documents WHERE id=$1 AND owner_id=$2",
          [documentId, ownerId],
        )
      ).rows[0],
  );
  if (doc?.status !== "queued") return;
  const openai = ai();
  await withUser(ownerId, (db) =>
    db
      .query(
        "UPDATE documents SET status='processing',processing_stage='downloading',failure_message=NULL,updated_at=now() WHERE id=$1 AND owner_id=$2",
        [documentId, ownerId],
      )
      .then(() => undefined),
  );

  try {
    if (!openai)
      throw new Error(
        "Document indexing is unavailable because OPENAI_API_KEY is not configured.",
      );
    const object = await s3.send(
      new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: doc.object_key }),
    );
    if (!object.Body)
      throw new Error(
        "The uploaded file could not be read from private storage.",
      );
    if (
      !object.ContentLength ||
      object.ContentLength > env.MAX_UPLOAD_BYTES ||
      object.ContentLength !== doc.byte_size
    )
      throw new Error(
        "The uploaded file size didn't match its upload details. Please upload it again.",
      );
    const bytes = await object.Body.transformToByteArray();
    if (
      bytes.byteLength < 5 ||
      new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-"
    )
      throw new Error(
        "This file doesn't contain a valid PDF. Please upload a standard PDF file.",
      );
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== doc.sha256)
      throw new Error(
        "The uploaded file didn't pass its integrity check. Please upload it again.",
      );
    await withUser(ownerId, (db) =>
      db
        .query(
          "UPDATE documents SET processing_stage='parsing',updated_at=now() WHERE id=$1 AND owner_id=$2",
          [documentId, ownerId],
        )
        .then(() => undefined),
    );
    const pdf = await getDocument({
      data: new Uint8Array(bytes),
      useSystemFonts: true,
    }).promise;
    if (pdf.numPages > env.MAX_PDF_PAGES)
      throw new Error(
        `This PDF has ${pdf.numPages} pages. The current limit is ${env.MAX_PDF_PAGES} pages.`,
      );
    const chunks: Array<{ pageNumber: number; content: string }> = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const data = await page.getTextContent();
      const textItems = data.items.filter(
        (
          item,
        ): item is typeof item & {
          str: string;
          transform: number[];
          width: number;
        } => "str" in item && "transform" in item && "width" in item,
      );
      const sorted = textItems
        .map((item) => ({
          text: item.str,
          x: item.transform[4] ?? 0,
          y: item.transform[5] ?? 0,
          width: item.width,
        }))
        .sort((a, b) => (Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.x - b.x));
      const lines: Array<Array<{ text: string; x: number; width: number }>> =
        [];
      let lineY: number | undefined;
      for (const item of sorted) {
        if (lineY === undefined || Math.abs(lineY - item.y) > 2) {
          lines.push([]);
          lineY = item.y;
        }
        const currentLine = lines.at(-1);
        if (currentLine) currentLine.push(item);
      }
      const text = lines
        .map((line) => {
          let right = line[0]?.x ?? 0;
          return line
            .map((item, index) => {
              const spaces =
                index === 0
                  ? ""
                  : " ".repeat(
                      Math.max(
                        1,
                        Math.min(
                          12,
                          Math.round(Math.max(0, item.x - right) / 4),
                        ),
                      ),
                    );
              right = item.x + item.width;
              return spaces + item.text;
            })
            .join("");
        })
        .join("\n");
      chunks.push(...splitPage(text, pageNumber));
    }
    if (!chunks.length)
      throw new Error(
        "We couldn't find readable text in this PDF. It may be scanned; upload a text-based PDF for now.",
      );
    await withUser(ownerId, (db) =>
      db
        .query(
          "UPDATE documents SET processing_stage='embedding',updated_at=now() WHERE id=$1 AND owner_id=$2",
          [documentId, ownerId],
        )
        .then(() => undefined),
    );
    await withUser(ownerId, (db) =>
      db
        .query(
          "DELETE FROM document_chunks WHERE document_id=$1 AND owner_id=$2",
          [documentId, ownerId],
        )
        .then(() => undefined),
    );
    for (let start = 0; start < chunks.length; start += 64) {
      const batch = chunks.slice(start, start + 64);
      const embedded = await openai.embeddings.create({
        model: env.OPENAI_EMBEDDING_MODEL,
        input: batch.map((chunk) => chunk.content),
      });
      await withUser(ownerId, async (db) => {
        for (let index = 0; index < batch.length; index += 1) {
          const chunk = batch[index];
          if (!chunk)
            throw new Error("A document chunk was missing during indexing.");
          const vector = embedded.data[index]?.embedding;
          if (vector?.length !== 1536)
            throw new Error(
              "Embedding provider returned an unexpected vector size.",
            );
          await db.query(
            "INSERT INTO document_chunks(document_id,owner_id,page_number,chunk_index,content,embedding) VALUES($1,$2,$3,$4,$5,$6::vector)",
            [
              documentId,
              ownerId,
              chunk.pageNumber,
              start + index,
              chunk.content,
              `[${vector.join(",")}]`,
            ],
          );
        }
      });
    }
    await withUser(ownerId, async (db) => {
      await db.query(
        "UPDATE documents SET is_current=false,updated_at=now() WHERE owner_id=$1 AND file_name=$2 AND is_current AND id<>$3",
        [ownerId, doc.file_name, documentId],
      );
      await db.query(
        "UPDATE documents SET status='ready',processing_stage='ready',is_current=true,page_count=$3,updated_at=now() WHERE id=$1 AND owner_id=$2",
        [documentId, ownerId, pdf.numPages],
      );
    });
    logger.info(
      {
        documentId,
        ownerId,
        pageCount: pdf.numPages,
        chunkCount: chunks.length,
      },
      "Document indexed",
    );
  } catch (error) {
    const message =
      error instanceof Error &&
      (error.message.startsWith("This PDF") ||
        error.message.startsWith("We couldn't") ||
        error.message.startsWith("Document indexing"))
        ? error.message
        : "We couldn't process this PDF. Check that it opens correctly and try uploading it again.";
    await withUser(ownerId, (db) =>
      db
        .query(
          "UPDATE documents SET status='failed',processing_stage='failed',failure_message=$3,updated_at=now() WHERE id=$1 AND owner_id=$2",
          [documentId, ownerId, message],
        )
        .then(() => undefined),
    );
    logger.error(
      { err: error, documentId, ownerId },
      "Document ingestion failed",
    );
    throw error;
  }
}

async function deleteObject({ documentId, ownerId, objectKey }: DeleteJob) {
  await s3.send(
    new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: objectKey }),
  );
  await withUser(ownerId, (db) =>
    db
      .query(
        "DELETE FROM documents WHERE id=$1 AND owner_id=$2 AND status='deleting'",
        [documentId, ownerId],
      )
      .then(() => undefined),
  );
}

export async function startWorkers() {
  await boss.start();
  await boss.createQueue("ingest-document");
  await boss.createQueue("delete-document-object");
  await boss.work<IngestJob>(
    "ingest-document",
    { localConcurrency: 2 },
    async (jobs: Job<IngestJob>[]) => {
      const job = jobs[0];
      if (job) await ingest(job.data);
    },
  );
  await boss.work<DeleteJob>(
    "delete-document-object",
    { localConcurrency: 2 },
    async (jobs: Job<DeleteJob>[]) => {
      const job = jobs[0];
      if (job) await deleteObject(job.data);
    },
  );
}
