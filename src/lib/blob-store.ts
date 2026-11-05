import { randomBytes } from "node:crypto";
import { resolveBlobToken, type BlobAccess } from "./blob-token";

/**
 * Vercel Blob access (private or public store). BLOB_ACCESS=private|public pins it; otherwise the first write tries
 * private and, when Blob says the store is the other kind, retries public. The detected mode is cached for the process.
 */
let detected: BlobAccess | null = null;
export const resetDetectedAccess = () => { detected = null; };

export function configuredAccess(env: Record<string, string | undefined> = process.env): BlobAccess | null {
  const v = (env.BLOB_ACCESS ?? "").trim().toLowerCase();
  return v === "private" || v === "public" ? v : null;
}
/** The mode in use right now, or null when it has not been detected yet. */
export const blobAccess = (): BlobAccess | null => configuredAccess() ?? detected;

/** Blob rejected the request because the store is private/public (not a bad token, not a network error). */
export function isAccessMismatch(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e);
  if (/access denied|valid token/i.test(m)) return false;
  return /\b(private|public)\b/i.test(m);
}

const remember = (mode: BlobAccess) => {
  if (detected !== mode) {
    detected = mode;
    console.info(`[blob] store access mode in use: ${mode}`);
  }
};

export interface PutResult { url: string; pathname: string; access: BlobAccess }

/** Upload with the right access mode (see above). */
export async function blobPut(pathname: string, data: Buffer | File | Blob, opts: { contentType?: string; token?: string } = {}): Promise<PutResult> {
  const token = opts.token ?? resolveBlobToken();
  if (!token) throw new Error("No Blob token");
  const { put } = await import("@vercel/blob");
  const pinned = configuredAccess();
  const order: BlobAccess[] = pinned ? [pinned] : detected ? [detected, detected === "private" ? "public" : "private"] : ["private", "public"];
  let firstError: unknown;
  for (const access of order) {
    try {
      const b = await put(pathname, data as never, { access, token, addRandomSuffix: false, ...(opts.contentType ? { contentType: opts.contentType } : {}) });
      if (!pinned) remember(access);
      return { url: b.url, pathname: b.pathname, access };
    } catch (e) {
      firstError ??= e;
      if (pinned || !isAccessMismatch(e)) throw e;
    }
  }
  throw firstError;
}

/** Read a blob server-side. Private blobs need the token; public ones can be fetched by URL. Returns null when it does not exist. */
export async function blobRead(urlOrPathname: string, opts: { token?: string } = {}): Promise<{ stream: ReadableStream<Uint8Array>; contentType: string | null; size: number | null } | null> {
  const token = opts.token ?? resolveBlobToken();
  if (!token) throw new Error("No Blob token");
  const { get } = await import("@vercel/blob");
  const first = blobAccess() ?? "private";
  let lastError: unknown;
  for (const access of [first, first === "private" ? "public" : "private"] as BlobAccess[]) {
    try {
      const r = await get(urlOrPathname, { access, token });
      if (r && r.statusCode === 200) return { stream: r.stream, contentType: r.blob.contentType ?? null, size: r.blob.size ?? null };
      if (r === null) return null; // the store accepted this access mode: the blob just is not there
    } catch (e) {
      lastError = e;
    }
  }
  if (lastError) throw lastError;
  return null;
}

export async function blobReadBuffer(urlOrPathname: string, opts: { token?: string } = {}): Promise<Buffer> {
  const r = await blobRead(urlOrPathname, opts);
  if (!r) throw new Error("Could not read the backup file (not found)");
  return Buffer.from(await new Response(r.stream).arrayBuffer());
}

export async function blobDelete(urls: string[], opts: { token?: string } = {}): Promise<void> {
  if (urls.length === 0) return;
  const { del } = await import("@vercel/blob");
  await del(urls, { token: opts.token ?? resolveBlobToken() ?? undefined });
}

/**
 * For the Settings status line: pinned mode, cached mode, or (once per process) a tiny probe upload that is deleted at once.
 * Returns null when it cannot tell.
 */
export async function probeBlobAccess(): Promise<BlobAccess | null> {
  const known = blobAccess();
  if (known) return known;
  if (!resolveBlobToken()) return null;
  try {
    const r = await blobPut(`probes/${randomBytes(6).toString("hex")}.txt`, Buffer.from("ok"), { contentType: "text/plain" });
    await blobDelete([r.url]).catch(() => {});
    return r.access;
  } catch {
    return null;
  }
}
