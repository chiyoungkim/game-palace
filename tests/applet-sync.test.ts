import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import { AppletSync, CONFLICT_TEXT } from "@/lib/applets/sync";
import { bindStore } from "@/lib/applets/zustand";
import { fakeServer } from "./fake-applet-server";

describe("AppletSync engine", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const make = (srv: ReturnType<typeof fakeServer>) => new AppletSync("token-tracker", { fetchImpl: srv.f, debounceMs: 800, retryDelaysMs: [1000, 2000] });

  it("debounces: many quick saves become one PUT with the latest value", async () => {
    const srv = fakeServer(); const sync = make(srv);
    await sync.load("board");
    for (let i = 0; i < 10; i++) { sync.save("board", { n: i }); await vi.advanceTimersByTimeAsync(100); }
    expect(srv.calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(800);
    const puts = srv.calls.filter((c) => c.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0].body).toEqual({ value: { n: 9 }, expectedVersion: 0 });
    expect(sync.getState().status).toBe("saved");
  });

  it("status goes Saving… then Saved, and the version is carried to the next save", async () => {
    const srv = fakeServer(); const sync = make(srv);
    await sync.load("board");
    sync.save("board", { a: 1 });
    expect(sync.getState().status).toBe("saving");
    await vi.advanceTimersByTimeAsync(900);
    expect(sync.getState().status).toBe("saved");
    sync.save("board", { a: 2 }); await vi.advanceTimersByTimeAsync(900);
    expect(srv.calls.filter((c) => c.method === "PUT").map((c) => c.body?.expectedVersion)).toEqual([0, 1]);
  });

  it("offline: shows Offline, keeps retrying, a newer edit does not cancel the retry, and recovers with the newest value", async () => {
    const srv = fakeServer(); const sync = make(srv);
    await sync.load("board");
    srv.state.down = true;
    sync.save("board", { v: 1 }); await vi.advanceTimersByTimeAsync(900);
    expect(sync.getState().status).toBe("offline");
    sync.save("board", { v: 2 }); // edit while offline
    await vi.advanceTimersByTimeAsync(1100);
    expect(sync.getState().status).toBe("offline");
    srv.state.down = false;
    await vi.advanceTimersByTimeAsync(2100);
    expect(sync.getState().status).toBe("saved");
    expect(srv.rows.get("board")?.value).toEqual({ v: 2 });
  });

  it("5xx and 429 are retried like being offline; other 4xx show the error and stop", async () => {
    const srv = fakeServer(); const sync = make(srv);
    await sync.load("board");
    srv.state.status = 503;
    sync.save("board", { v: 1 }); await vi.advanceTimersByTimeAsync(900);
    expect(sync.getState().status).toBe("offline");
    srv.state.status = 0; await vi.advanceTimersByTimeAsync(1100);
    expect(sync.getState().status).toBe("saved");
    srv.state.status = 413;
    sync.save("board", { v: 2 }); await vi.advanceTimersByTimeAsync(900);
    expect(sync.getState()).toMatchObject({ status: "error", message: "boom" });
    const n = srv.calls.length; await vi.advanceTimersByTimeAsync(20000);
    expect(srv.calls.length).toBe(n);
  });

  it("conflict: a stale save is held, status says Updated on another device; Reload takes the server copy", async () => {
    const srv = fakeServer();
    const a = make(srv), b = make(srv);
    await a.load("board"); await b.load("board");
    a.save("board", { who: "A" }); await vi.advanceTimersByTimeAsync(900);
    b.save("board", { who: "B" }); await vi.advanceTimersByTimeAsync(900);
    expect(b.getState()).toMatchObject({ status: "conflict", message: CONFLICT_TEXT, conflicts: ["board"] });
    expect(srv.rows.get("board")?.value).toEqual({ who: "A" }); // not overwritten
    const reloaded = vi.fn(); b.onReload("board", reloaded);
    await b.resolve("board", "reload");
    expect(reloaded).toHaveBeenCalledWith({ value: { who: "A" }, version: 1 });
    expect(b.getState().status).not.toBe("conflict");
    b.save("board", { who: "B2" }); await vi.advanceTimersByTimeAsync(900);
    expect(srv.rows.get("board")?.value).toEqual({ who: "B2" });
  });

  it("conflict: Keep mine overwrites with the local edit", async () => {
    const srv = fakeServer(); const a = make(srv), b = make(srv);
    await a.load("board"); await b.load("board");
    a.save("board", { who: "A" }); await vi.advanceTimersByTimeAsync(900);
    b.save("board", { who: "B" }); await vi.advanceTimersByTimeAsync(900);
    await b.resolve("board", "keep");
    expect(srv.rows.get("board")).toMatchObject({ value: { who: "B" }, version: 2 });
    expect(b.getState().status).toBe("saved");
  });

  it("while in conflict further edits are held (nothing is sent) until resolved", async () => {
    const srv = fakeServer(); const a = make(srv), b = make(srv);
    await a.load("board"); await b.load("board");
    a.save("board", { x: 1 }); await vi.advanceTimersByTimeAsync(900);
    b.save("board", { x: 2 }); await vi.advanceTimersByTimeAsync(900);
    const puts = srv.calls.filter((c) => c.method === "PUT").length;
    b.save("board", { x: 3 }); await vi.advanceTimersByTimeAsync(5000);
    expect(srv.calls.filter((c) => c.method === "PUT")).toHaveLength(puts);
    await b.resolve("board", "keep");
    expect(srv.rows.get("board")?.value).toEqual({ x: 3 });
  });

  it("deleteKey removes it on the server and drops pending edits", async () => {
    const srv = fakeServer(); const sync = make(srv);
    await sync.load("b"); sync.save("b", { a: 1 }); await vi.advanceTimersByTimeAsync(900);
    sync.save("b", { a: 2 });
    await sync.deleteKey("b");
    await vi.advanceTimersByTimeAsync(5000);
    expect(srv.rows.has("b")).toBe(false);
  });

  it("nothing is kept in the browser: no localStorage use", async () => {
    const g = globalThis as unknown as { localStorage?: Storage };
    const spy = vi.fn();
    Object.defineProperty(g, "localStorage", { value: { setItem: spy, getItem: spy }, configurable: true });
    const srv = fakeServer(); const sync = make(srv);
    await sync.load("board"); sync.save("board", { a: 1 }); await vi.advanceTimersByTimeAsync(900);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("zustand adapter (bindStore)", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  interface S { items: string[]; ui: number }
  const cfg = { select: (s: S) => ({ items: s.items }) as Record<string, unknown>, apply: (v: Record<string, unknown> | null): Partial<S> => ({ items: (v?.items as string[] | undefined) ?? [] }) };

  it("round trip: saves changes, a fresh store loads them back", async () => {
    const srv = fakeServer();
    const sync = new AppletSync("token-tracker", { fetchImpl: srv.f });
    const s1 = createStore<S>(() => ({ items: [], ui: 0 }));
    const b1 = bindStore(sync, "list", s1, cfg); await b1.ready;
    s1.setState({ items: ["a", "b"] });
    await vi.advanceTimersByTimeAsync(900);
    expect(srv.rows.get("list")?.value).toEqual({ items: ["a", "b"] });
    const sync2 = new AppletSync("token-tracker", { fetchImpl: srv.f });
    const s2 = createStore<S>(() => ({ items: [], ui: 0 }));
    await bindStore(sync2, "list", s2, cfg).ready;
    expect(s2.getState().items).toEqual(["a", "b"]);
  });

  it("does not save defaults before the first load finishes, and ignores unselected (UI) state", async () => {
    const srv = fakeServer();
    srv.rows.set("list", { value: { items: ["saved"] }, version: 3 });
    const sync = new AppletSync("token-tracker", { fetchImpl: srv.f });
    const s = createStore<S>(() => ({ items: [], ui: 0 }));
    const b = bindStore(sync, "list", s, cfg);
    s.setState({ ui: 1 }); // before hydration
    await b.ready;
    expect(s.getState().items).toEqual(["saved"]);
    s.setState({ ui: 2 }); // selection-like UI state
    await vi.advanceTimersByTimeAsync(2000);
    expect(srv.calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    expect(srv.rows.get("list")?.value).toEqual({ items: ["saved"] });
  });

  it("Reload after a conflict puts the server's copy into the store without re-saving it", async () => {
    const srv = fakeServer();
    const sA = new AppletSync("token-tracker", { fetchImpl: srv.f }), sB = new AppletSync("token-tracker", { fetchImpl: srv.f });
    const a = createStore<S>(() => ({ items: [], ui: 0 })), b = createStore<S>(() => ({ items: [], ui: 0 }));
    await bindStore(sA, "list", a, cfg).ready; await bindStore(sB, "list", b, cfg).ready;
    a.setState({ items: ["from A"] }); await vi.advanceTimersByTimeAsync(900);
    b.setState({ items: ["from B"] }); await vi.advanceTimersByTimeAsync(900);
    expect(sB.getState().status).toBe("conflict");
    await sB.resolve("list", "reload");
    expect(b.getState().items).toEqual(["from A"]);
    const puts = srv.calls.filter((c) => c.method === "PUT").length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(srv.calls.filter((c) => c.method === "PUT").length).toBe(puts);
  });

  it("unbind stops saving", async () => {
    const srv = fakeServer(); const sync = new AppletSync("token-tracker", { fetchImpl: srv.f });
    const s = createStore<S>(() => ({ items: [], ui: 0 })); const b = bindStore(sync, "list", s, cfg); await b.ready;
    b.unbind(); s.setState({ items: ["x"] }); await vi.advanceTimersByTimeAsync(2000);
    expect(srv.rows.has("list")).toBe(false);
  });
});
