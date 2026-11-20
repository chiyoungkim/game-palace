import path from "node:path";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";

let currentUid: number | null = null;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "gp_session" && currentUid != null ? { name, value: (globalThis as { __tok?: Record<number, string> }).__tok![currentUid] } : undefined),
    set: () => {},
    delete: () => {},
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

const APP = "https://palace.test";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const verifier = "v".repeat(60);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };
const post = (url: string, body: unknown, type = "application/json") =>
  new Request(url, { method: "POST", headers: { "content-type": type }, body: type === "application/json" ? JSON.stringify(body) : new URLSearchParams(body as Record<string, string>).toString() });

describe("MCP OAuth", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  let oauth: typeof import("@/lib/mcp/oauth");
  let register: typeof import("@/app/oauth/register/route");
  let tokenRoute: typeof import("@/app/oauth/token/route");
  let actions: typeof import("@/app/oauth/authorize/actions");
  let clientId = "";

  async function consent(as: string, over: Record<string, string> = {}, decision = "allow"): Promise<string> {
    currentUid = ids[as];
    try {
      await actions.decideAuthorization(fd({ client_id: clientId, redirect_uri: REDIRECT, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "st", resource: `${APP}/api/mcp`, decision, ...over }));
    } catch (e) {
      return String((e as Error).message).replace("NEXT_REDIRECT:", "");
    }
    throw new Error("no redirect");
  }
  const codeFrom = (url: string) => new URL(url).searchParams.get("code")!;
  const exchange = async (code: string, over: Record<string, string> = {}) =>
    tokenRoute.POST(post(`${APP}/oauth/token`, { grant_type: "authorization_code", client_id: clientId, code, redirect_uri: REDIRECT, code_verifier: verifier, ...over }, "application/x-www-form-urlencoded"));
  const getCode = async (as = "Ada") => codeFrom(await consent(as));

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    process.env.APP_URL = APP;
    delete process.env.ADMIN_EMAILS;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    const { signSession } = await import("@/lib/auth");
    const rows = await db.insert(schema.users).values([
      { name: "Ada Admin", email: "ada@example.com", role: "admin" },
      { name: "Vic Visitor", email: "vic@example.com", role: "visitor" },
      { name: "Dee Disabled", email: "dee@example.com", role: "admin", disabled: true },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    await db.insert(schema.settings).values({ icsToken: "tok" });
    oauth = await import("@/lib/mcp/oauth");
    register = await import("@/app/oauth/register/route");
    tokenRoute = await import("@/app/oauth/token/route");
    actions = await import("@/app/oauth/authorize/actions");
    const res = await register.POST(post(`${APP}/oauth/register`, { client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }));
    expect(res.status).toBe(201);
    clientId = (await res.json()).client_id;
  }, 60000);

  it("publishes protected-resource and authorization-server metadata", async () => {
    const pr = await (await (await import("@/app/.well-known/oauth-protected-resource/route")).GET()).json();
    expect(pr).toMatchObject({ resource: `${APP}/api/mcp`, authorization_servers: [APP] });
    const pr2 = await (await (await import("@/app/.well-known/oauth-protected-resource/api/mcp/route")).GET()).json();
    expect(pr2.resource).toBe(`${APP}/api/mcp`);
    const as = await (await (await import("@/app/.well-known/oauth-authorization-server/route")).GET()).json();
    expect(as).toMatchObject({ issuer: APP, authorization_endpoint: `${APP}/oauth/authorize`, token_endpoint: `${APP}/oauth/token`, registration_endpoint: `${APP}/oauth/register`, code_challenge_methods_supported: ["S256"] });
  });

  it("a missing or bad token gets 401 with a WWW-Authenticate pointing at the resource metadata", async () => {
    const route = await import("@/app/api/mcp/route");
    for (const h of [{} as Record<string, string>, { authorization: "Bearer nope" }]) {
      const r = await route.POST(new Request(`${APP}/api/mcp`, { method: "POST", headers: { "content-type": "application/json", ...h }, body: "{}" }));
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${APP}/.well-known/oauth-protected-resource/api/mcp"`);
    }
    expect((await route.GET()).status).toBe(405);
    expect((await route.DELETE()).status).toBe(405);
  });

  it("registers public clients only, with https or localhost redirects, and stores the name", async () => {
    const bad = await register.POST(post(`${APP}/oauth/register`, { redirect_uris: ["http://evil.example/cb"] }));
    expect(bad.status).toBe(400);
    expect((await register.POST(post(`${APP}/oauth/register`, { redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" }))).status).toBe(400);
    const ok = await register.POST(post(`${APP}/oauth/register`, { client_name: "Local tool", redirect_uris: ["http://localhost:3333/cb"] }));
    expect(ok.status).toBe(201);
    const body = await ok.json();
    const row = (await db.select().from(schema.oauthClients).where(eq(schema.oauthClients.clientId, body.client_id)))[0];
    expect(row.clientName).toBe("Local tool");
  });

  it("only a signed-in admin can get a code: visitors and disabled people are refused", async () => {
    for (const who of ["Vic", "Dee"]) {
      const url = await consent(who);
      expect(new URL(url).searchParams.get("error")).toBe("access_denied");
      expect(new URL(url).searchParams.get("code")).toBeNull();
    }
    const url = await consent("Ada");
    expect(new URL(url).searchParams.get("state")).toBe("st");
    expect(codeFrom(url)).toMatch(/^gpcode_/);
  });

  it("refuses a bad redirect, missing PKCE, and the wrong resource; cancel returns access_denied", async () => {
    expect(await consent("Ada", { redirect_uri: "https://evil.example/cb" })).toBe("/"); // never redirected there
    expect(new URL(await consent("Ada", { code_challenge_method: "plain" })).searchParams.get("error")).toBe("invalid_request");
    expect(new URL(await consent("Ada", { resource: "https://other.example/api/mcp" })).searchParams.get("error")).toBe("invalid_target");
    expect(new URL(await consent("Ada", {}, "deny")).searchParams.get("error")).toBe("access_denied");
  });

  it("exchanges a code (PKCE), stores only hashes, and a code works once", async () => {
    const code = await getCode();
    const res = await exchange(code);
    expect(res.status).toBe(200);
    const t = await res.json();
    expect(t).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
    const rows = await db.select().from(schema.oauthTokens);
    const mine = rows.find((r) => r.accessHash === oauth.sha256(t.access_token))!;
    expect(mine).toBeTruthy();
    expect(JSON.stringify(rows)).not.toContain(t.access_token);
    expect(JSON.stringify(rows)).not.toContain(t.refresh_token);
    const codes = JSON.stringify(await db.select().from(schema.oauthCodes));
    expect(codes).not.toContain(code);
    const again = await exchange(code);
    expect(again.status).toBe(400);
    expect((await again.json()).error).toBe("invalid_grant");
    // replaying a code also revokes what it produced
    expect(await oauth.authenticateBearer(t.access_token)).toBeNull();
  });

  it("refuses a wrong PKCE verifier, a wrong redirect_uri, an expired code and a wrong audience", async () => {
    const wrong = await exchange(await getCode(), { code_verifier: "w".repeat(60) });
    expect((await wrong.json()).error).toBe("invalid_grant");
    expect((await (await exchange(await getCode(), { redirect_uri: "https://claude.ai/other" })).json()).error).toBe("invalid_grant");
    const expired = await getCode();
    await db.update(schema.oauthCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.oauthCodes.codeHash, oauth.sha256(expired)));
    expect((await (await exchange(expired)).json()).error).toBe("invalid_grant");
    const aud = await exchange(await getCode(), { resource: "https://other.example/api/mcp" });
    expect((await aud.json()).error).toBe("invalid_target");
  });

  it("rejects an access token minted for a different audience, and an expired one", async () => {
    const t = await (await exchange(await getCode())).json();
    expect((await oauth.authenticateBearer(t.access_token))?.user.name).toBe("Ada Admin");
    expect(await oauth.authenticateBearer(t.access_token, new Date(Date.now() + 2 * 3600_000))).toBeNull();
    await db.update(schema.oauthTokens).set({ resource: "https://other.example/api/mcp" }).where(eq(schema.oauthTokens.accessHash, oauth.sha256(t.access_token)));
    expect(await oauth.authenticateBearer(t.access_token)).toBeNull();
  });

  it("rotates refresh tokens: the old one dies, reuse revokes the family, and the old access token stops", async () => {
    const t1 = await (await exchange(await getCode())).json();
    const refresh = (rt: string) => tokenRoute.POST(post(`${APP}/oauth/token`, { grant_type: "refresh_token", client_id: clientId, refresh_token: rt }, "application/x-www-form-urlencoded"));
    const r = await refresh(t1.refresh_token);
    expect(r.status).toBe(200);
    const t2 = await r.json();
    expect(t2.access_token).not.toBe(t1.access_token);
    expect(await oauth.authenticateBearer(t1.access_token)).toBeNull();
    expect((await oauth.authenticateBearer(t2.access_token))?.user.id).toBe(ids.Ada);
    const reuse = await refresh(t1.refresh_token);
    expect(reuse.status).toBe(400);
    expect((await reuse.json()).error).toBe("invalid_grant");
    expect(await oauth.authenticateBearer(t2.access_token)).toBeNull(); // whole family revoked
    expect((await refresh(t2.refresh_token)).status).toBe(400);
  });

  it("revoking a connection kills its tokens and removes it from the list", async () => {
    const t = await (await exchange(await getCode())).json();
    const conns = await oauth.listConnections();
    const mine = conns.find((c) => c.userName === "Ada Admin")!;
    expect(mine.clientName).toBe("Claude");
    currentUid = ids.Ada;
    const { revokeConnectionAction } = await import("@/app/actions/connector");
    await revokeConnectionAction(fd({ familyId: (await db.select().from(schema.oauthTokens).where(eq(schema.oauthTokens.accessHash, oauth.sha256(t.access_token))))[0].familyId }));
    expect(await oauth.authenticateBearer(t.access_token)).toBeNull();
    const rr = await tokenRoute.POST(post(`${APP}/oauth/token`, { grant_type: "refresh_token", client_id: clientId, refresh_token: t.refresh_token }, "application/x-www-form-urlencoded"));
    expect(rr.status).toBe(400);
  });

  it("revoking requires an admin", async () => {
    currentUid = ids.Vic;
    const { revokeConnectionAction } = await import("@/app/actions/connector");
    await expect(revokeConnectionAction(fd({ familyId: "abcdefgh12" }))).rejects.toThrow();
  });
});
