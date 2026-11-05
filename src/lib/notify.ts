import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { emailConfigured, renderEmail, sendEmail } from "./email";
import { guestUserIds } from "./stay-guests";

export type NotifyCategory = "requests" | "comments" | "decisions" | "reminders" | "digest" | "alerts" | "polls" | "members";
export const CATEGORY_LABEL: Record<NotifyCategory, string> = {
  requests: "New requests (admins)",
  comments: "Messages on a request",
  decisions: "Approvals and declines",
  reminders: "Reminders before arrival",
  digest: "Daily digest (admins)",
  alerts: "Error and backup alerts (admins)",
  polls: "Polls: new, reminders and results",
  members: "New members who sign themselves up (admins)",
};

export interface Notice {
  kind: string;
  category: NotifyCategory;
  title: string;
  body?: string | null;
  href?: string | null;
  /** one row per (user, dedupeKey): re-running the same send is a no-op */
  dedupeKey?: string | null;
}

/**
 * Creates the in-app notification and, if allowed, the email. Returns false when the notice already existed
 * (idempotent), true when newly created.
 */
export async function notifyUser(userId: number, n: Notice, opts: { emailAllowed?: boolean } = {}): Promise<boolean> {
  const db = await getDb();
  const [row] = await db
    .insert(schema.notifications)
    .values({ userId, kind: n.kind, title: n.title, body: n.body ?? null, href: n.href ?? null, dedupeKey: n.dedupeKey ?? null })
    .onConflictDoNothing()
    .returning({ id: schema.notifications.id });
  if (!row) return false;
  if (opts.emailAllowed === false || !emailConfigured()) return true;
  const user = (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0];
  if (!user?.email || user.disabled || user.notifyPrefs?.[n.category] === false) return true;
  const settings = (await db.select().from(schema.settings).limit(1))[0];
  const { subject, text } = renderEmail(user.name, n.title, n.body ?? null, n.href ?? null, settings?.houseName ?? "The Game Palace");
  if (await sendEmail({ to: user.email, subject, text })) {
    await db.update(schema.notifications).set({ emailedAt: new Date() }).where(eq(schema.notifications.id, row.id));
  }
  return true;
}

/** All enabled admins (except `exceptUserId`, usually the actor). Email is gated by the admin settings toggles. */
export async function notifyAdmins(n: Notice, opts: { exceptUserId?: number } = {}): Promise<number> {
  const db = await getDb();
  const settings = (await db.select().from(schema.settings).limit(1))[0];
  const emailAllowed =
    n.category === "requests" ? (settings?.adminEmailRequests ?? true)
    : n.category === "comments" ? (settings?.adminEmailComments ?? true)
    : n.category === "digest" ? (settings?.adminEmailDigest ?? true)
    : true;
  const admins = (await db.select().from(schema.users).where(and(eq(schema.users.role, "admin"), eq(schema.users.disabled, false)))).filter((a) => a.id !== opts.exceptUserId);
  let sent = 0;
  for (const a of admins) if (await notifyUser(a.id, { ...n, dedupeKey: n.dedupeKey ?? null }, { emailAllowed })) sent++;
  return sent;
}

/** Everyone on a stay who has an account (primary guest and all other members). */
export async function notifyStayGuests(stay: Parameters<typeof guestUserIds>[0], n: Notice, opts: { exceptUserId?: number } = {}): Promise<void> {
  for (const id of guestUserIds(stay)) {
    if (id !== opts.exceptUserId) await notifyUser(id, { ...n, dedupeKey: n.dedupeKey ?? null });
  }
}
