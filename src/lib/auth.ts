import { SignJWT, jwtVerify } from "jose";

export const SESSION_COOKIE = "gp_session";
export const OAUTH_COOKIE = "gp_oauth";
const MAX_AGE = 60 * 60 * 24 * 30;

function key(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 16) throw new Error("SESSION_SECRET must be set (at least 16 characters).");
  return new TextEncoder().encode(secret);
}

/** The session cookie carries only the user id. Role and disabled state are always re-read from the database. */
export async function signSession(userId: number): Promise<string> {
  return new SignJWT({ uid: userId }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${MAX_AGE}s`).sign(key());
}

export async function verifySession(token: string | undefined): Promise<{ uid: number } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key());
    return typeof payload.uid === "number" && Number.isInteger(payload.uid) ? { uid: payload.uid } : null;
  } catch {
    return null;
  }
}

export const cookieOptions = (maxAge = MAX_AGE) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production" && !process.env.GP_INSECURE_COOKIE,
  path: "/",
  maxAge,
});

/** Dev-only login: needs DEV_LOGIN=1 and must never be possible on Vercel. */
export function devLoginEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.DEV_LOGIN === "1" && !env.VERCEL && !env.VERCEL_ENV && !env.VERCEL_URL;
}

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

/** Constant-time string compare. */
export function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}
