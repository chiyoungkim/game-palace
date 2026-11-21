import { vi } from "vitest";

/** A tiny in-memory copy of the server API with versions, for the sync engine to talk to. */
export function fakeServer() {
  const rows = new Map<string, { value: Record<string, unknown>; version: number }>();
  const calls: { method: string; key: string; body?: { value: unknown; expectedVersion?: number } }[] = [];
  const state = { down: false, status: 0 };
  const f = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const key = decodeURIComponent(String(url).split("/data/")[1]);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, key, body });
    if (state.down) throw new TypeError("network");
    if (state.status) return new Response(JSON.stringify({ message: "boom" }), { status: state.status });
    const cur = rows.get(key);
    if (method === "GET") return Response.json(cur ? { key, value: cur.value, version: cur.version } : { key, value: null, version: 0 });
    if (method === "DELETE") { rows.delete(key); return Response.json({ deleted: !!cur }); }
    if (body.expectedVersion !== undefined && (cur?.version ?? 0) !== body.expectedVersion) return Response.json({ error: "conflict", message: "stale", currentVersion: cur?.version ?? 0 }, { status: 409 });
    const version = (cur?.version ?? 0) + 1;
    rows.set(key, { value: body.value, version });
    return Response.json({ version });
  });
  return { rows, calls, state, f: f as unknown as typeof fetch };
}

