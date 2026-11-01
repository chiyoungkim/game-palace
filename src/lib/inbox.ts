import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ruleContext, toStayLike, type House, type Stay } from "./data";
import { applyChange } from "./requests";
import { checkStay, type Warning } from "./rules";

type Change = typeof schema.stayChangeRequests.$inferSelect;

/** Rule warnings for a requested stay if it were placed in `roomId` (null = unassigned). */
export function stayWarnings(house: House, stay: Stay, roomId: number | null): Warning[] {
  const placed = { ...stay, roomId };
  return checkStay(toStayLike(placed, house.userById, house.roomById), ruleContext(house, placed));
}

/** Preview for a "staying elsewhere" request that has no external room yet (treated as an external place). */
export function elsewhereWarnings(house: House, stay: Stay): Warning[] {
  const like = { ...toStayLike({ ...stay, roomId: null }, house.userById, house.roomById), roomId: -1, external: true };
  return checkStay(like, ruleContext(house, { roomId: null }));
}

/** Rule warnings for the stay as it would be after applying a change request. */
export function changeWarnings(house: House, stay: Stay, change: Change): Warning[] {
  const patch = applyChange(change);
  if (patch.status === "cancelled") return [];
  const next = { ...stay, ...patch };
  return checkStay(toStayLike(next, house.userById, house.roomById), ruleContext(house, next));
}

/** Number of items waiting for an admin (nav + dashboard badge). */
export async function pendingRequestCount(): Promise<number> {
  const db = await getDb();
  const [stays, changes, games, events, pollProps] = await Promise.all([
    db.select({ id: schema.stays.id }).from(schema.stays).where(eq(schema.stays.status, "requested")),
    db.select({ id: schema.stayChangeRequests.id }).from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.status, "pending")),
    db.select({ id: schema.gameRequests.id }).from(schema.gameRequests).where(eq(schema.gameRequests.status, "pending")),
    db.select({ id: schema.events.id }).from(schema.events).where(eq(schema.events.status, "proposed")),
    db.select({ id: schema.polls.id }).from(schema.polls).where(eq(schema.polls.status, "proposed")),
  ]);
  return stays.length + changes.length + games.length + events.length + pollProps.length;
}

export async function unreadCount(userId: number): Promise<number> {
  const db = await getDb();
  const rows = await db.select({ id: schema.notifications.id, readAt: schema.notifications.readAt }).from(schema.notifications).where(eq(schema.notifications.userId, userId));
  return rows.filter((r) => !r.readAt).length;
}
