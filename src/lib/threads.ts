import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { SessionUser } from "@/lib/authz";
import { attachGuests, guestUserIds } from "@/lib/stay-guests";

export const SUBJECTS = ["stay", "change", "game", "event"] as const;

/** Who may read and write a thread: admins, and the guest (and every other guest on a stay) it concerns. */
export async function canAccessThread(user: Pick<SessionUser, "id" | "role">, type: (typeof SUBJECTS)[number], subjectId: number): Promise<{ ok: boolean; guestIds: number[]; href: string }> {
  const db = await getDb();
  let guestIds: number[] = [];
  let href = "/requests";
  if (type === "stay" || type === "change") {
    let stayId = subjectId;
    if (type === "change") {
      const ch = (await db.select().from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.id, subjectId)))[0];
      if (!ch) return { ok: false, guestIds: [], href };
      stayId = ch.stayId;
    }
    const stay = (await db.select().from(schema.stays).where(eq(schema.stays.id, stayId)).then((r) => attachGuests(r)))[0];
    if (!stay) return { ok: false, guestIds: [], href };
    guestIds = guestUserIds(stay); // every guest with an account is in the thread
    href = `/my-stays/${stay.id}`;
  } else if (type === "game") {
    const g = (await db.select().from(schema.gameRequests).where(eq(schema.gameRequests.id, subjectId)))[0];
    if (!g) return { ok: false, guestIds: [], href };
    guestIds = [g.requestedById];
    href = "/shelf";
  } else {
    const e = (await db.select().from(schema.events).where(eq(schema.events.id, subjectId)))[0];
    if (!e || !e.proposedById) return { ok: false, guestIds: [], href };
    guestIds = [e.proposedById];
    href = "/welcome/events";
  }
  return { ok: user.role === "admin" || guestIds.includes(user.id), guestIds, href };
}

