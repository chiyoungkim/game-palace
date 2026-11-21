import { describe, expect, it } from "vitest";
import { addAttachment, addTokens, adjustCounter, clampQuantity, clearBoard, dyingIds, duplicateToken, emptyBoard, killTokens, moveAttachment, newTurn, pruneSelection, removeAttachment, restoreFromGraveyard, setCounterAmount, setTapped, splitTap, targetIds, toggleTap } from "@/applets/token-tracker/model/board";
import { groupKey, groupTokens } from "@/applets/token-tracker/model/grouping";
import { addTemplate, removeTemplate, updateTemplate } from "@/applets/token-tracker/model/templates";
import { addBoard, copyName, defaultBoards, keyFor, removeBoard, renameBoard, sanitizeBoards, switchBoard } from "@/applets/token-tracker/model/boards";
import { sanitizeBoard, sanitizeSettings, sanitizeTemplates } from "@/applets/token-tracker/model/sanitize";
import { currentPower, currentToughness, isDying } from "@/applets/token-tracker/model/stats";
import { clampInt } from "@/applets/token-tracker/model/numbers";
import { uid } from "@/applets/token-tracker/model/ids";
import { bulkLabel, plural } from "@/applets/token-tracker/model/labels";
import { setArt } from "@/applets/token-tracker/model/board";
import { LIMITS, type TokenTemplate } from "@/applets/token-tracker/model/types";

const soldier = { name: "Soldier", power: 1, toughness: 1, colors: ["W" as const] };
const mk = (n = 1, t = soldier) => addTokens(emptyBoard(), t, n);

describe("quantity (bug 9: clamp 1-99, NaN safe)", () => {
  it("clamps", () => {
    expect(clampQuantity(0)).toBe(1); expect(clampQuantity(-5)).toBe(1); expect(clampQuantity(500)).toBe(99);
    expect(clampQuantity(NaN)).toBe(1); expect(clampQuantity("abc")).toBe(1); expect(clampQuantity("7")).toBe(7);
    expect(clampInt(Infinity, 1, 9, 3)).toBe(3);
  });
  it("adds that many, capped by board limit", () => {
    expect(mk(150).tokens).toHaveLength(99);
    const full = addTokens(addTokens(addTokens(mk(99), soldier, 99), soldier, 99), soldier, 99);
    expect(full.tokens).toHaveLength(LIMITS.maxTokens);
    expect(addTokens(full, soldier, 5)).toBe(full);
  });
});

describe("counters (bug 9: NaN)", () => {
  it("+1/+1 and -1/-1 cancel and affect P/T", () => {
    let b = mk();
    const id = b.tokens[0].id;
    b = adjustCounter(b, [id], "+1/+1", 3); b = adjustCounter(b, [id], "-1/-1", 1);
    expect(currentPower(b.tokens[0])).toBe(3); expect(currentToughness(b.tokens[0])).toBe(3);
  });
  it("NaN / zero deltas change nothing", () => {
    const b = mk();
    expect(adjustCounter(b, [b.tokens[0].id], "charge", NaN)).toBe(b);
    expect(setCounterAmount(b, b.tokens[0].id, "charge", NaN)).toBe(b);
    expect(setCounterAmount(b, b.tokens[0].id, "charge", "")).toBe(b);
  });
  it("custom counters never go negative and vanish at zero", () => {
    let b = mk(); const id = b.tokens[0].id;
    b = adjustCounter(b, [id], "charge", 2); expect(b.tokens[0].counters[0].count).toBe(2);
    b = adjustCounter(b, [id], "charge", -5); expect(b.tokens[0].counters).toHaveLength(0);
    expect(adjustCounter(b, [id], "charge", -1)).toBe(b);
  });
  it("toughness 0 means dying", () => {
    let b = mk(); b = adjustCounter(b, [b.tokens[0].id], "-1/-1", 1);
    expect(isDying(b.tokens[0])).toBe(true); expect(dyingIds(b)).toEqual([b.tokens[0].id]);
  });
});

describe("graveyard (bug 7)", () => {
  it("restore comes back untapped and sick unless haste", () => {
    let b = mk(1, { ...soldier, hasHaste: true } as never);
    b = setTapped(b, [b.tokens[0].id], true);
    const k = killTokens(b, [b.tokens[0].id]);
    const r = restoreFromGraveyard(k, k.graveyard[0].id);
    expect(r.tokens[0].isTapped).toBe(false); expect(r.tokens[0].hasSummoningSickness).toBe(false);
    let n = mk(); n = setTapped(n, [n.tokens[0].id], true);
    const k2 = killTokens(n, [n.tokens[0].id]); const r2 = restoreFromGraveyard(k2, k2.graveyard[0].id);
    expect(r2.tokens[0].isTapped).toBe(false); expect(r2.tokens[0].hasSummoningSickness).toBe(true);
    expect(r2.graveyard).toHaveLength(0);
  });
  it("counters and attachments do not travel", () => {
    let b = mk(); const id = b.tokens[0].id;
    b = adjustCounter(b, [id], "+1/+1", 2); b = addAttachment(b, [id], { name: "Sword", effect: "+2/+2" });
    const k = killTokens(b, [id]);
    expect(k.fellOff).toBe(1); expect(k.graveyard[0].net).toBe(0); expect(k.graveyard[0].attachments).toHaveLength(0);
  });
  it("graveyard is capped", () => {
    let b = mk(60); b = killTokens(b, b.tokens.map((t) => t.id)); expect(b.graveyard.length).toBeLessThanOrEqual(LIMITS.maxGraveyard);
  });
});

describe("attachments by id (bug 8)", () => {
  it("removes only the chosen one even with duplicate names", () => {
    let b = mk(); const id = b.tokens[0].id;
    b = addAttachment(b, [id], { name: "Aura", effect: "a" }); b = addAttachment(b, [id], { name: "Aura", effect: "b" });
    const [first, second] = b.tokens[0].attachments;
    b = removeAttachment(b, id, first.id);
    expect(b.tokens[0].attachments.map((a) => a.id)).toEqual([second.id]);
  });
  it("moves between tokens", () => {
    let b = mk(2); const [a, c] = b.tokens.map((t) => t.id);
    b = addAttachment(b, [a], { name: "Aura", effect: "" });
    b = moveAttachment(b, a, b.tokens[0].attachments[0].id, c);
    expect(b.tokens[0].attachments).toHaveLength(0); expect(b.tokens[1].attachments).toHaveLength(1);
  });
});

describe("templates by id (bug 8)", () => {
  const t = (name: string): Omit<TokenTemplate, "id"> => ({ name, power: 2, toughness: 2, colors: [] });
  it("prevents duplicate names (case-insensitive, presets too)", () => {
    const a = addTemplate([], t("Wolf")); expect(a.ok).toBe(true);
    const list = (a as { ok: true; value: TokenTemplate[] }).value;
    expect(addTemplate(list, t("wolf")).ok).toBe(false);
    expect(addTemplate(list, t("Treasure")).ok).toBe(false);
    expect(addTemplate(list, t("  ")).ok).toBe(false);
  });
  it("update and delete use ids; rename keeps other presets", () => {
    let list = (addTemplate([], t("Wolf")) as { ok: true; value: TokenTemplate[] }).value;
    list = (addTemplate(list, t("Bear")) as { ok: true; value: TokenTemplate[] }).value;
    const r = updateTemplate(list, list[0].id, { name: "Bear" }); expect(r.ok).toBe(false);
    const r2 = updateTemplate(list, list[0].id, { name: "Dire Wolf" }); expect(r2.ok && r2.value.map((x) => x.name)).toEqual(["Dire Wolf", "Bear"]);
    expect(removeTemplate(list, list[1].id).map((x) => x.name)).toEqual(["Wolf"]);
  });
});

describe("selection (bug 3, 10)", () => {
  it("bulk targets the selection, else everyone", () => {
    const b = mk(3); const ids = b.tokens.map((t) => t.id);
    expect(targetIds(b, [])).toEqual(ids); expect(targetIds(b, [ids[1]])).toEqual([ids[1]]);
  });
  it("stale ids after removal are dropped, and an emptied selection means all again", () => {
    const b = mk(3); const ids = b.tokens.map((t) => t.id);
    const after = killTokens(b, [ids[0]]);
    expect(pruneSelection(after, [ids[0], ids[1]])).toEqual([ids[1]]);
    expect(targetIds(clearBoard(after), [ids[1]])).toEqual([]);
    expect(targetIds(after, [ids[0]])).toEqual([ids[1], ids[2]]);
  });
});

describe("tap and turn", () => {
  it("toggle, newTurn clears tap and sickness", () => {
    let b = mk(); const id = b.tokens[0].id;
    b = toggleTap(b, id); expect(b.tokens[0].isTapped).toBe(true);
    b = newTurn(b, [id]); expect(b.tokens[0]).toMatchObject({ isTapped: false, hasSummoningSickness: false });
  });
  it("splitTap flips only n tokens of a stack", () => {
    const b = mk(25); const ids = b.tokens.map((t) => t.id);
    const s = splitTap(b, ids, 7);
    expect(s.tokens.filter((t) => t.isTapped)).toHaveLength(7);
    expect(splitTap(s, ids.slice(0, 7), 7).tokens.filter((t) => t.isTapped)).toHaveLength(0);
  });
});

describe("duplicate (bug 14: copies are fresh)", () => {
  it("copy has no counters or attachments, is untapped and sick, sits next to the original", () => {
    let b = mk(2); const id = b.tokens[0].id;
    b = adjustCounter(b, [id], "+1/+1", 2); b = addAttachment(b, [id], { name: "X", effect: "" }); b = setTapped(b, [id], true);
    const d = duplicateToken(b, id);
    expect(d.tokens).toHaveLength(3); expect(d.tokens[1]).toMatchObject({ net: 0, isTapped: false, hasSummoningSickness: true });
    expect(d.tokens[1].attachments).toHaveLength(0); expect(d.tokens[1].id).not.toBe(id);
  });
});

describe("grouping", () => {
  it("groups identical tokens, separates tapped, does not mutate colors", () => {
    const b = mk(4); const colors = b.tokens[0].colors;
    const t = setTapped(b, [b.tokens[0].id], true);
    const g = groupTokens(t.tokens, 2);
    expect(g.map((x) => x.tokens.length).sort()).toEqual([1, 3]);
    expect(groupTokens(t.tokens, 4).every((x) => x.tokens.length === 1)).toBe(true);
    const two = addTokens(emptyBoard(), { name: "A", power: 1, toughness: 1, colors: ["W", "U"] }, 2);
    groupKey(two.tokens[0]); expect(two.tokens[0].colors).toEqual(["W", "U"]); expect(colors).toEqual(["W"]);
  });
  it("20+ identical tokens form one stack", () => {
    expect(groupTokens(mk(25).tokens, 2)).toHaveLength(1);
  });
});

describe("boards", () => {
  it("default, add, rename, switch, remove, duplicate name", () => {
    let idx = defaultBoards(); expect(keyFor("main")).toBe("board");
    const a = addBoard(idx, "Game 2"); expect(a.ok).toBe(true); if (!a.ok) return;
    idx = a.value.index; expect(idx.activeId).toBe(a.value.id); expect(keyFor(a.value.id)).toBe(`board:${a.value.id}`);
    expect(addBoard(idx, "game 2").ok).toBe(false);
    expect(renameBoard(idx, a.value.id, "Main").ok).toBe(false);
    idx = switchBoard(idx, "main"); expect(idx.activeId).toBe("main");
    expect(removeBoard(idx, "main")).toBe(idx);
    idx = switchBoard(idx, a.value.id); idx = removeBoard(idx, a.value.id); expect(idx).toEqual(defaultBoards());
    expect(copyName(defaultBoards(), "main")).toBe("Main copy");
  });
  it("sanitize restores Main and a valid active board", () => {
    expect(sanitizeBoards({ boards: [{ id: "x", name: "X" }], activeId: "zzz" })).toEqual({ boards: [{ id: "main", name: "Main" }, { id: "x", name: "X" }], activeId: "main" });
    expect(sanitizeBoards(null)).toEqual(defaultBoards());
  });
});

describe("sanitize (corrupt saves never crash)", () => {
  it("drops junk, fixes NaN, old plus/minus fields", () => {
    const b = sanitizeBoard({ tokens: [{ name: "A", power: "x", toughness: 2, plusOneCounters: 2, minusOneCounters: 1, colors: ["W", "Q"], counters: [{ type: "c", count: NaN }, { type: "ok", count: 2 }] }, { nope: 1 }, null], graveyard: "bad" });
    expect(b.tokens).toHaveLength(1); expect(b.tokens[0]).toMatchObject({ power: null, toughness: null, net: 1, colors: ["W"] });
    expect(b.tokens[0].counters).toEqual([{ type: "ok", count: 2, icon: undefined }]); expect(b.graveyard).toEqual([]);
  });
  it("settings and templates", () => {
    expect(sanitizeSettings({ minStackSize: 999, cardSize: "huge" })).toEqual({ autoStack: true, minStackSize: 10, cardSize: "medium" });
    expect(sanitizeTemplates({ templates: [{ name: "A" }, { name: "a" }], presetArt: { A: "javascript:x", B: "https://x/y.png" } })).toMatchObject({ templates: [{ name: "A" }], presetArt: { B: "https://x/y.png" } });
  });
});

describe("more fixed bugs", () => {
  it("different art or haste never stack together (the stack face would show the wrong art)", () => {
    let b = mk(2); b = setArt(b, [b.tokens[0].id], "https://x/a.jpg");
    expect(groupTokens(b.tokens, 2)).toHaveLength(2);
    const h = addTokens(addTokens(emptyBoard(), soldier, 1), { ...soldier, hasHaste: true } as never, 1);
    expect(groupTokens(h.tokens, 2)).toHaveLength(2);
  });
  it("uid works without crypto.randomUUID (plain http on a phone) and never repeats", () => {
    const g = globalThis as { crypto?: Crypto };
    const real = g.crypto;
    Object.defineProperty(globalThis, "crypto", { value: { getRandomValues: real!.getRandomValues.bind(real) }, configurable: true });
    try { const ids = new Set(Array.from({ length: 500 }, () => uid())); expect(ids.size).toBe(500); } finally { Object.defineProperty(globalThis, "crypto", { value: real, configurable: true }); }
  });
  it("bulk labels and plurals", () => {
    expect(bulkLabel("Tap", 0)).toBe("Tap all"); expect(bulkLabel("Tap", 3)).toBe("Tap 3 selected");
    expect(plural(4, "Soldier")).toBe("4 Soldiers"); expect(plural(1, "Soldier")).toBe("1 Soldier"); expect(plural(2, "Fungus")).toBe("2 Fungus");
  });
  it("tapping nothing / unknown ids changes nothing (same reference, so no pointless saves)", () => {
    const b = mk(2);
    expect(setTapped(b, [], true)).toBe(b); expect(setTapped(b, ["nope"], true)).toBe(b);
    expect(newTurn(b, b.tokens.map((t) => t.id))).toBeTruthy();
  });
});
