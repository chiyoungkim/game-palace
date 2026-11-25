import type { GuideVisibility } from "./guide";

/** Pure helpers shared by the server (lib/brain.ts) and the browser (tag input, note text). No database imports here. */

export const MAX_BODY = 20_000;
export const MAX_TITLE = 160;
export const MAX_TAGS = 12;
export const MAX_TAG_LEN = 32;

export const VISIBILITY_LABEL: Record<GuideVisibility, string> = {
  admins_only: "Only admins",
  staying_guests: "Guests staying now",
  everyone_signed_in: "Everyone signed in",
};
export const VISIBILITIES: GuideVisibility[] = ["admins_only", "staying_guests", "everyone_signed_in"];
export const isVisibility = (v: unknown): v is GuideVisibility => typeof v === "string" && (VISIBILITIES as string[]).includes(v);

/** Postgres text cannot hold a NUL byte; strip those and control characters (keeping tab/newline) from anything a person types. */
export const cleanText = (s: unknown, max: number): string => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").slice(0, max);

/** "#Wi-Fi Tips" -> "wi-fi-tips". Lower-case, no spaces, letters/digits/_-/. only, at most 32 characters. */
export function normalizeTag(raw: string): string {
  return cleanText(raw, 100).trim().replace(/^#+/, "").toLowerCase().replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_\-/.]/gu, "").replace(/-{2,}/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, MAX_TAG_LEN);
}
/** Accepts an array or a comma/space separated string; unique, non-empty, at most 12. */
export function normalizeTags(raw: string[] | string | null | undefined): string[] {
  const list = Array.isArray(raw) ? raw : String(raw ?? "").split(/[,\n]+/);
  const out: string[] = [];
  for (const r of list) {
    const tag = normalizeTag(r);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** Escape LIKE wildcards so a person's text is only ever matched literally. */
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);


export const BUILTIN_TABS = [
  { id: "all", label: "All" },
  { id: "untagged", label: "Untagged" },
  { id: "shared", label: "Shared" },
  { id: "pinned", label: "Pinned" },
  { id: "archived", label: "Archived" },
] as const;
export type BuiltinTab = (typeof BUILTIN_TABS)[number]["id"];


/* ---------------- note text: line breaks and auto-linked URLs, never HTML ---------------- */

export type TextPart = { t: "text"; v: string } | { t: "link"; v: string; href: string };

const URL_RE = /https?:\/\/[^\s<>"]+/gi;

/** Split one line into text and http(s) links. Trailing punctuation stays out of the link. Only real, parseable http(s) URLs become links. */
export function linkify(line: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of line.matchAll(URL_RE)) {
    let url = m[0];
    const start = m.index ?? 0;
    while (/[.,;:!?)\]}'"]$/.test(url) && !(url.endsWith(")") && url.includes("("))) url = url.slice(0, -1);
    let href: string | null = null;
    try {
      const u = new URL(url);
      if (u.protocol === "http:" || u.protocol === "https:") href = u.href;
    } catch { /* not a URL */ }
    if (!href) continue;
    if (start > last) parts.push({ t: "text", v: line.slice(last, start) });
    parts.push({ t: "link", v: url, href });
    last = start + url.length;
  }
  if (last < line.length) parts.push({ t: "text", v: line.slice(last) });
  return parts.length ? parts : [{ t: "text", v: line }];
}
