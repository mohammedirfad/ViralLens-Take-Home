import { Inngest } from "inngest";
import { createHash } from "node:crypto";
import { env } from "../../config/env.js";
import { withUser } from "../../db/pool.js";
import { logger } from "../../lib/logger.js";
import {
  deleteCloudinaryAsset,
  downloadCloudinaryAsset,
} from "../../lib/storage.js";

type IngestJob = { documentId: string; ownerId: string };
type DeleteJob = { documentId: string; ownerId: string; objectKey: string };

export const inngest = new Inngest({
  id: "virallens",
  // Never allow a copied local INNGEST_DEV=1 setting to make a Vercel
  // production endpoint return unsigned development sync responses.
  isDev: !process.env.VERCEL && env.INNGEST_DEV === "1",
});

async function loadPdf(bytes: Uint8Array) {
  // PDF.js 5 evaluates DOMMatrix at module import time in Node. Vercel's
  // runtime does not provide DOM canvas globals, so load the native polyfill
  // before importing PDF.js. Keep both imports lazy so ordinary API requests
  // don't load the PDF parser or its native canvas binary.
  const canvas = await import("@napi-rs/canvas");
  const globals = globalThis as unknown as Record<string, unknown>;
  globals.DOMMatrix ??= canvas.DOMMatrix;
  globals.ImageData ??= canvas.ImageData;
  globals.Path2D ??= canvas.Path2D;
  // PDF.js chooses a worker by a relative URL in its own module. Vercel's
  // function tracer cannot follow that computed URL, so import the worker
  // explicitly. In Node this registers the in-process WorkerMessageHandler
  // used by PDF.js's fake worker and makes the module part of the bundle.
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return getDocument({ data: bytes, useSystemFonts: true }).promise;
}

function getIngestionFailureMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (
    message.startsWith("This PDF") ||
    message.startsWith("We couldn't") ||
    message.startsWith("Document indexing") ||
    message.startsWith("Cloudinary")
  )
    return message;
  return "We couldn't process this PDF. Check that it opens correctly and try uploading it again.";
}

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
  const doc = await withUser(ownerId, async (db) =>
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

  // Inngest retries failed work. `failed` and `processing` are intentionally
  // retryable; `ready` prevents duplicate events from rebuilding an index.
  if (!doc || !["queued", "processing", "failed"].includes(doc.status)) return;
  await withUser(ownerId, (db) =>
    db
      .query(
        "UPDATE documents SET status='processing',processing_stage='downloading',failure_message=NULL,updated_at=now() WHERE id=$1 AND owner_id=$2",
        [documentId, ownerId],
      )
      .then(() => undefined),
  );

  try {
    if (doc.byte_size > env.MAX_UPLOAD_BYTES)
      throw new Error(
        "The uploaded file size didn't match its upload details. Please upload it again.",
      );
    const bytes = await downloadCloudinaryAsset(doc.object_key);
    if (bytes.byteLength !== doc.byte_size)
      throw new Error(
        "The uploaded file size didn't match its upload details. Please upload it again.",
      );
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
    const pdf = await loadPdf(new Uint8Array(bytes));
    if (pdf.numPages > env.MAX_PDF_PAGES)
      throw new Error(
        `This PDF has ${pdf.numPages} pages. The current limit is ${env.MAX_PDF_PAGES} pages.`,
      );

    const chunks: Array<{ pageNumber: number; content: string }> = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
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
        const currentLine = lines[lines.length - 1];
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

    await withUser(ownerId, async (db) => {
      await db.query(
        "UPDATE documents SET processing_stage='indexing',updated_at=now() WHERE id=$1 AND owner_id=$2",
        [documentId, ownerId],
      );
      await db.query(
        "DELETE FROM document_chunks WHERE document_id=$1 AND owner_id=$2",
        [documentId, ownerId],
      );
      // Small multi-row inserts reduce database round trips while staying well
      // below Neon/serverless statement and parameter limits.
      for (let start = 0; start < chunks.length; start += 80) {
        const batch = chunks.slice(start, start + 80);
        const values: unknown[] = [];
        const tuples = batch.map((chunk, index) => {
          const offset = values.length;
          values.push(
            documentId,
            ownerId,
            chunk.pageNumber,
            chunk.content,
            start + index,
          );
          return `($${offset + 1},$${offset + 2},$${offset + 3},$${offset + 4},$${offset + 5})`;
        });
        await db.query(
          `INSERT INTO document_chunks(document_id,owner_id,page_number,content,chunk_index) VALUES ${tuples.join(",")}`,
          values,
        );
      }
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
      { documentId, ownerId, pageCount: pdf.numPages, chunkCount: chunks.length },
      "Document indexed",
    );
  } catch (error) {
    const message = getIngestionFailureMessage(error);
    await withUser(ownerId, (db) =>
      db
        .query(
          "UPDATE documents SET status='failed',processing_stage='failed',failure_message=$3,updated_at=now() WHERE id=$1 AND owner_id=$2",
          [documentId, ownerId, message],
        )
        .then(() => undefined),
    );
    logger.error({ err: error, documentId, ownerId }, "Document ingestion failed");
    throw error;
  }
}

async function deleteObject({ ownerId, objectKey }: DeleteJob) {
  await deleteCloudinaryAsset(objectKey);
  await withUser(ownerId, (db) =>
    db
      .query(
        "DELETE FROM documents WHERE object_key=$1 AND owner_id=$2 AND status='deleting'",
        [objectKey, ownerId],
      )
      .then(() => undefined),
  );
}

const ingestFunction = inngest.createFunction(
  {
    id: "ingest-document",
    triggers: [{ event: "virallens/document.ingest.requested" }],
    retries: 3,
    concurrency: { limit: 2 },
    onFailure: async ({ event, error }) => {
      // Inngest wraps the original event in the terminal failure event.
      const original = event.data.event as { data?: unknown } | undefined;
      const job = original?.data as IngestJob | undefined;
      if (!job?.documentId || !job.ownerId) return;
      const message = getIngestionFailureMessage(error);
      await withUser(job.ownerId, (db) =>
        db
          .query(
            "UPDATE documents SET status='failed',processing_stage='failed',failure_message=$3,updated_at=now() WHERE id=$1 AND owner_id=$2 AND status <> 'ready'",
            [job.documentId, job.ownerId, message],
          )
          .then(() => undefined),
      );
      logger.error({ err: error, documentId: job.documentId, ownerId: job.ownerId }, "Document ingestion retries exhausted");
    },
  },
  async ({ event, step }) => {
    await step.run("download-parse-and-index-pdf", () =>
      ingest(event.data as IngestJob),
    );
  },
);

const deleteFunction = inngest.createFunction(
  {
    id: "delete-document",
    triggers: [{ event: "virallens/document.delete.requested" }],
    retries: 5,
    concurrency: { limit: 4 },
  },
  async ({ event, step }) => {
    await step.run("remove-private-cloudinary-file", () =>
      deleteObject(event.data as DeleteJob),
    );
  },
);

export const functions = [ingestFunction, deleteFunction];
