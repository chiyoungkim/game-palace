import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppletSync, type Json } from "@/lib/applets/sync";
import { keyFor } from "@/applets/token-tracker/model/boards";
import { connectTracker, createTrackerStore, type Persistence } from "@/applets/token-tracker/store/tracker";
import { fakeServer } from "./fake-applet-server";

const soldier = { name: "Soldier", power: 1, toughness: 1, colors: ["W" as const] };

describe("Token Tracker store + server", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function session(srv: ReturnType<typeof fakeServer>) {
    const sync = new AppletSync("token-tracker", { fetchImpl: srv.f });
    const store = createTrackerStore({ writeBoard: (id, b) => sync.save(keyFor(id), b as unknown as Json), dropBoard: (id) => { void sync.deleteKey(keyFor(id)); } } as Persistence);
    const off = connectTracker(sync, store);
    return { sync, store, off };
  }
  const settle = async (ms = 1000) => { await vi.advanceTimersByTimeAsync(ms); };
  const boot = async (srv: ReturnType<typeof fakeServer>) => { const s = session(srv); await settle(50); expect(s.store.getState().ready).toBe(true); await settle(50); expect(s.store.getState().boardReady).toBe(true); return s; };

  it("starts with an empty Main board and nothing saved until something changes", async () => {
    const srv = fakeServer(); const s = await boot(srv);
    expect(s.store.getState().boards).toEqual({ boards: [{ id: "main", name: "Main" }], activeId: "main" });
    await settle(3000);
    expect(srv.calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    s.off();
  });

  it("COUNTERS PERSIST: tokens, counters, tapped state survive a reload (a new session reads them from the server)", async () => {
    const srv = fakeServer(); const a = await boot(srv);
    a.store.getState().add(soldier, 3);
    const [first] = a.store.getState().board.tokens;
    a.store.getState().counter([first.id], "+1/+1", 2);
    a.store.getState().counter([first.id], "charge", 3);
    a.store.getState().tap([first.id], true);
    a.store.getState().addAttachment([first.id], { name: "Sword", effect: "+1/+1" });
    await settle();
    a.off();
    const b = await boot(srv);
    const t = b.store.getState().board.tokens;
    expect(t).toHaveLength(3);
    expect(t[0]).toMatchObject({ id: first.id, net: 2, isTapped: true });
    expect(t[0].counters).toEqual([{ type: "charge", count: 3, icon: "🔋" }]);
    expect(t[0].attachments).toHaveLength(1);
    expect(srv.rows.get("board")?.version).toBeGreaterThanOrEqual(1);
    b.off();
  });

  it("selection is UI only: never saved and never restored", async () => {
    const srv = fakeServer(); const a = await boot(srv);
    a.store.getState().add(soldier, 2);
    await settle();
    const puts = srv.calls.filter((c) => c.method === "PUT").length;
    a.store.getState().select(a.store.getState().board.tokens.map((t) => t.id));
    await settle(3000);
    expect(srv.calls.filter((c) => c.method === "PUT")).toHaveLength(puts);
    expect(JSON.stringify([...srv.rows.values()])).not.toContain("selection");
    a.off();
    const b = await boot(srv);
    expect(b.store.getState().selection).toEqual([]);
    b.off();
  });

  it("settings, counter types and templates are saved under their own keys", async () => {
    const srv = fakeServer(); const a = await boot(srv);
    a.store.getState().updateSettings({ cardSize: "large", minStackSize: 4 });
    a.store.getState().addCounterType({ type: "Lore", icon: "📖", color: "gray" });
    a.store.getState().addTemplate({ name: "Wolf", power: 2, toughness: 2, colors: ["G"] });
    await settle();
    expect([...srv.rows.keys()].sort()).toEqual(["counterTypes", "settings", "templates"]);
    a.off();
    const b = await boot(srv);
    expect(b.store.getState().settings).toMatchObject({ cardSize: "large", minStackSize: 4 });
    expect(b.store.getState().counterTypes.map((c) => c.type)).toEqual(["Lore"]);
    expect(b.store.getState().templates.map((t) => t.name)).toEqual(["Wolf"]);
    b.off();
  });

  it("BOARD SWITCHING: create, switch back and forth, each board keeps its own tokens", async () => {
    const srv = fakeServer(); const a = await boot(srv);
    const st = a.store.getState();
    st.add(soldier, 2);
    expect(st.createBoard("Game 2").ok).toBe(true);
    await settle(200); expect(a.store.getState().boardReady).toBe(true);
    expect(a.store.getState().board.tokens).toHaveLength(0);
    a.store.getState().add({ ...soldier, name: "Goblin" }, 5);
    await settle();
    const gameId = a.store.getState().boards.activeId;
    a.store.getState().switchBoard("main");
    await settle(200);
    expect(a.store.getState().board.tokens.map((t) => t.name)).toEqual(["Soldier", "Soldier"]);
    a.store.getState().switchBoard(gameId);
    await settle(200);
    expect(a.store.getState().board.tokens).toHaveLength(5);
    expect(srv.rows.has("board")).toBe(true); expect(srv.rows.has(`board:${gameId}`)).toBe(true);
    // while a board is loading, the placeholder never overwrites the saved one
    expect(srv.rows.get("board")?.value).toMatchObject({ tokens: expect.any(Array) });
    expect((srv.rows.get("board")?.value as { tokens: unknown[] }).tokens).toHaveLength(2);
    a.off();
    // reload remembers the active board
    const b = await boot(srv);
    expect(b.store.getState().boards.activeId).toBe(gameId);
    expect(b.store.getState().board.tokens).toHaveLength(5);
    b.off();
  });

  it("DUPLICATE board copies tokens (not graveyard) into a new saved board; DELETE removes it from the server and returns to Main", async () => {
    const srv = fakeServer(); const a = await boot(srv);
    a.store.getState().add(soldier, 3);
    a.store.getState().kill([a.store.getState().board.tokens[0].id]);
    expect(a.store.getState().board.graveyard).toHaveLength(1);
    expect(a.store.getState().duplicateBoard("main").ok).toBe(true);
    await settle(300);
    const copyId = a.store.getState().boards.activeId;
    expect(copyId).not.toBe("main");
    expect(a.store.getState().boards.boards.map((b) => b.name)).toEqual(["Main", "Main copy"]);
    expect(a.store.getState().board.tokens).toHaveLength(2);
    expect(a.store.getState().board.graveyard).toHaveLength(0);
    await settle();
    expect((srv.rows.get(`board:${copyId}`)?.value as { tokens: unknown[] }).tokens).toHaveLength(2);
    // editing the copy does not touch Main
    a.store.getState().add(soldier, 1); await settle();
    expect((srv.rows.get("board")?.value as { tokens: unknown[] }).tokens).toHaveLength(2);
    a.store.getState().deleteBoard(copyId);
    await settle(500);
    expect(a.store.getState().boards.activeId).toBe("main");
    expect(srv.rows.has(`board:${copyId}`)).toBe(false); // not resurrected by the placeholder
    expect(a.store.getState().board.tokens).toHaveLength(2);
    a.off();
  });

  it("Main can't be deleted; names must be unique; rename works", async () => {
    const srv = fakeServer(); const a = await boot(srv);
    a.store.getState().deleteBoard("main");
    expect(a.store.getState().boards.boards).toHaveLength(1);
    expect(a.store.getState().createBoard("main").ok).toBe(false);
    expect(a.store.getState().renameBoard("main", "Table").ok).toBe(true);
    expect(a.store.getState().boards.boards[0].name).toBe("Table");
    a.off();
  });

  it("selection pruned after tokens go away (no stale ids)", async () => {
    const srv = fakeServer(); const a = await boot(srv);
    a.store.getState().add(soldier, 3);
    const ids = a.store.getState().board.tokens.map((t) => t.id);
    a.store.getState().select(ids);
    a.store.getState().kill([ids[0]]);
    expect(a.store.getState().selection).toEqual([ids[1], ids[2]]);
    a.store.getState().clearBoard();
    expect(a.store.getState().selection).toEqual([]);
    a.off();
  });

  it("restore from graveyard through the store comes back untapped", async () => {
    const srv = fakeServer(); const a = await boot(srv);
    a.store.getState().add(soldier, 1);
    const id = a.store.getState().board.tokens[0].id;
    a.store.getState().tap([id], true); a.store.getState().kill([id]);
    a.store.getState().restore(a.store.getState().board.graveyard[0].id);
    expect(a.store.getState().board.tokens[0]).toMatchObject({ isTapped: false, hasSummoningSickness: true });
    a.off();
  });

  it("a failed first load reports an error instead of saving defaults over the server", async () => {
    const srv = fakeServer(); srv.state.down = true;
    const s = session(srv); await settle(200);
    expect(s.store.getState().loadError).toBeTruthy();
    expect(s.store.getState().ready).toBe(false);
    s.store.getState().add(soldier, 1); await settle(3000);
    expect(srv.calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    s.off();
  });
});
