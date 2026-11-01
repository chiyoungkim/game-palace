import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const MAGIC = Buffer.from("GPE1");

/** Parse a 32-byte key given as base64 or hex. Throws a clear message when it is missing or the wrong size. */
export function parseKey(raw: string | undefined | null, name = "encryption key"): Buffer {
  const v = (raw ?? "").trim();
  if (!v) throw new Error(`${name} is not set`);
  let buf: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(v)) buf = Buffer.from(v, "hex");
  else {
    try {
      const b = Buffer.from(v, "base64");
      if (b.length === 32) buf = b;
    } catch {
      /* fallthrough */
    }
  }
  if (!buf || buf.length !== 32) throw new Error(`${name} must be 32 bytes, as 64 hex characters or base64 (see the README for a one-line command to make one)`);
  return buf;
}

/** AES-256-GCM. Output: "GPE1" | iv(12) | tag(16) | ciphertext. */
export function encryptBytes(plain: Buffer, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), enc]);
}

export function decryptBytes(blob: Buffer, key: Buffer): Buffer {
  if (blob.length < 32 || !blob.subarray(0, 4).equals(MAGIC)) throw new Error("Not an encrypted Game Palace file");
  const iv = blob.subarray(4, 16);
  const tag = blob.subarray(16, 32);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  try {
    return Buffer.concat([d.update(blob.subarray(32)), d.final()]);
  } catch {
    throw new Error("Could not decrypt: the key is wrong or the file is damaged");
  }
}

export const isEncrypted = (b: Buffer) => b.length >= 4 && b.subarray(0, 4).equals(MAGIC);

/** Short strings (refresh tokens) as a single base64 value. */
export const encryptString = (s: string, key: Buffer) => encryptBytes(Buffer.from(s, "utf8"), key).toString("base64");
export const decryptString = (s: string, key: Buffer) => decryptBytes(Buffer.from(s, "base64"), key).toString("utf8");
