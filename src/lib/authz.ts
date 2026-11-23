import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { PREVIEW_COOKIE, SESSION_COOKIE, verifyPreview, verifySession } from "./auth";
import { adminEmailsFromEnv, effectiveAccount, type Role } from "./roles";

export interface SessionUser {
  id: number;
  name: string;
  email: string | null;
  role: Role;
  avatarUrl: string | null;
  /** may use the Tally link (switcher and "Split this in Tally" buttons) */
  tallyAccess: boolean;
}

/**
 * The signed-in user, loaded from the database on every request (memoised per request),
 * so demoting or disabling someone takes effect immediately.
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  let session: { uid: number } | null = null;
  try {
    session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  } catch {
    return null;
  }
  if (!session) return null;
  const db = await getDb();
  const row = (await db.select().from(schema.users).where(eq(schema.users.id, session.uid)))[0];
  const user = effectiveAccount(row, adminEmailsFromEnv());
  if (!user) return null;
  return { id: user.id, name: user.name, email: user.email, role: user.role, avatarUrl: user.avatarUrl, tallyAccess: !!row?.tallyAccess };
});

/**
 * The person an admin is previewing the guest portal as, or null. Only honoured when the REAL session user is an enabled admin
 * and the signed cookie names that same admin; the target must still be an enabled account. Re-checked on every request.
 */
export const getPreview = cache(async (): Promise<SessionUser | null> => {
  const real = await getCurrentUser();
  if (!real || real.role !== "admin") return null;
  let token: string | undefined;
  try {
    token = (await cookies()).get(PREVIEW_COOKIE)?.value;
  } catch {
    return null;
  }
  const claim = await verifyPreview(token);
  if (!claim || claim.as !== real.id || claim.pv === real.id) return null;
  const db = await getDb();
  const row = (await db.select().from(schema.users).where(eq(schema.users.id, claim.pv)))[0];
  const user = effectiveAccount(row, adminEmailsFromEnv());
  return user ? { id: user.id, name: user.name, email: user.email, role: user.role, avatarUrl: user.avatarUrl, tallyAccess: !!row?.tallyAccess } : null;
});

/** Previewing is strictly read-only: every mutation refuses while a valid preview is active. */
export async function assertNotPreviewing(): Promise<void> {
  const pv = await getPreview();
  if (pv) throw new Error(`Previewing as ${pv.name} — actions are disabled`);
}

/** For server actions and route handlers: throws unless an enabled admin is signed in (and not in a read-only preview). */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") throw new Error("Forbidden");
  await assertNotPreviewing();
  return user;
}

/** Only for starting/ending a preview: an enabled admin, ignoring any preview already running. */
export async function requireRealAdmin(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") throw new Error("Forbidden");
  return user;
}

/** For visitor server actions: throws unless any enabled signed-in person is present. Ownership is checked by the action. Refuses in preview. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new Error("Forbidden");
  await assertNotPreviewing();
  return user;
}

/** For admin pages: redirects visitors to /welcome and signed-out users to /login. */
export async function requireAdminPage(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") {
    // old links to the shared /notifications URL keep working for guests
    let path = "";
    try { path = (await headers()).get("x-gp-path") ?? ""; } catch { /* no request context */ }
    redirect(path === "/notifications" ? "/welcome/notifications" : "/welcome");
  }
  return user;
}

/** For pages any invited, enabled person may see (e.g. /welcome). Returns the portal viewer with role "visitor". During an admin's preview this is the PREVIEWED person, so every loader applies that person's visibility rules. */
export async function requireUserPage(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // The guest portal always renders the VISITOR experience, for admins too: their own stays, RSVPs and requests, no admin-wide data.
  return { ...((await getPreview()) ?? user), role: "visitor" };
}
