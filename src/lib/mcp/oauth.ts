import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { appUrl } from "@/lib/auth";
import { adminEmailsFromEnv, effectiveAccount } from "@/lib/roles";

/* ------------------------------------------------------------------ constants & URLs */

export const ACCESS_TTL_S = 60 * 60; // 1 hour
export const REFRESH_TTL_S = 60 * 60 * 24 * 30; // 30 days
export const CODE_TTL_S = 10 * 60;

export const issuerUrl = () => appUrl();
export const resourceUrl = () => `${appUrl()}/api/mcp`;
export const resourceMetadataUrl = () => `${appUrl()}/.well-known/oauth-protected-resource/api/mcp`;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const rand = (prefix: string) => `${prefix}${randomBytes(32).toString("base64url")}`;

export function protectedResourceMetadata() {
  return { resource: resourceUrl(), authorization_servers: [issuerUrl()], bearer_methods_supported: ["header"], resource_name: "The Game Palace" };
}

export function authorizationServerMetadata() {
  const base = issuerUrl();
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    resource_indicators_supported: true,
  };
}

export class OAuthError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

/* ------------------------------------------------------------------ dynamic client registration */

/** https anywhere, or http only for localhost / loopback (native and desktop clients). No fragments. */
export function validRedirectUri(raw: unknown): boolean {
  if (typeof raw !== "string" || raw.length > 2000) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]");
}

export async function registerClient(body: unknown) {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const uris = b.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every(validRedirectUri)) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be 1-10 https (or localhost) URLs without fragments.");
  }
  if (b.token_endpoint_auth_method != null && b.token_endpoint_auth_method !== "none") {
    throw new OAuthError("invalid_client_metadata", "Only public clients (token_endpoint_auth_method: none) are supported.");
  }
  if (Array.isArray(b.grant_types) && !b.grant_types.every((g) => g === "authorization_code" || g === "refresh_token")) {
    throw new OAuthError("invalid_client_metadata", "Unsupported grant_types.");
  }
  const name = (typeof b.client_name === "string" ? b.client_name : "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 100) || "MCP client";
  const clientId = rand("gpc_");
  const db = await getDb();
  await db.insert(schema.oauthClients).values({ clientId, clientName: name, redirectUris: uris as string[] });
  return {
    client_id: clientId,
    client_name: name,
    redirect_uris: uris as string[],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    client_id_issued_at: Math.floor(Date.now() / 1000),
  };
}

/* ------------------------------------------------------------------ authorization request */

export interface AuthorizeParams {
  client_id?: string | null;
  redirect_uri?: string | null;
  response_type?: string | null;
  code_challenge?: string | null;
  code_challenge_method?: string | null;
  state?: string | null;
  resource?: string | null;
}

export type AuthorizeCheck =
  | { ok: true; client: { clientId: string; clientName: string }; redirectUri: string; codeChallenge: string; state: string | null; resource: string }
  /** `redirectable` false = show an error page (we cannot trust the redirect URI) */
  | { ok: false; error: string; description: string; redirectable: boolean; redirectUri?: string; state?: string | null };

export async function checkAuthorizeRequest(p: AuthorizeParams): Promise<AuthorizeCheck> {
  const db = await getDb();
  const client = p.client_id ? (await db.select().from(schema.oauthClients).where(eq(schema.oauthClients.clientId, p.client_id)))[0] : undefined;
  if (!client) return { ok: false, error: "invalid_client", description: "This application is not registered.", redirectable: false };
  // redirect URI must match a registered one EXACTLY (localhost ports may differ for loopback clients)
  const given = p.redirect_uri ?? "";
  const matches = client.redirectUris.some((r) => r === given || (isLoopback(r) && isLoopback(given) && sameLoopback(r, given)));
  if (!given || !matches) return { ok: false, error: "invalid_request", description: "The redirect address does not match what this application registered.", redirectable: false };
  const fail = (error: string, description: string): AuthorizeCheck => ({ ok: false, error, description, redirectable: true, redirectUri: given, state: p.state ?? null });
  if (p.response_type !== "code") return fail("unsupported_response_type", "Only response_type=code is supported.");
  if (!p.code_challenge || p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) return fail("invalid_request", "PKCE with code_challenge_method=S256 is required.");
  if (p.resource && p.resource.replace(/\/+$/, "") !== resourceUrl()) return fail("invalid_target", "The requested resource is not this connector.");
  return { ok: true, client: { clientId: client.clientId, clientName: client.clientName }, redirectUri: given, codeChallenge: p.code_challenge, state: p.state ?? null, resource: resourceUrl() };
}

const isLoopback = (u: string) => {
  try { const h = new URL(u).hostname; return h === "localhost" || h === "127.0.0.1" || h === "[::1]"; } catch { return false; }
};
const sameLoopback = (a: string, b: string) => {
  const x = new URL(a), y = new URL(b);
  return x.protocol === y.protocol && x.hostname === y.hostname && x.pathname === y.pathname && x.search === y.search;
};

export async function issueCode(args: { userId: number; clientId: string; redirectUri: string; codeChallenge: string; resource: string }, now: Date = new Date()): Promise<string> {
  const code = rand("gpcode_");
  const db = await getDb();
  await db.insert(schema.oauthCodes).values({ codeHash: sha256(code), clientId: args.clientId, userId: args.userId, redirectUri: args.redirectUri, codeChallenge: args.codeChallenge, resource: args.resource, expiresAt: new Date(now.getTime() + CODE_TTL_S * 1000) });
  return code;
}

/* ------------------------------------------------------------------ users */

/** The enabled admin behind a token, or null (demoted, disabled or deleted people lose access immediately). */
export async function activeAdmin(userId: number) {
  const db = await getDb();
  const row = (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0];
  const u = effectiveAccount(row, adminEmailsFromEnv());
  return u && u.role === "admin" ? u : null;
}

/* ------------------------------------------------------------------ token endpoint */

export interface TokenResponse { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string }

async function issueTokens(args: { userId: number; clientId: string; resource: string; familyId?: string }, now: Date): Promise<TokenResponse> {
  const access = rand("gpa_");
  const refresh = rand("gpr_");
  const db = await getDb();
  await db.insert(schema.oauthTokens).values({
    familyId: args.familyId ?? randomBytes(12).toString("hex"),
    accessHash: sha256(access), refreshHash: sha256(refresh),
    clientId: args.clientId, userId: args.userId, resource: args.resource,
    accessExpiresAt: new Date(now.getTime() + ACCESS_TTL_S * 1000), refreshExpiresAt: new Date(now.getTime() + REFRESH_TTL_S * 1000),
  });
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh };
}

const pkceOk = (verifier: string, challenge: string) =>
  /^[A-Za-z0-9._~-]{43,128}$/.test(verifier) && createHash("sha256").update(verifier).digest("base64url") === challenge;

export async function exchangeAuthorizationCode(p: { client_id?: string; code?: string; redirect_uri?: string; code_verifier?: string; resource?: string }, now: Date = new Date()): Promise<TokenResponse> {
  if (!p.client_id || !p.code || !p.code_verifier || !p.redirect_uri) throw new OAuthError("invalid_request", "client_id, code, redirect_uri and code_verifier are required.");
  const db = await getDb();
  const row = (await db.select().from(schema.oauthCodes).where(eq(schema.oauthCodes.codeHash, sha256(p.code))))[0];
  if (!row || row.clientId !== p.client_id) throw new OAuthError("invalid_grant", "Unknown or expired code.");
  // single use: claim it atomically before anything else can succeed
  const claimed = await db.update(schema.oauthCodes).set({ usedAt: now }).where(and(eq(schema.oauthCodes.id, row.id), isNull(schema.oauthCodes.usedAt))).returning({ id: schema.oauthCodes.id });
  if (claimed.length === 0) {
    // a replayed code: everything issued for this client and person is suspect
    await revokeClientTokens(row.clientId, row.userId, now);
    throw new OAuthError("invalid_grant", "This code was already used.");
  }
  if (row.expiresAt.getTime() < now.getTime()) throw new OAuthError("invalid_grant", "Unknown or expired code.");
  if (row.redirectUri !== p.redirect_uri) throw new OAuthError("invalid_grant", "redirect_uri does not match the authorization request.");
  if (!pkceOk(p.code_verifier, row.codeChallenge)) throw new OAuthError("invalid_grant", "PKCE verification failed.");
  if (p.resource && p.resource.replace(/\/+$/, "") !== row.resource) throw new OAuthError("invalid_target", "resource does not match the authorization request.");
  if (!(await activeAdmin(row.userId))) throw new OAuthError("invalid_grant", "This account can no longer use the connector.");
  return issueTokens({ userId: row.userId, clientId: row.clientId, resource: row.resource }, now);
}

export async function exchangeRefreshToken(p: { client_id?: string; refresh_token?: string; resource?: string }, now: Date = new Date()): Promise<TokenResponse> {
  if (!p.client_id || !p.refresh_token) throw new OAuthError("invalid_request", "client_id and refresh_token are required.");
  const db = await getDb();
  const row = (await db.select().from(schema.oauthTokens).where(eq(schema.oauthTokens.refreshHash, sha256(p.refresh_token))))[0];
  if (!row || row.clientId !== p.client_id || row.revokedAt) throw new OAuthError("invalid_grant", "Unknown or revoked refresh token.");
  if (row.rotatedAt) {
    // an old refresh token came back: someone kept a copy. Kill the whole chain.
    await db.update(schema.oauthTokens).set({ revokedAt: now }).where(and(eq(schema.oauthTokens.familyId, row.familyId), isNull(schema.oauthTokens.revokedAt)));
    throw new OAuthError("invalid_grant", "This refresh token was already used.");
  }
  if (row.refreshExpiresAt.getTime() < now.getTime()) throw new OAuthError("invalid_grant", "The refresh token has expired.");
  if (p.resource && p.resource.replace(/\/+$/, "") !== row.resource) throw new OAuthError("invalid_target", "resource does not match the original grant.");
  if (!(await activeAdmin(row.userId))) throw new OAuthError("invalid_grant", "This account can no longer use the connector.");
  const claimed = await db.update(schema.oauthTokens).set({ rotatedAt: now }).where(and(eq(schema.oauthTokens.id, row.id), isNull(schema.oauthTokens.rotatedAt))).returning({ id: schema.oauthTokens.id });
  if (claimed.length === 0) throw new OAuthError("invalid_grant", "This refresh token was already used.");
  return issueTokens({ userId: row.userId, clientId: row.clientId, resource: row.resource, familyId: row.familyId }, now);
}

/* ------------------------------------------------------------------ bearer authentication */

export interface McpPrincipal { tokenId: number; clientId: string; user: NonNullable<Awaited<ReturnType<typeof activeAdmin>>> }

/** Resolves a bearer token. Every call re-checks the person's role and enabled state. */
export async function authenticateBearer(token: string | null | undefined, now: Date = new Date()): Promise<McpPrincipal | null> {
  if (!token) return null;
  const db = await getDb();
  const row = (await db.select().from(schema.oauthTokens).where(eq(schema.oauthTokens.accessHash, sha256(token))))[0];
  if (!row || row.revokedAt || row.rotatedAt) return null;
  if (row.accessExpiresAt.getTime() < now.getTime()) return null;
  if (row.resource !== resourceUrl()) return null; // audience: only tokens minted for THIS connector
  const user = await activeAdmin(row.userId);
  if (!user) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) await db.update(schema.oauthTokens).set({ lastUsedAt: now }).where(eq(schema.oauthTokens.id, row.id));
  return { tokenId: row.id, clientId: row.clientId, user };
}

export const bearerFrom = (header: string | null): string | null => {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  return m ? m[1] : null;
};

/* ------------------------------------------------------------------ revocation & listing */

export async function revokeFamily(familyId: string, now: Date = new Date()): Promise<number> {
  const db = await getDb();
  const r = await db.update(schema.oauthTokens).set({ revokedAt: now }).where(and(eq(schema.oauthTokens.familyId, familyId), isNull(schema.oauthTokens.revokedAt))).returning({ id: schema.oauthTokens.id });
  return r.length;
}

export async function revokeClientTokens(clientId: string, userId: number, now: Date = new Date()): Promise<void> {
  const db = await getDb();
  await db.update(schema.oauthTokens).set({ revokedAt: now }).where(and(eq(schema.oauthTokens.clientId, clientId), eq(schema.oauthTokens.userId, userId), isNull(schema.oauthTokens.revokedAt)));
}

export interface Connection { familyId: string; clientName: string; clientId: string; userName: string; connectedAt: Date; lastUsedAt: Date | null }

/** Live connections: one per token family that still has an unrevoked, unexpired refresh token. */
export async function listConnections(now: Date = new Date()): Promise<Connection[]> {
  const db = await getDb();
  const [tokens, clients, users] = await Promise.all([
    db.select().from(schema.oauthTokens).orderBy(desc(schema.oauthTokens.createdAt)),
    db.select().from(schema.oauthClients),
    db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users),
  ]);
  const clientName = new Map(clients.map((c) => [c.clientId, c.clientName]));
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const byFamily = new Map<string, typeof tokens>();
  for (const t of tokens) byFamily.set(t.familyId, [...(byFamily.get(t.familyId) ?? []), t]);
  const out: Connection[] = [];
  for (const [familyId, rows] of byFamily) {
    const live = rows.filter((r) => !r.revokedAt && !r.rotatedAt && r.refreshExpiresAt.getTime() > now.getTime());
    if (live.length === 0) continue;
    const last = rows.map((r) => r.lastUsedAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const first = rows.reduce((m, r) => (r.createdAt < m ? r.createdAt : m), rows[0].createdAt);
    out.push({ familyId, clientId: live[0].clientId, clientName: clientName.get(live[0].clientId) ?? "Unknown app", userName: userName.get(live[0].userId) ?? "Someone", connectedAt: first, lastUsedAt: last });
  }
  return out;
}
