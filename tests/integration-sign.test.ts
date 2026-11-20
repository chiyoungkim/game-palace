import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ReplayCache, SIGNATURE_HEADER, parseSignature, signRequest, signRequestUnique, signatureValid, verifyRequest } from "@/lib/integration/sign";
import { selfCheck } from "@/lib/integration/config";

const SECRET = "s".repeat(40);
const NOW = new Date("2026-11-20T12:00:00Z");
const T = Math.floor(NOW.getTime() / 1000);
const req = (method: string, pathWithQuery: string, header: string | null, body?: string) =>
  new Request(`https://palace.test${pathWithQuery}`, { method, headers: { ...(header ? { [SIGNATURE_HEADER]: header } : {}), "content-type": "application/json" }, body });

describe("integration signing (contract format)", () => {
  it("matches the contract: t=<unix>,v1=<hex HMAC-SHA256 over t.METHOD.pathWithQuery.sha256hex(body)>", () => {
    const body = '{"a":1}';
    const header = signRequest({ secret: SECRET, method: "post", pathWithQuery: "/api/x?y=1", body, now: NOW });
    const expected = createHmac("sha256", SECRET).update(`${T}.POST./api/x?y=1.${createHash("sha256").update(body).digest("hex")}`).digest("hex");
    expect(header).toBe(`t=${T},v1=${expected}`);
    // no body: the hash of the empty string
    const empty = signRequest({ secret: SECRET, method: "GET", pathWithQuery: "/p", now: NOW });
    expect(empty).toBe(`t=${T},v1=${createHmac("sha256", SECRET).update(`${T}.GET./p.${createHash("sha256").update("").digest("hex")}`).digest("hex")}`);
  });

  it("accepts a good signature, rejects any tampering with method, path, query, body or secret", () => {
    const body = '{"gpUserId":"1"}';
    const header = signRequest({ secret: SECRET, method: "POST", pathWithQuery: "/a?b=1", body, now: NOW });
    const ok = (o: Partial<Parameters<typeof signatureValid>[0]> = {}) => signatureValid({ secret: SECRET, header, method: "POST", pathWithQuery: "/a?b=1", rawBody: body, now: NOW, ...o }).ok;
    expect(ok()).toBe(true);
    expect(ok({ method: "GET" })).toBe(false);
    expect(ok({ pathWithQuery: "/a?b=2" })).toBe(false);
    expect(ok({ pathWithQuery: "/a" })).toBe(false);
    expect(ok({ rawBody: body + " " })).toBe(false);
    expect(ok({ secret: "t".repeat(40) })).toBe(false);
    expect(ok({ header: header.replace(/.$/, (c) => (c === "0" ? "1" : "0")) })).toBe(false);
    expect(ok({ header: header.replace(`t=${T}`, `t=${T + 1}`) })).toBe(false); // changing the time invalidates the MAC too
  });

  it("enforces the 300 second window both ways", () => {
    const at = (offset: number) => signRequest({ secret: SECRET, method: "GET", pathWithQuery: "/p", now: new Date(NOW.getTime() + offset * 1000) });
    const check = (header: string) => signatureValid({ secret: SECRET, header, method: "GET", pathWithQuery: "/p", rawBody: "", now: NOW }).ok;
    expect(check(at(-299))).toBe(true);
    expect(check(at(299))).toBe(true);
    expect(check(at(-301))).toBe(false);
    expect(check(at(301))).toBe(false);
  });

  it("rejects malformed headers", () => {
    for (const h of [null, "", "garbage", "t=abc,v1=00", `t=${T}`, `t=${T},v1=xyz`, `v1=${"a".repeat(64)}`]) {
      expect(parseSignature(h as string | null) && signatureValid({ secret: SECRET, header: h, method: "GET", pathWithQuery: "/p", rawBody: "", now: NOW }).ok).toBeFalsy();
    }
  });

  it("verifyRequest reads the body and path from the Request, and refuses a replay of the same pair", async () => {
    const cache = new ReplayCache();
    const body = '{"x":1}';
    const header = signRequest({ secret: SECRET, method: "POST", pathWithQuery: "/api/p?q=1", body, now: NOW });
    expect((await verifyRequest(req("POST", "/api/p?q=1", header, body), { secret: SECRET, now: NOW, cache })).ok).toBe(true);
    expect((await verifyRequest(req("POST", "/api/p?q=1", header, body), { secret: SECRET, now: NOW, cache })).ok).toBe(false); // replay
    expect((await verifyRequest(req("POST", "/api/p?q=2", header, body), { secret: SECRET, now: NOW, cache: new ReplayCache() })).ok).toBe(false); // tampered query
  });

  it("forgets replay entries after 10 minutes (the 300 s window has long closed by then)", () => {
    const c = new ReplayCache();
    expect(c.remember("k", 0)).toBe(true);
    expect(c.remember("k", 9 * 60_000)).toBe(false);
    expect(c.remember("k", 10 * 60_000 + 1)).toBe(true);
  });

  it("outgoing identical requests in the same second never repeat a signature (so Tally never sees a replay)", () => {
    const a = signRequestUnique({ secret: SECRET, method: "POST", pathWithQuery: "/unique", body: "{}", now: NOW });
    const b = signRequestUnique({ secret: SECRET, method: "POST", pathWithQuery: "/unique", body: "{}", now: NOW });
    const c = signRequestUnique({ secret: SECRET, method: "POST", pathWithQuery: "/unique", body: "{\"x\":1}", now: NOW }); // different body: unchanged
    expect(a).not.toBe(b);
    expect(parseSignature(b)!.t).toBe(parseSignature(a)!.t + 1);
    expect(parseSignature(c)!.t).toBe(parseSignature(a)!.t);
    expect(signatureValid({ secret: SECRET, header: b, method: "POST", pathWithQuery: "/unique", rawBody: "{}", now: new Date(NOW.getTime() + 1000) }).ok).toBe(true);
  });

  it("self-check flags a missing or short secret and passes a good one", () => {
    const keep = { s: process.env.TALLY_LINK_SECRET, u: process.env.TALLY_BASE_URL };
    delete process.env.TALLY_LINK_SECRET;
    expect(selfCheck()).toMatchObject({ ok: false, secretSet: false });
    process.env.TALLY_LINK_SECRET = "short";
    expect(selfCheck().problems.join(" ")).toMatch(/short/);
    process.env.TALLY_LINK_SECRET = SECRET;
    process.env.TALLY_BASE_URL = "http://tally.example";
    expect(selfCheck().problems.join(" ")).toMatch(/https/);
    process.env.TALLY_BASE_URL = "https://tally.example/";
    expect(selfCheck()).toMatchObject({ ok: true, baseUrl: "https://tally.example" });
    if (keep.s === undefined) delete process.env.TALLY_LINK_SECRET; else process.env.TALLY_LINK_SECRET = keep.s;
    if (keep.u === undefined) delete process.env.TALLY_BASE_URL; else process.env.TALLY_BASE_URL = keep.u;
  });
});
