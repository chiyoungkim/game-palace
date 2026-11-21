import { uid } from "./ids";
import { clampInt } from "./numbers";
import { isDying } from "./stats";
import { BUILTIN_COUNTERS, LIMITS, MINUS, PLUS, type Attachment, type BoardState, type Token, type TokenTemplate } from "./types";

export const emptyBoard = (): BoardState => ({ tokens: [], graveyard: [] });

const patch = (b: BoardState, ids: ReadonlySet<string>, fn: (t: Token) => Token): BoardState => {
  let changed = false;
  const tokens = b.tokens.map((t) => {
    if (!ids.has(t.id)) return t;
    const n = fn(t);
    if (n !== t) changed = true;
    return n;
  });
  return changed ? { ...b, tokens } : b;
};
const idSet = (ids: Iterable<string>) => new Set(ids);

/* ---------------- creating ---------------- */

export function createToken(template: Omit<TokenTemplate, "id"> & { id?: string }, now: number = Date.now()): Token {
  return {
    id: uid(),
    name: template.name.trim().slice(0, LIMITS.maxName) || "Token",
    power: template.power,
    toughness: template.toughness,
    colors: [...template.colors],
    abilities: template.abilities?.trim().slice(0, LIMITS.maxText) || undefined,
    imageUrl: template.imageUrl || undefined,
    isTapped: false,
    hasSummoningSickness: !template.hasHaste,
    hasHaste: !!template.hasHaste,
    net: 0,
    counters: [],
    attachments: [],
    createdAt: now,
  };
}

export const clampQuantity = (q: unknown) => clampInt(q, 1, LIMITS.maxQuantity, 1);

/** Adds `quantity` (1..99) tokens, never going past the board limit. */
export function addTokens(b: BoardState, template: Omit<TokenTemplate, "id"> & { id?: string }, quantity: unknown = 1, now: number = Date.now()): BoardState {
  const room = LIMITS.maxTokens - b.tokens.length;
  const n = Math.min(clampQuantity(quantity), Math.max(0, room));
  if (n <= 0) return b;
  return { ...b, tokens: [...b.tokens, ...Array.from({ length: n }, (_, i) => createToken(template, now + i))] };
}

/** "Make another one": the same token, fresh (untapped, summoning sick unless it has haste, no counters, no attachments). */
export function duplicateToken(b: BoardState, id: string, now: number = Date.now()): BoardState {
  const src = b.tokens.find((t) => t.id === id);
  if (!src || b.tokens.length >= LIMITS.maxTokens) return b;
  const copy = createToken(src, now);
  const at = b.tokens.indexOf(src);
  const tokens = [...b.tokens];
  tokens.splice(at + 1, 0, copy);
  return { ...b, tokens };
}

/* ---------------- dying and coming back ---------------- */

/** What goes to the graveyard: just the token itself. Counters, attachments, tapped and sickness do not travel. */
const asDead = (t: Token): Token => ({ ...t, isTapped: false, hasSummoningSickness: !t.hasHaste, net: 0, counters: [], attachments: [] });

export function killTokens(b: BoardState, ids: Iterable<string>): BoardState & { fellOff: number } {
  const set = idSet(ids);
  const dead = b.tokens.filter((t) => set.has(t.id));
  if (dead.length === 0) return { ...b, fellOff: 0 };
  const graveyard = [...b.graveyard, ...dead.map(asDead)].slice(-LIMITS.maxGraveyard);
  return { tokens: b.tokens.filter((t) => !set.has(t.id)), graveyard, fellOff: dead.reduce((n, t) => n + t.attachments.length, 0) };
}

/** Back from the graveyard as a brand-new token: untapped, summoning sick unless it has haste, no counters or attachments. */
export function restoreFromGraveyard(b: BoardState, graveyardId: string, now: number = Date.now()): BoardState {
  const dead = b.graveyard.find((t) => t.id === graveyardId);
  if (!dead || b.tokens.length >= LIMITS.maxTokens) return b;
  return { tokens: [...b.tokens, createToken(dead, now)], graveyard: b.graveyard.filter((t) => t.id !== graveyardId) };
}

export const clearGraveyard = (b: BoardState): BoardState => (b.graveyard.length ? { ...b, graveyard: [] } : b);
export const clearBoard = (b: BoardState): BoardState => (b.tokens.length ? { ...b, tokens: [] } : b);

/** Tokens that are due to die (toughness 0 or less). */
export const dyingIds = (b: BoardState): string[] => b.tokens.filter(isDying).map((t) => t.id);

/* ---------------- tapping and turns ---------------- */

export const setTapped = (b: BoardState, ids: Iterable<string>, tapped: boolean) => patch(b, idSet(ids), (t) => (t.isTapped === tapped ? t : { ...t, isTapped: tapped }));
export const toggleTap = (b: BoardState, id: string) => patch(b, new Set([id]), (t) => ({ ...t, isTapped: !t.isTapped }));
export const removeSummoningSickness = (b: BoardState, ids: Iterable<string>) => patch(b, idSet(ids), (t) => (t.hasSummoningSickness ? { ...t, hasSummoningSickness: false } : t));
/** New turn: untap and lose summoning sickness. */
export const newTurn = (b: BoardState, ids: Iterable<string>) => patch(b, idSet(ids), (t) => (t.isTapped || t.hasSummoningSickness ? { ...t, isTapped: false, hasSummoningSickness: false } : t));

/** Split `n` tokens off a stack by flipping their tapped state (all tokens in a stack share it). */
export function splitTap(b: BoardState, ids: string[], n: number): BoardState {
  const count = clampInt(n, 0, ids.length, 0);
  if (count === 0) return b;
  const first = b.tokens.find((t) => t.id === ids[0]);
  if (!first) return b;
  return setTapped(b, ids.slice(0, count), !first.isTapped);
}

/* ---------------- counters ---------------- */

const iconFor = (type: string, given?: string) => given || BUILTIN_COUNTERS.find((c) => c.type === type)?.icon || "📍";
const capNet = (n: number) => Math.max(-LIMITS.maxCounter, Math.min(LIMITS.maxCounter, n));

/**
 * +1/+1 and -1/-1 counters cancel (they share `net`). Other counter types never go below zero and are removed at zero.
 */
export function adjustCounter(b: BoardState, ids: Iterable<string>, type: string, delta: number, icon?: string): BoardState {
  const d = clampInt(delta, -LIMITS.maxCounter, LIMITS.maxCounter, 0);
  if (d === 0) return b;
  return patch(b, idSet(ids), (t) => {
    if (type === PLUS || type === MINUS) {
      const net = capNet(t.net + (type === PLUS ? d : -d));
      return net === t.net ? t : { ...t, net };
    }
    const have = t.counters.find((c) => c.type === type);
    const next = Math.min(LIMITS.maxCounter, Math.max(0, (have?.count ?? 0) + d));
    if (next === (have?.count ?? 0)) return t;
    if (next === 0) return { ...t, counters: t.counters.filter((c) => c.type !== type) };
    if (have) return { ...t, counters: t.counters.map((c) => (c.type === type ? { ...c, count: next } : c)) };
    return { ...t, counters: [...t.counters, { type, count: next, icon: iconFor(type, icon) }] };
  });
}

/** Set an exact amount. Not a number (NaN, empty) changes nothing; 0 or less removes the counter. */
export function setCounterAmount(b: BoardState, id: string, type: string, amount: unknown, icon?: string): BoardState {
  const n = clampInt(amount, -LIMITS.maxCounter, LIMITS.maxCounter, NaN);
  if (Number.isNaN(n)) return b;
  if (type === PLUS) return patch(b, new Set([id]), (t) => ({ ...t, net: Math.max(0, n) }));
  if (type === MINUS) return patch(b, new Set([id]), (t) => ({ ...t, net: -Math.max(0, n) }));
  return patch(b, new Set([id]), (t) => {
    const rest = t.counters.filter((c) => c.type !== type);
    if (n <= 0) return { ...t, counters: rest };
    const have = t.counters.find((c) => c.type === type);
    return { ...t, counters: have ? t.counters.map((c) => (c.type === type ? { ...c, count: n } : c)) : [...rest, { type, count: n, icon: iconFor(type, icon) }] };
  });
}

export const updateCounterIcon = (b: BoardState, id: string, type: string, icon: string) =>
  patch(b, new Set([id]), (t) => ({ ...t, counters: t.counters.map((c) => (c.type === type ? { ...c, icon: icon.trim().slice(0, 4) || c.icon } : c)) }));

/* ---------------- attachments ---------------- */

export function addAttachment(b: BoardState, ids: Iterable<string>, a: Omit<Attachment, "id">): BoardState {
  const clean = { name: a.name.trim().slice(0, LIMITS.maxName), effect: a.effect.trim().slice(0, LIMITS.maxText), imageUrl: a.imageUrl };
  if (!clean.name) return b;
  return patch(b, idSet(ids), (t) => (t.attachments.length >= LIMITS.maxAttachments ? t : { ...t, attachments: [...t.attachments, { ...clean, id: uid() }] }));
}
export const removeAttachment = (b: BoardState, tokenId: string, attachmentId: string) =>
  patch(b, new Set([tokenId]), (t) => (t.attachments.some((a) => a.id === attachmentId) ? { ...t, attachments: t.attachments.filter((a) => a.id !== attachmentId) } : t));

/** Move an attachment to another token (no-op if the target is full or missing). */
export function moveAttachment(b: BoardState, fromId: string, attachmentId: string, toId: string): BoardState {
  if (fromId === toId) return b;
  const from = b.tokens.find((t) => t.id === fromId);
  const to = b.tokens.find((t) => t.id === toId);
  const att = from?.attachments.find((a) => a.id === attachmentId);
  if (!from || !to || !att || to.attachments.length >= LIMITS.maxAttachments) return b;
  return { ...b, tokens: b.tokens.map((t) => (t.id === fromId ? { ...t, attachments: t.attachments.filter((a) => a.id !== attachmentId) } : t.id === toId ? { ...t, attachments: [...t.attachments, att] } : t)) };
}

/* ---------------- selection (UI state, never saved) ---------------- */

/** Selected ids that still exist. */
export const pruneSelection = (b: BoardState, selected: readonly string[]): string[] => {
  const live = new Set(b.tokens.map((t) => t.id));
  return selected.filter((id) => live.has(id));
};
/** Bulk actions act on the selection when there is one, otherwise on every token. */
export const targetIds = (b: BoardState, selected: readonly string[]): string[] => {
  const sel = pruneSelection(b, selected);
  return sel.length > 0 ? sel : b.tokens.map((t) => t.id);
};

/** Choose (or clear, with undefined) the art for tokens. Tokens with different art stop stacking together. */
export const setArt = (b: BoardState, ids: Iterable<string>, imageUrl: string | undefined) => patch(b, idSet(ids), (t) => (t.imageUrl === imageUrl ? t : { ...t, imageUrl }));
