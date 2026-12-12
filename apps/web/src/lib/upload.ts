import { api } from "./api";

const PART_SIZE = 8 * 1024 * 1024;
const MAX_SIZE = 100 * 1024 * 1024;
type Begin = { id: string; partSize: number };
type CloudinarySignature = {
  url: string;
  apiKey: string;
  timestamp: number;
  public_id: string;
  type: "authenticated";
  signature: string;
  uniqueUploadId: string;
};

function uploadPart(
  auth: CloudinarySignature,
  fileName: string,
  part: Blob,
  range: string,
  isFinalPart: boolean,
  onProgress: (loaded: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", auth.url);
    xhr.timeout = 120_000;
    xhr.setRequestHeader("X-Unique-Upload-Id", auth.uniqueUploadId);
    xhr.setRequestHeader("Content-Range", range);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded);
    };
    xhr.onload = () => {
      let result: {
        done?: boolean;
        asset_id?: string;
        public_id?: string;
        bytes?: number;
      } = {};
      try {
        result = JSON.parse(xhr.responseText) as typeof result;
      } catch {
        reject(new Error("Cloudinary returned an unreadable upload response."));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const finalAssetReceived =
          Boolean(result.asset_id && result.public_id) &&
          typeof result.bytes === "number" &&
          Number.isFinite(result.bytes);
        const confirmed = isFinalPart
          ? result.done === true || finalAssetReceived
          : result.done === false;
        if (!confirmed) {
          reject(
            new Error(
              "Cloudinary didn't confirm the expected upload chunk. Please retry.",
            ),
          );
          return;
        }
        resolve();
        return;
      }
      if (xhr.status === 401)
        reject(
          new Error(
            "Cloudinary rejected the upload authorization. Check its API credentials and retry.",
          ),
        );
      else if (xhr.status === 429)
        reject(
          new Error(
            "Cloudinary is receiving too many uploads. Try again shortly.",
          ),
        );
      else
        reject(
          new Error(
            xhr.status >= 500
              ? "Cloudinary is temporarily unavailable. Please retry the upload."
              : "Cloudinary couldn't accept this file chunk. Check the PDF and retry.",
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
          "A file chunk took too long to upload. Check your connection and retry.",
        ),
      );

    const form = new FormData();
    form.append("file", part, fileName);
    form.append("api_key", auth.apiKey);
    form.append("timestamp", String(auth.timestamp));
    form.append("public_id", auth.public_id);
    form.append("type", auth.type);
    form.append("signature", auth.signature);
    xhr.send(form);
  });
}

async function retryUpload(
  getSignature: () => Promise<CloudinarySignature>,
  fileName: string,
  part: Blob,
  range: string,
  isFinalPart: boolean,
  progress: (loaded: number) => void,
) {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await uploadPart(
        await getSignature(),
        fileName,
        part,
        range,
        isFinalPart,
        progress,
      );
      return;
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
  const partSize = begin.partSize || PART_SIZE;
  const partCount = Math.ceil(file.size / partSize);
  let uploadedBytes = 0;

  try {
    // Cloudinary's Content-Range chunk protocol is sent sequentially per upload.
    for (let index = 0; index < partCount; index += 1) {
      const start = index * partSize;
      const end = Math.min(file.size, start + partSize);
      const part = file.slice(start, end);
      const isFinalPart = index === partCount - 1;
      await retryUpload(
        async () =>
          api<CloudinarySignature>(
            `/api/documents/uploads/${begin.id}/part-url`,
            {
              method: "POST",
              body: JSON.stringify({ partNumber: index + 1 }),
            },
          ),
        file.name,
        part,
        `bytes ${start}-${end - 1}/${file.size}`,
        isFinalPart,
        (loaded) =>
          onProgress(
            Math.min(
              0.98,
              (uploadedBytes + Math.min(loaded, part.size)) / file.size,
            ),
          ),
      );
      uploadedBytes += part.size;
      onProgress(Math.min(0.98, uploadedBytes / file.size));
    }

    await api(`/api/documents/uploads/${begin.id}/complete`, {
      method: "POST",
      body: JSON.stringify({ uploadId: begin.id }),
    });
    onProgress(1);
  } catch (error) {
    await api(`/api/documents/${begin.id}`, { method: "DELETE" }).catch(
      () => undefined,
    );
    throw error;
  }
}
