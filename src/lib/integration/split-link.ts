/**
 * "Split this in Tally": builds the contract §4 deep link. Pure and client-safe apart from the env helpers.
 *   <TALLY_BASE_URL>/expenses/new?gp=<kind>:<id>&occasion=…&date=YYYY-MM-DD&amount=…&people=<gpUserIds>&names=<guest names>
 * Every value is encoded with encodeURIComponent, list items one by one (so a comma inside a name stays inside that name).
 * Empty fields are left out. Tally pre-fills its form from this and never saves by itself.
 */
import { linkSecret, tallyBaseUrl } from "./sign";

/** Where Tally lives, but only when the integration is on (TALLY_LINK_SECRET set). The address is TALLY_BASE_URL or the same default as the signed client. */
export function tallyLinkBase(): string | null {
  if (!linkSecret()) return null;
  const v = tallyBaseUrl();
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return v.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** Switcher and buttons: Tally is configured AND this person may use it (admins always; visitors need tallyAccess). */
export function tallyVisibleFor(user: { role: string; tallyAccess?: boolean | null } | null | undefined): string | null {
  const base = tallyLinkBase();
  if (!base || !user) return null;
  return user.role === "admin" || user.tallyAccess ? base : null;
}

/** The kinds Tally accepts. Polls send the event they created ("event"), supplies send "restock:<supplyId>-<date>". */
export type SplitKind = "stay" | "event" | "grocery" | "restock" | "chore";

export interface SplitInput {
  kind: SplitKind;
  /** may contain colons (event ids carry an ISO time) */
  id: string | number;
  occasion?: string | null;
  /** house-local yyyy-MM-dd */
  date?: string | null;
  /** only sent when it is a positive number */
  amount?: number | string | null;
  /** Game Palace user ids */
  people?: (string | number)[];
  /** guests without an account */
  names?: string[];
}

const enc = encodeURIComponent;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function cleanAmount(a: number | string | null | undefined): string | null {
  if (a == null || a === "") return null;
  const n = typeof a === "number" ? a : Number(String(a).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  return n.toFixed(2);
}

export function buildSplitLink(base: string, i: SplitInput): string {
  const q: string[] = [`gp=${enc(`${i.kind}:${i.id}`)}`];
  const occasion = i.occasion?.trim();
  if (occasion) q.push(`occasion=${enc(occasion)}`);
  if (i.date && DATE.test(i.date)) q.push(`date=${i.date}`);
  const amount = cleanAmount(i.amount);
  if (amount) q.push(`amount=${amount}`);
  const people = [...new Set((i.people ?? []).map(String).filter((p) => p.trim() !== ""))];
  if (people.length) q.push(`people=${people.map(enc).join(",")}`);
  const names = [...new Set((i.names ?? []).map((n) => n.trim()).filter(Boolean))];
  if (names.length) q.push(`names=${names.map(enc).join(",")}`);
  return `${base.replace(/\/+$/, "")}/expenses/new?${q.join("&")}`;
}

/** The link for this viewer, or null when the button must not show. */
export function splitHrefFor(user: { role: string; tallyAccess?: boolean | null } | null | undefined, input: SplitInput): string | null {
  const base = tallyVisibleFor(user);
  return base ? buildSplitLink(base, input) : null;
}
