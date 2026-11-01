import { describe, expect, it, vi } from "vitest";
import { SIGNUP_DAILY_LIMIT, newJoinCode, signupAllowed, type SignupMode } from "@/lib/signup";
import { completeSignIn, type AccountRecord, type GoogleClaims, type SignInDeps } from "@/lib/oauth";

function makeDeps(opts: { users?: AccountRecord[]; adminEmails?: string[]; claims?: GoogleClaims; exchangeFails?: boolean; mode?: SignupMode; joinCode?: string | null; recent?: number }) {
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
    signupPolicy: vi.fn(async () => ({ mode: opts.mode ?? "invite_only", joinCode: opts.joinCode ?? null })),
    createVisitor: vi.fn(async ({ email, name }) => {
      const u: AccountRecord = { id: nextId++, email, name, role: "visitor", disabled: false };
      users.push(u);
      return u;
    }),
    recentSignupCount: vi.fn(async () => opts.recent ?? 0),
    onSignupLimit: vi.fn(async () => {}),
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

describe("open sign-up modes", () => {
  const stranger = { email: "New.Person@example.com", email_verified: true, name: "Alex", picture: "http://img" };
  it("invite_only refuses an unknown email even with a join code", async () => {
    const deps = makeDeps({ claims: stranger, mode: "invite_only", joinCode: "abc" });
    expect(await completeSignIn({ ...input, joinCode: "abc" }, deps)).toEqual({ ok: false, reason: "not_invited" });
    expect(deps.createVisitor).not.toHaveBeenCalled();
  });
  it("join_link requires the correct code", async () => {
    const code = newJoinCode();
    for (const offered of [null, "", "wrong", code + "x", code.slice(1)]) {
      const deps = makeDeps({ claims: stranger, mode: "join_link", joinCode: code });
      expect(await completeSignIn({ ...input, joinCode: offered }, deps)).toEqual({ ok: false, reason: "not_invited" });
      expect(deps.users).toHaveLength(0);
    }
    const deps = makeDeps({ claims: stranger, mode: "join_link", joinCode: code });
    const res = await completeSignIn({ ...input, joinCode: code }, deps);
    expect(res).toMatchObject({ ok: true, created: true, signedUp: true, user: { role: "visitor", email: "new.person@example.com", disabled: false } });
    expect(deps.createVisitor).toHaveBeenCalledWith({ email: "new.person@example.com", name: "Alex", avatarUrl: "http://img" });
  });
  it("join_link with no code generated yet never lets anyone in", () => {
    expect(signupAllowed({ mode: "join_link", joinCode: null }, null)).toBe(false);
    expect(signupAllowed({ mode: "join_link", joinCode: null }, "")).toBe(false);
  });
  it("open creates a visitor with no code", async () => {
    const deps = makeDeps({ claims: stranger, mode: "open" });
    const res = await completeSignIn(input, deps);
    expect(res).toMatchObject({ ok: true, created: true, signedUp: true, user: { role: "visitor" } });
    expect(deps.createAdmin).not.toHaveBeenCalled();
  });
  it("never creates an admin through sign-up; ADMIN_EMAILS still bootstrap as admins", async () => {
    const deps = makeDeps({ claims: stranger, mode: "open" });
    expect((await completeSignIn(input, deps)) as { user: AccountRecord }).toMatchObject({ user: { role: "visitor" } });
    const boss = makeDeps({ adminEmails: ["boss@example.com"], claims: { email: "boss@example.com", email_verified: true }, mode: "open" });
    expect(await completeSignIn(input, boss)).toMatchObject({ ok: true, user: { role: "admin" } });
    expect(boss.createVisitor).not.toHaveBeenCalled();
  });
  it("a disabled user stays blocked in open mode, and an existing user is not re-created", async () => {
    const dis = makeDeps({ users: [visitor("new.person@example.com", { disabled: true })], claims: stranger, mode: "open" });
    expect(await completeSignIn(input, dis)).toEqual({ ok: false, reason: "disabled" });
    const ok = makeDeps({ users: [visitor("new.person@example.com")], claims: stranger, mode: "open" });
    expect(await completeSignIn(input, ok)).toMatchObject({ ok: true, created: false });
    expect(ok.createVisitor).not.toHaveBeenCalled();
  });
  it("unverified Google emails are still refused in open mode", async () => {
    const deps = makeDeps({ claims: { ...stranger, email_verified: false }, mode: "open" });
    expect(await completeSignIn(input, deps)).toEqual({ ok: false, reason: "unverified" });
    expect(deps.createVisitor).not.toHaveBeenCalled();
  });
  it("the daily cap refuses further sign-ups and alerts once per refusal", async () => {
    const deps = makeDeps({ claims: stranger, mode: "open", recent: SIGNUP_DAILY_LIMIT });
    expect(await completeSignIn(input, deps)).toEqual({ ok: false, reason: "signup_limit" });
    expect(deps.onSignupLimit).toHaveBeenCalledOnce();
    expect(deps.createVisitor).not.toHaveBeenCalled();
    const under = makeDeps({ claims: stranger, mode: "open", recent: SIGNUP_DAILY_LIMIT - 1 });
    expect(await completeSignIn(input, under)).toMatchObject({ ok: true });
  });
});
