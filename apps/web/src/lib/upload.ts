import { api } from "./api";

const PART_SIZE = 8 * 1024 * 1024;
const MAX_SIZE = 100 * 1024 * 1024;
type Begin = { id: string; multipartUploadId: string; partSize: number };

function uploadPart(
  url: string,
  part: Blob,
  onProgress: (loaded: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.timeout = 120_000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader("ETag");
        etag
          ? resolve(etag)
          : reject(
              new Error(
                "The storage service didn't confirm this upload part. Check the bucket CORS setup.",
              ),
            );
      } else
        reject(
          new Error(
            xhr.status >= 500
              ? "Private storage is temporarily unavailable."
              : "A file part couldn't be uploaded. Please retry.",
          ),
        );
    };
    xhr.onerror = () =>
      reject(
        new Error(
          "The connection dropped during upload. Check your connection and retry.",
        ),
      );
    xhr.ontimeout = () =>
      reject(
        new Error(
          "A file part took too long to upload. Check your connection and retry.",
        ),
      );
    xhr.send(part);
  });
}

async function retryUpload(
  url: () => Promise<string>,
  part: Blob,
  progress: (loaded: number) => void,
) {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await uploadPart(await url(), part, progress);
    } catch (error) {
      last = error;
      progress(0);
      if (attempt < 2)
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
  throw last;
}

export async function uploadPdf(
  file: File,
  onProgress: (fraction: number) => void,
) {
  const hasPdfExtension = file.name.toLowerCase().endsWith(".pdf");
  if (!hasPdfExtension || (file.type !== "" && file.type !== "application/pdf"))
    throw new Error("Choose a PDF file.");
  if (file.size <= 0)
    throw new Error("This file is empty. Choose a PDF with content.");
  if (file.size > MAX_SIZE)
    throw new Error("This PDF is over the 100 MB limit.");
  const checksum = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
    ),
  )
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const begin = await api<Begin>("/api/documents/uploads", {
    method: "POST",
    body: JSON.stringify({
      name: file.name,
      size: file.size,
      contentType: "application/pdf",
      sha256: checksum,
    }),
  });
  const partCount = Math.ceil(file.size / (begin.partSize || PART_SIZE));
  const tags = new Array<string>(partCount);
  const current = new Map<number, number>();
  const update = (index: number, loaded: number) => {
    current.set(index, loaded);
    onProgress(
      Math.min(
        0.98,
        [...current.values()].reduce((sum, n) => sum + n, 0) / file.size,
      ),
    );
  };
  let next = 0;
  async function worker() {
    while (next < partCount) {
      const index = next++;
      const start = index * (begin.partSize || PART_SIZE);
      const part = file.slice(
        start,
        Math.min(file.size, start + (begin.partSize || PART_SIZE)),
      );
      tags[index] = await retryUpload(
        async () => {
          const signed = await api<{ url: string }>(
            `/api/documents/uploads/${begin.id}/part-url`,
            { method: "POST", body: JSON.stringify({ partNumber: index + 1 }) },
          );
          return signed.url;
        },
        part,
        (loaded) => update(index, loaded),
      );
      update(index, part.size);
    }
  }
  try {
    await Promise.all(
      Array.from({ length: Math.min(3, partCount) }, () => worker()),
    );
    await api(`/api/documents/uploads/${begin.id}/complete`, {
      method: "POST",
      body: JSON.stringify({
        uploadId: begin.id,
        multipartUploadId: begin.multipartUploadId,
        parts: tags.map((etag, index) => ({ partNumber: index + 1, etag })),
      }),
    });
    onProgress(1);
  } catch (error) {
    await api(`/api/documents/${begin.id}`, { method: "DELETE" }).catch(
      () => undefined,
    );
    throw error;
  }
}
