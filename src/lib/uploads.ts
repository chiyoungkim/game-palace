import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { BLOB_MISSING_UPLOADS, localDiskAllowed, resolveBlobToken } from "./blob-token";

const TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
export const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads");
export const MAX_UPLOAD = 6 * 1024 * 1024;

/** Store an uploaded photo. Vercel Blob when a token is set; ./public/uploads only in local development (never on Vercel). Returns its URL. */
export async function saveUpload(file: File): Promise<string> {
  const ext = TYPES[file.type];
  if (!ext) throw new Error("Upload a PNG, JPEG, WebP or GIF image.");
  if (file.size > MAX_UPLOAD) throw new Error("Image is too large (6 MB max).");
  const name = `${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
  const token = resolveBlobToken();
  if (token) {
    const { put } = await import("@vercel/blob");
    const blob = await put(`games/${name}`, file, { access: "public", token });
    return blob.url;
  }
  if (!localDiskAllowed()) throw new Error(BLOB_MISSING_UPLOADS);
  await mkdir(UPLOAD_DIR, { recursive: true });
  await writeFile(path.join(UPLOAD_DIR, name), Buffer.from(await file.arrayBuffer()));
  return `/api/uploads/${name}`;
}

export const CONTENT_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
