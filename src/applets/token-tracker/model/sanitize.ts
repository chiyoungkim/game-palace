import { uid } from "./ids";
import { clampInt, optInt } from "./numbers";
import { COLORS, LIMITS, type Attachment, type BoardState, type CardSize, type Color, type Counter, type CounterType, type Settings, type Token, type TokenTemplate } from "./types";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const url = (v: unknown): string | undefined => { const s = str(v, 600); return s && /^(https?:\/\/|\/api\/)/i.test(s) ? s : undefined; };
const colors = (v: unknown): Color[] => [...new Set(arr(v).filter((c): c is Color => COLORS.includes(c as Color)))];

function attachment(v: unknown): Attachment | null {
  const r = rec(v);
  const name = str(r.name, LIMITS.maxName);
  return name ? { id: str(r.id, 80) ?? uid(), name, effect: str(r.effect, LIMITS.maxText) ?? "", imageUrl: url(r.imageUrl) } : null;
}
function counter(v: unknown): Counter | null {
  const r = rec(v);
  const type = str(r.type, 30);
  const count = clampInt(r.count, 0, LIMITS.maxCounter, 0);
  return type && count > 0 ? { type, count, icon: str(r.icon, 4) } : null;
}

/** Validates a token read from storage so one bad field can never crash the board (or poison a stack key). */
export function sanitizeToken(v: unknown): Token | null {
  const r = rec(v);
  const name = str(r.name, LIMITS.maxName);
  if (!name) return null;
  const power = optInt(r.power, -99, 999);
  const toughness = optInt(r.toughness, -99, 999);
  const creature = power !== null && toughness !== null;
  // old saves used separate plus/minus fields
  const net = typeof r.net === "number" ? clampInt(r.net, -LIMITS.maxCounter, LIMITS.maxCounter, 0) : clampInt(r.plusOneCounters, 0, LIMITS.maxCounter, 0) - clampInt(r.minusOneCounters, 0, LIMITS.maxCounter, 0);
  const hasHaste = r.hasHaste === true;
  return {
    id: str(r.id, 80) ?? uid(), name, power: creature ? power : null, toughness: creature ? toughness : null, colors: colors(r.colors),
    abilities: str(r.abilities, LIMITS.maxText), imageUrl: url(r.imageUrl), isTapped: r.isTapped === true, hasSummoningSickness: r.hasSummoningSickness === true && !hasHaste, hasHaste,
    net, counters: arr(r.counters).map(counter).filter((c): c is Counter => !!c).slice(0, 30), attachments: arr(r.attachments).map(attachment).filter((a): a is Attachment => !!a).slice(0, LIMITS.maxAttachments),
    createdAt: typeof r.createdAt === "number" && Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
  };
}

export function sanitizeBoard(raw: unknown): BoardState {
  const r = rec(raw);
  const seen = new Set<string>();
  const unique = (t: Token | null) => (t && !seen.has(t.id) ? (seen.add(t.id), t) : null);
  return {
    tokens: arr(r.tokens).map(sanitizeToken).map(unique).filter((t): t is Token => !!t).slice(0, LIMITS.maxTokens),
    graveyard: arr(r.graveyard).map(sanitizeToken).map(unique).filter((t): t is Token => !!t).slice(-LIMITS.maxGraveyard),
  };
}

export function sanitizeTemplate(v: unknown): TokenTemplate | null {
  const r = rec(v);
  const name = str(r.name, LIMITS.maxName);
  if (!name) return null;
  const power = optInt(r.power, -99, 999), toughness = optInt(r.toughness, -99, 999);
  const creature = power !== null && toughness !== null;
  return { id: str(r.id, 80) ?? uid(), name, power: creature ? power : null, toughness: creature ? toughness : null, colors: colors(r.colors), abilities: str(r.abilities, LIMITS.maxText), imageUrl: url(r.imageUrl), hasHaste: r.hasHaste === true };
}

export interface TemplatesData { templates: TokenTemplate[]; presetArt: Record<string, string> }
export function sanitizeTemplates(raw: unknown): TemplatesData {
  const r = rec(raw);
  const names = new Set<string>();
  const templates = arr(r.templates).map(sanitizeTemplate).filter((t): t is TokenTemplate => !!t && !names.has(t.name.toLowerCase()) && (names.add(t.name.toLowerCase()), true)).slice(0, LIMITS.maxTemplates);
  const presetArt: Record<string, string> = {};
  for (const [k, v] of Object.entries(rec(r.presetArt)).slice(0, 40)) { const u = url(v); if (u) presetArt[k.slice(0, LIMITS.maxName)] = u; }
  return { templates, presetArt };
}

export const DEFAULT_SETTINGS: Settings = { autoStack: true, minStackSize: 2, cardSize: "medium" };
export function sanitizeSettings(raw: unknown): Settings {
  const r = rec(raw);
  const sizes: CardSize[] = ["small", "medium", "large"];
  return { autoStack: r.autoStack !== false, minStackSize: clampInt(r.minStackSize, 2, 10, 2), cardSize: sizes.includes(r.cardSize as CardSize) ? (r.cardSize as CardSize) : "medium" };
}

export function sanitizeCounterTypes(raw: unknown): { types: CounterType[] } {
  const names = new Set<string>();
  const types = arr(rec(raw).types).map((v) => {
    const r = rec(v);
    const type = str(r.type, 30);
    return type ? { type, icon: str(r.icon, 4) ?? "📍", color: str(r.color, 12) ?? "gray" } : null;
  }).filter((t): t is CounterType => !!t && !names.has(t.type.toLowerCase()) && (names.add(t.type.toLowerCase()), true)).slice(0, LIMITS.maxCounterTypes);
  return { types };
}
