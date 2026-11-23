import { describe, expect, it } from "vitest";
import { createHttpClient, GoogleApiError } from "@/lib/gcal-client";
import type { GEvent } from "@/lib/gcal-map";

/** A tiny model of Google's events endpoint: ids are kept forever, a deleted id answers 409 on insert, 410 on PUT, and PATCH brings it back. */
function fakeGoogle() {
  const live = new Map<string, GEvent>();
  const tombstones = new Set<string>();
  const calls: { method: string; id: string | null }[] = [];
  const faults: { status: number; reason: string; times: number; on?: string }[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const err = (status: number, reason: string, message = reason) => json(status, { error: { code: status, message, errors: [{ reason }] } });
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    const m = /\/events\/([^/?]+)$/.exec(u.pathname);
    const id = m ? decodeURIComponent(m[1]) : null;
    calls.push({ method, id: id ?? (init?.body ? (JSON.parse(String(init.body)) as GEvent).id : null) });
    const f = faults.find((x) => x.times > 0 && (!x.on || x.on === method));
    if (f) { f.times--; return err(f.status, f.reason); }
    const body = init?.body ? (JSON.parse(String(init.body)) as GEvent) : null;
    if (method === "POST" && !id) {
      if (live.has(body!.id) || tombstones.has(body!.id)) return err(409, "duplicate", "The requested identifier already exists.");
      live.set(body!.id, body!);
      return json(200, body);
    }
    if (method === "PUT" && id) {
      if (!live.has(id)) return tombstones.has(id) ? err(410, "deleted", "Resource has been deleted") : err(404, "notFound", "Not Found");
      live.set(id, { ...body!, id });
      return json(200, live.get(id));
    }
    if (method === "PATCH" && id) {
      if (!live.has(id) && !tombstones.has(id)) return err(404, "notFound", "Not Found");
      tombstones.delete(id);
      live.set(id, { ...(live.get(id) ?? { id }), ...body!, id } as GEvent);
      return json(200, live.get(id));
    }
    if (method === "DELETE" && id) {
      if (!live.delete(id)) return err(410, "deleted", "Resource has been deleted");
      tombstones.add(id);
      return new Response(null, { status: 204 });
    }
    return err(400, "badRequest");
  }) as typeof fetch;
  return { live, tombstones, calls, faults, fetchImpl, writes: () => calls.filter((c) => c.method !== "GET").length };
}

const ev = (id: string, summary = "Thing"): GEvent => ({ id, summary, start: { dateTime: "2026-12-01T10:00:00Z" }, end: { dateTime: "2026-12-01T11:00:00Z" } }) as GEvent;
const mk = (g: ReturnType<typeof fakeGoogle>, sleeps: number[] = []) => createHttpClient("rt", { fetchImpl: g.fetchImpl, getToken: async () => "tok", sleep: async (ms) => { sleeps.push(ms); } });

describe("Google Calendar HTTP client: inserting an id Google already knows", () => {
  it("a fresh id is a single POST", async () => {
    const g = fakeGoogle();
    await mk(g).upsertEvent("cal", ev("aaaaa"));
    expect(g.calls.map((c) => c.method)).toEqual(["POST"]);
    expect(g.live.has("aaaaa")).toBe(true);
  });

  it("409 on insert -> the same id is updated in place (PUT), no error, no duplicate", async () => {
    const g = fakeGoogle();
    g.live.set("aaaaa", ev("aaaaa", "Old title"));
    const out = await mk(g).upsertEvent("cal", ev("aaaaa", "New title"));
    expect(g.calls.map((c) => c.method)).toEqual(["POST", "PUT"]);
    expect(out.summary).toBe("New title");
    expect(g.live.size).toBe(1);
    expect(g.live.get("aaaaa")!.summary).toBe("New title");
  });

  it("an id deleted in Google (kept as a tombstone) is resurrected: PUT says 410, PATCH status=confirmed brings it back", async () => {
    const g = fakeGoogle();
    g.tombstones.add("gone1");
    const out = await mk(g).upsertEvent("cal", ev("gone1", "Back again"));
    expect(g.calls.map((c) => c.method)).toEqual(["POST", "PUT", "PATCH"]);
    expect(out.status).toBe("confirmed");
    expect(g.live.get("gone1")!.summary).toBe("Back again");
    expect(g.tombstones.has("gone1")).toBe(false);
  });

  it("when PUT and PATCH both say the id is gone, it is inserted once more", async () => {
    const g = fakeGoogle();
    g.live.set("flaky", ev("flaky"));
    g.faults.push({ status: 404, reason: "notFound", times: 2, on: "PUT" }, { status: 410, reason: "deleted", times: 1, on: "PATCH" });
    // POST 409 (exists), PUT 404 (fault), PATCH 410 (fault), then the final POST also answers 409 -> a real error, not an endless loop
    await expect(mk(g).upsertEvent("cal", ev("flaky"))).rejects.toMatchObject({ status: 409, reason: "duplicate" });
    expect(g.calls.map((c) => c.method)).toEqual(["POST", "PUT", "PATCH", "POST"]);
  });

  it("repeating the same upsert keeps changing nothing in Google's state", async () => {
    const g = fakeGoogle();
    const c = mk(g);
    await c.upsertEvent("cal", ev("same1"));
    await c.upsertEvent("cal", ev("same1"));
    await c.upsertEvent("cal", ev("same1"));
    expect(g.live.size).toBe(1);
    expect(g.live.get("same1")).toMatchObject({ id: "same1", status: "confirmed" });
  });
});

describe("Google Calendar HTTP client: errors carry status and reason", () => {
  it("a real failure becomes a GoogleApiError with the code and Google's reason", async () => {
    const g = fakeGoogle();
    g.faults.push({ status: 403, reason: "forbiddenForServiceAccounts", times: 1 });
    const e = await mk(g).upsertEvent("cal", ev("x1")).catch((x) => x);
    expect(e).toBeInstanceOf(GoogleApiError);
    expect(e).toMatchObject({ status: 403, reason: "forbiddenForServiceAccounts", method: "POST" });
    expect(e.message).toContain("(403 forbiddenForServiceAccounts)");
  });
  it("rate limits and 5xx are retried with a wait, then succeed", async () => {
    const g = fakeGoogle();
    g.faults.push({ status: 403, reason: "rateLimitExceeded", times: 1 }, { status: 503, reason: "backendError", times: 1 });
    const sleeps: number[] = [];
    await mk(g, sleeps).upsertEvent("cal", ev("r1"));
    expect(sleeps).toEqual([400, 800]);
    expect(g.live.has("r1")).toBe(true);
  });
  it("gives up after the retries and reports the last status", async () => {
    const g = fakeGoogle();
    g.faults.push({ status: 429, reason: "rateLimitExceeded", times: 10 });
    const e = await mk(g).upsertEvent("cal", ev("r2")).catch((x) => x);
    expect(e).toMatchObject({ status: 429, reason: "rateLimitExceeded" });
    expect(g.calls).toHaveLength(3);
  });
  it("deleting an id that is already gone is not an error", async () => {
    const g = fakeGoogle();
    await expect(mk(g).deleteEvent("cal", "never-existed")).resolves.toBeUndefined();
  });
});
