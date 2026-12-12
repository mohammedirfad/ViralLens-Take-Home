import { v2 as cloudinary } from "cloudinary";
import { env } from "../config/env.js";
import { ProviderError, ValidationError } from "./errors.js";

const cloudName = env.CLOUDINARY_CLOUD_NAME;
const apiKey = env.CLOUDINARY_API_KEY;
const apiSecret = env.CLOUDINARY_API_SECRET;
const configured = Boolean(cloudName && apiKey && apiSecret);

if (cloudName && apiKey && apiSecret) {
  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });
}

export function requireCloudinary() {
  if (!configured)
    throw new ProviderError(
      "Cloudinary storage isn't configured yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to .env, then restart the API.",
    );
  return cloudinary;
}

export function signCloudinaryUpload(publicId: string) {
  const client = requireCloudinary();
  const timestamp = Math.floor(Date.now() / 1000);
  const params = {
    public_id: publicId,
    timestamp,
    type: "authenticated",
  };
  if (!apiKey || !cloudName || !apiSecret)
    throw new ProviderError("Cloudinary storage isn't configured correctly.");

  return {
    url: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/raw/upload`,
    apiKey,
    ...params,
    signature: client.utils.api_sign_request(params, apiSecret),
  };
}

export async function verifyCloudinaryUpload(
  publicId: string,
  expectedBytes: number,
) {
  let asset: {
    public_id?: string;
    resource_type?: string;
    type?: string;
    bytes?: number;
  };
  try {
    asset = await requireCloudinary().api.resource(publicId, {
      resource_type: "raw",
      type: "authenticated",
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "http_code" in error &&
      error.http_code === 404
    )
      throw new ValidationError({
        file: [
          "Cloudinary hasn't received every upload chunk yet. Retry the upload.",
        ],
      });
    throw error;
  }

  if (
    asset.public_id !== publicId ||
    asset.resource_type !== "raw" ||
    asset.type !== "authenticated" ||
    asset.bytes !== expectedBytes
  )
    throw new ValidationError({
      file: [
        "The uploaded file did not match its expected size. Please upload it again.",
      ],
    });
}

export function createPrivateDownloadUrl(publicId: string) {
  const expiresAt = Math.floor(Date.now() / 1000) + 5 * 60;
  return requireCloudinary().utils.private_download_url(publicId, "pdf", {
    resource_type: "raw",
    type: "authenticated",
    expires_at: expiresAt,
  });
}

export async function downloadCloudinaryAsset(publicId: string) {
  const response = await fetch(createPrivateDownloadUrl(publicId), {
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok)
    throw new Error(
      `Cloudinary download failed with status ${response.status}.`,
    );

  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > env.MAX_UPLOAD_BYTES)
    throw new Error("The uploaded PDF is over the configured size limit.");

  return new Uint8Array(await response.arrayBuffer());
}

export async function deleteCloudinaryAsset(publicId: string) {
  const result = await requireCloudinary().uploader.destroy(publicId, {
    resource_type: "raw",
    type: "authenticated",
    invalidate: true,
  });
  if (result.result !== "ok" && result.result !== "not found")
    throw new Error("Cloudinary did not confirm document deletion.");
}
