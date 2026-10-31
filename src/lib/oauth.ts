import { isAdminEmail } from "./roles";
import type { Role } from "./roles";

export interface GoogleClaims {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

export interface AccountRecord {
  id: number;
  name: string;
  email: string;
  role: Role;
  disabled: boolean;
}

export interface SignInDeps {
  adminEmails: string[];
  /** Exchanges the authorization code (with PKCE verifier) and returns the verified ID-token claims. */
  exchangeCode(code: string, codeVerifier: string): Promise<GoogleClaims>;
  findUserByEmail(email: string): Promise<AccountRecord | null>;
  createAdmin(input: { email: string; name: string; avatarUrl: string | null }): Promise<AccountRecord>;
  /** Stamps lastLoginAt/avatar and, when `forceAdmin`, makes sure the account is an enabled admin. */
  recordLogin(id: number, input: { avatarUrl: string | null; forceAdmin: boolean }): Promise<AccountRecord>;
}

export type SignInResult =
  | { ok: true; user: AccountRecord; created: boolean }
  | { ok: false; reason: "bad_state" | "exchange_failed" | "unverified" | "not_invited" | "disabled" };

/**
 * Core of the Google callback. Invite-only: a user row must already exist for the verified email,
 * except ADMIN_EMAILS which are created (or repaired) as admins so nobody can be locked out.
 */
export async function completeSignIn(
  input: { code: string | null; state: string | null; expectedState: string | null; codeVerifier: string | null },
  deps: SignInDeps,
): Promise<SignInResult> {
  const { code, state, expectedState, codeVerifier } = input;
  if (!code || !state || !expectedState || !codeVerifier || state !== expectedState) return { ok: false, reason: "bad_state" };

  let claims: GoogleClaims;
  try {
    claims = await deps.exchangeCode(code, codeVerifier);
  } catch {
    return { ok: false, reason: "exchange_failed" };
  }
  const email = claims.email?.trim().toLowerCase();
  if (!email || claims.email_verified !== true) return { ok: false, reason: "unverified" };

  const avatarUrl = claims.picture ?? null;
  const adminEmail = isAdminEmail(email, deps.adminEmails);
  const existing = await deps.findUserByEmail(email);

  if (!existing) {
    if (!adminEmail) return { ok: false, reason: "not_invited" };
    const user = await deps.createAdmin({ email, name: claims.name?.trim() || email.split("@")[0], avatarUrl });
    return { ok: true, user, created: true };
  }
  if (existing.disabled && !adminEmail) return { ok: false, reason: "disabled" };
  const user = await deps.recordLogin(existing.id, { avatarUrl, forceAdmin: adminEmail });
  return { ok: true, user, created: false };
}
