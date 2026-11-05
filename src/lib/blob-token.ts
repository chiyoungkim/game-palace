type Env = Record<string, string | undefined>;
export type BlobAccess = "private" | "public";

export const BLOB_FIX = "connect a Blob store to this project (Storage tab) so BLOB_READ_WRITE_TOKEN is set, then redeploy";
export const BLOB_MISSING_BACKUPS = `Backups need Vercel Blob storage: ${BLOB_FIX}`;
export const BLOB_MISSING_UPLOADS = `Photo uploads need Vercel Blob storage: ${BLOB_FIX}`;

/**
 * The Vercel Blob token: BLOB_READ_WRITE_TOKEN, else any variable ending in _BLOB_READ_WRITE_TOKEN
 * (Vercel adds the custom prefix chosen when the store was connected), else null.
 */
export function resolveBlobToken(env: Env = process.env): string | null {
  if (env.BLOB_READ_WRITE_TOKEN) return env.BLOB_READ_WRITE_TOKEN;
  for (const k of Object.keys(env).sort()) {
    if (k.endsWith("_BLOB_READ_WRITE_TOKEN") && env[k]) return env[k] as string;
  }
  return null;
}

/** Local disk is for development only: never on Vercel, and never in production unless LOCAL_STORAGE=1 says so. */
export function localDiskAllowed(env: Env = process.env): boolean {
  if (env.VERCEL || env.VERCEL_ENV) return false;
  if (env.NODE_ENV === "production") return env.LOCAL_STORAGE === "1";
  return true;
}

export function storageStatus(env: Env = process.env, access: BlobAccess | null = null): { connected: boolean; text: string } {
  if (resolveBlobToken(env)) return { connected: true, text: `Connected (Vercel Blob${access ? `, ${access}` : ""})` };
  if (localDiskAllowed(env)) return { connected: false, text: "Not connected, using this computer's disk (local development only)" };
  return { connected: false, text: `Not connected: ${BLOB_FIX}` };
}
