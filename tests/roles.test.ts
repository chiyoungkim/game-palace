import { describe, expect, it } from "vitest";
import { checkUserChange, effectiveAccount, parseAdminEmails, type AccountLike } from "@/lib/roles";
import { devLoginEnabled, signSession, verifySession } from "@/lib/auth";

const u = (id: number, email: string, role: "admin" | "visitor" = "visitor", disabled = false): AccountLike => ({ id, email, role, disabled });

describe("roles", () => {
  it("parses ADMIN_EMAILS", () => {
    expect(parseAdminEmails(" A@x.com, b@y.com ,,")).toEqual(["a@x.com", "b@y.com"]);
    expect(parseAdminEmails(undefined)).toEqual([]);
  });
  it("effectiveAccount: disabled means no access; ADMIN_EMAILS always enabled admin", () => {
    expect(effectiveAccount(u(1, "a@x.com", "visitor", true), [])).toBeNull();
    expect(effectiveAccount(null, [])).toBeNull();
    expect(effectiveAccount(u(1, "a@x.com", "visitor", true), ["a@x.com"])).toMatchObject({ role: "admin", disabled: false });
    expect(effectiveAccount(u(1, "a@x.com", "visitor"), [])?.role).toBe("visitor");
  });
  it("refuses demoting or disabling the last admin", () => {
    const users = [u(1, "a@x.com", "admin"), u(2, "b@x.com")];
    expect(checkUserChange(users, 1, { role: "visitor" }, [])).toMatchObject({ ok: false });
    expect(checkUserChange(users, 1, { disabled: true }, [])).toMatchObject({ ok: false });
    expect(checkUserChange(users, 1, { remove: true }, [])).toMatchObject({ ok: false });
  });
  it("allows demoting an admin when another enabled admin exists, but a disabled admin does not count", () => {
    const two = [u(1, "a@x.com", "admin"), u(2, "b@x.com", "admin")];
    expect(checkUserChange(two, 1, { role: "visitor" }, [])).toEqual({ ok: true });
    const oneDisabled = [u(1, "a@x.com", "admin"), u(2, "b@x.com", "admin", true)];
    expect(checkUserChange(oneDisabled, 1, { role: "visitor" }, [])).toMatchObject({ ok: false });
  });
  it("refuses changing ADMIN_EMAILS accounts even if other admins exist", () => {
    const users = [u(1, "boss@x.com", "admin"), u(2, "b@x.com", "admin")];
    expect(checkUserChange(users, 1, { role: "visitor" }, ["boss@x.com"])).toMatchObject({ ok: false });
    expect(checkUserChange(users, 1, { disabled: true }, ["boss@x.com"])).toMatchObject({ ok: false });
    expect(checkUserChange(users, 1, { remove: true }, ["boss@x.com"])).toMatchObject({ ok: false });
  });
  it("allows promoting and enabling", () => {
    const users = [u(1, "a@x.com", "admin"), u(2, "b@x.com", "visitor", true)];
    expect(checkUserChange(users, 2, { role: "admin" }, [])).toEqual({ ok: true });
    expect(checkUserChange(users, 2, { disabled: false }, [])).toEqual({ ok: true });
  });
});

describe("session + dev login", () => {
  it("session cookie carries only the user id and round-trips", async () => {
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    const token = await signSession(42);
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    expect(Object.keys(payload).sort()).toEqual(["exp", "iat", "uid"]);
    expect(await verifySession(token)).toEqual({ uid: 42 });
    expect(await verifySession(token + "x")).toBeNull();
    expect(await verifySession(undefined)).toBeNull();
  });
  it("dev login requires DEV_LOGIN=1 and is impossible on Vercel", () => {
    expect(devLoginEnabled({})).toBe(false);
    expect(devLoginEnabled({ DEV_LOGIN: "1" })).toBe(true);
    expect(devLoginEnabled({ DEV_LOGIN: "true" })).toBe(false);
    expect(devLoginEnabled({ DEV_LOGIN: "1", VERCEL: "1" })).toBe(false);
    expect(devLoginEnabled({ DEV_LOGIN: "1", VERCEL_ENV: "production" })).toBe(false);
    expect(devLoginEnabled({ DEV_LOGIN: "1", VERCEL_URL: "x.vercel.app" })).toBe(false);
  });
});
