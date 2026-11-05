import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { atomically } from "./db-atomic";

/** One person on a stay: a member (userId) or someone who is not in the system (guestName). */
export interface StayGuestRow {
  userId: number | null;
  guestName: string | null;
  isPrimary: boolean;
  sortOrder: number;
}
export interface HasGuests {
  id: number;
  guestId: number;
  partnerGuestId: number | null;
  /** loaded from stay_guests; when missing (old fixtures) the guest + partner columns stand in */
  guests?: StayGuestRow[];
}

/** Everyone on the stay, primary first. Falls back to guestId + partnerGuestId when no guest rows were loaded. */
export function guestRowsOf(s: Pick<HasGuests, "guestId" | "partnerGuestId" | "guests">): StayGuestRow[] {
  if (s.guests && s.guests.length > 0) return [...s.guests].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder);
  const out: StayGuestRow[] = [{ userId: s.guestId, guestName: null, isPrimary: true, sortOrder: 0 }];
  if (s.partnerGuestId && s.partnerGuestId !== s.guestId) out.push({ userId: s.partnerGuestId, guestName: null, isPrimary: false, sortOrder: 1 });
  return out;
}
/** Member ids on the stay (primary first). */
export const guestUserIds = (s: Pick<HasGuests, "guestId" | "partnerGuestId" | "guests">): number[] =>
  guestRowsOf(s).map((g) => g.userId).filter((x): x is number => x != null);
/** How many people: members and name-only guests alike. */
export const partyOf = (s: Pick<HasGuests, "guestId" | "partnerGuestId" | "guests">): number => guestRowsOf(s).length;
/** Is this member on the stay (primary or not)? */
export const hasGuest = (s: Pick<HasGuests, "guestId" | "partnerGuestId" | "guests">, userId: number | null | undefined): boolean =>
  userId != null && guestUserIds(s).includes(userId);

const first = (n: string) => n.trim().split(/\s+/)[0] ?? n;
/** Display names, primary first. */
export function guestNamesOf(s: Pick<HasGuests, "guestId" | "partnerGuestId" | "guests">, userById: Map<number, { name: string }>, opts: { firstOnly?: boolean } = {}): string[] {
  return guestRowsOf(s).map((g) => {
    const n = g.userId != null ? (userById.get(g.userId)?.name ?? "Someone") : (g.guestName ?? "Guest");
    return opts.firstOnly ? first(n) : n;
  });
}
/** First names for a name lookup keyed by user id (privacy-safe labels for other visitors). */
export function firstNamesFromMap(s: Pick<HasGuests, "guestId" | "partnerGuestId" | "guests">, names: Map<number, string>): string {
  return joinNames(guestNamesOf(s, new Map([...names].map(([id, name]) => [id, { name }])), { firstOnly: true }));
}
/** "Alex", "Alex & Sam", "Alex, Sam & Jo". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}
/** Compact label: "Alex +2". */
export const compactNames = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names[0]} +${names.length - 1}`);

/** Attach the guest rows to stays (one query). */
export async function attachGuests<T extends { id: number }>(stays: T[]): Promise<(T & { guests: StayGuestRow[] })[]> {
  if (stays.length === 0) return [];
  const db = await getDb();
  const rows = await db.select().from(schema.stayGuests).where(inArray(schema.stayGuests.stayId, stays.map((s) => s.id)));
  const by = new Map<number, StayGuestRow[]>();
  for (const r of rows) by.set(r.stayId, [...(by.get(r.stayId) ?? []), { userId: r.userId, guestName: r.guestName, isPrimary: r.isPrimary, sortOrder: r.sortOrder }]);
  return stays.map((s) => ({ ...s, guests: (by.get(s.id) ?? []).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder) }));
}

export type GuestInput = { userId: number } | { name: string };
export const MAX_GUESTS = 30;

/** Clean an untrusted list: members de-duplicated, names trimmed (max 60 chars), at most MAX_GUESTS. */
export function normalizeGuests(list: GuestInput[]): GuestInput[] {
  const seen = new Set<number>();
  const out: GuestInput[] = [];
  for (const g of list) {
    if ("userId" in g) {
      if (!Number.isInteger(g.userId) || g.userId <= 0 || seen.has(g.userId)) continue;
      seen.add(g.userId);
      out.push({ userId: g.userId });
    } else {
      const name = g.name.trim().replace(/\s+/g, " ").slice(0, 60);
      if (name) out.push({ name });
    }
    if (out.length >= MAX_GUESTS) break;
  }
  return out;
}

/**
 * Replace the guest list of a stay. `primaryUserId` must be one of the members; it also becomes stays.guest_id, and the first other
 * member is mirrored into stays.partner_guest_id (kept only for compatibility). One atomic write.
 */
export async function writeStayGuests(stayId: number, list: GuestInput[], primaryUserId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const people = normalizeGuests(list);
  const members = people.filter((p): p is { userId: number } => "userId" in p);
  if (!members.some((m) => m.userId === primaryUserId)) return { ok: false, error: "The main guest has to be one of the people on the stay." };
  const ordered: GuestInput[] = [{ userId: primaryUserId }, ...people.filter((p) => !("userId" in p && p.userId === primaryUserId))];
  const partner = members.find((m) => m.userId !== primaryUserId)?.userId ?? null;
  const db = await getDb();
  await atomically(db, (d) => [
    d.delete(schema.stayGuests).where(eqStay(stayId)),
    d.insert(schema.stayGuests).values(
      ordered.map((p, i) => ({ stayId, userId: "userId" in p ? p.userId : null, guestName: "name" in p ? p.name : null, isPrimary: i === 0, sortOrder: i })),
    ),
    d.update(schema.stays).set({ guestId: primaryUserId, partnerGuestId: partner, updatedAt: new Date() }).where(eqId(stayId)),
  ]);
  return { ok: true };
}
const eqStay = (id: number) => eq(schema.stayGuests.stayId, id);
const eqId = (id: number) => eq(schema.stays.id, id);

/** The rows a list of people becomes (primary first), for checking a stay before it is saved. */
export function guestRows(list: GuestInput[], primaryUserId: number): StayGuestRow[] {
  const people = normalizeGuests(list);
  const ordered: GuestInput[] = [{ userId: primaryUserId }, ...people.filter((p) => !("userId" in p && p.userId === primaryUserId))];
  return ordered.map((p, i) => ({ userId: "userId" in p ? p.userId : null, guestName: "name" in p ? p.name : null, isPrimary: i === 0, sortOrder: i }));
}
