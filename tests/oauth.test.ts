import { describe, expect, it, vi } from "vitest";
import { completeSignIn, type AccountRecord, type GoogleClaims, type SignInDeps } from "@/lib/oauth";

function makeDeps(opts: { users?: AccountRecord[]; adminEmails?: string[]; claims?: GoogleClaims; exchangeFails?: boolean }) {
  const users: AccountRecord[] = opts.users ? opts.users.map((u) => ({ ...u })) : [];
  let nextId = 100;
  const deps: SignInDeps & { users: AccountRecord[] } = {
    users,
    adminEmails: opts.adminEmails ?? [],
    exchangeCode: vi.fn(async () => {
      if (opts.exchangeFails) throw new Error("bad code");
      return opts.claims ?? { email: "x@example.com", email_verified: true, name: "X" };
    }),
    findUserByEmail: vi.fn(async (email) => users.find((u) => u.email === email) ?? null),
    createAdmin: vi.fn(async ({ email, name }) => {
      const u: AccountRecord = { id: nextId++, email, name, role: "admin", disabled: false };
      users.push(u);
      return u;
    }),
    recordLogin: vi.fn(async (id, { forceAdmin }) => {
      const u = users.find((x) => x.id === id)!;
      if (forceAdmin) {
        u.role = "admin";
        u.disabled = false;
      }
      return u;
    }),
  };
  return deps;
}
const input = { code: "c", state: "s", expectedState: "s", codeVerifier: "v" };
const visitor = (email: string, extra: Partial<AccountRecord> = {}): AccountRecord => ({ id: 1, name: "V", email, role: "visitor", disabled: false, ...extra });

describe("completeSignIn (Google callback logic)", () => {
  it("signs in an invited user (case-insensitive email) and passes the PKCE verifier", async () => {
    const deps = makeDeps({ users: [visitor("alex@example.com")], claims: { email: "Alex@Example.com", email_verified: true } });
    const res = await completeSignIn(input, deps);
    expect(res).toMatchObject({ ok: true, created: false, user: { id: 1 } });
    expect(deps.exchangeCode).toHaveBeenCalledWith("c", "v");
    expect(deps.recordLogin).toHaveBeenCalledOnce();
    expect(deps.createAdmin).not.toHaveBeenCalled();
  });

  it("refuses an unknown email and never creates an account", async () => {
    const deps = makeDeps({ claims: { email: "stranger@example.com", email_verified: true } });
    expect(await completeSignIn(input, deps)).toEqual({ ok: false, reason: "not_invited" });
    expect(deps.users).toHaveLength(0);
    expect(deps.createAdmin).not.toHaveBeenCalled();
  });

  it("refuses an unverified Google email, even if invited", async () => {
    const deps = makeDeps({ users: [visitor("alex@example.com")], claims: { email: "alex@example.com", email_verified: false } });
    expect(await completeSignIn(input, deps)).toEqual({ ok: false, reason: "unverified" });
    expect(deps.recordLogin).not.toHaveBeenCalled();
  });

  it("refuses when email_verified is missing or there is no email", async () => {
    expect(await completeSignIn(input, makeDeps({ claims: { email: "a@b.com" } }))).toEqual({ ok: false, reason: "unverified" });
    expect(await completeSignIn(input, makeDeps({ claims: { email_verified: true } }))).toEqual({ ok: false, reason: "unverified" });
  });

  it("refuses a disabled user", async () => {
    const deps = makeDeps({ users: [visitor("alex@example.com", { disabled: true })], claims: { email: "alex@example.com", email_verified: true } });
    expect(await completeSignIn(input, deps)).toEqual({ ok: false, reason: "disabled" });
  });

  it("ADMIN_EMAILS bootstrap: creates a missing admin on first sign-in", async () => {
    const deps = makeDeps({ adminEmails: ["boss@example.com"], claims: { email: "BOSS@example.com", email_verified: true, name: "The Boss", picture: "http://img" } });
    const res = await completeSignIn(input, deps);
    expect(res).toMatchObject({ ok: true, created: true, user: { role: "admin", email: "boss@example.com", name: "The Boss" } });
    expect(deps.users).toHaveLength(1);
  });

  it("ADMIN_EMAILS bootstrap does not apply to unverified emails", async () => {
    const deps = makeDeps({ adminEmails: ["boss@example.com"], claims: { email: "boss@example.com", email_verified: false } });
    expect(await completeSignIn(input, deps)).toEqual({ ok: false, reason: "unverified" });
    expect(deps.users).toHaveLength(0);
  });

  it("ADMIN_EMAILS accounts are forced back to enabled admin (no lockout)", async () => {
    const deps = makeDeps({
      adminEmails: ["boss@example.com"],
      users: [visitor("boss@example.com", { disabled: true })],
      claims: { email: "boss@example.com", email_verified: true },
    });
    const res = await completeSignIn(input, deps);
    expect(res).toMatchObject({ ok: true, user: { role: "admin", disabled: false } });
  });

  it("rejects a mismatched or missing state (CSRF) before exchanging the code", async () => {
    const deps = makeDeps({ users: [visitor("x@example.com")] });
    expect(await completeSignIn({ ...input, state: "evil" }, deps)).toEqual({ ok: false, reason: "bad_state" });
    expect(await completeSignIn({ ...input, expectedState: null }, deps)).toEqual({ ok: false, reason: "bad_state" });
    expect(await completeSignIn({ ...input, codeVerifier: null }, deps)).toEqual({ ok: false, reason: "bad_state" });
    expect(deps.exchangeCode).not.toHaveBeenCalled();
  });

  it("reports a failed token exchange", async () => {
    expect(await completeSignIn(input, makeDeps({ exchangeFails: true }))).toEqual({ ok: false, reason: "exchange_failed" });
  });
});
