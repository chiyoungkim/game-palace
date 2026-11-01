import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { SESSION_COOKIE, verifySession } from "./auth";
import { adminEmailsFromEnv, effectiveAccount, type Role } from "./roles";

export interface SessionUser {
  id: number;
  name: string;
  email: string | null;
  role: Role;
  avatarUrl: string | null;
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
  return { id: user.id, name: user.name, email: user.email, role: user.role, avatarUrl: user.avatarUrl };
});

/** For server actions and route handlers: throws unless an enabled admin is signed in. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") throw new Error("Forbidden");
  return user;
}

/** For visitor server actions: throws unless any enabled signed-in person is present. Ownership is checked by the action. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new Error("Forbidden");
  return user;
}

/** For admin pages: redirects visitors to /welcome and signed-out users to /login. */
export async function requireAdminPage(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/welcome");
  return user;
}

/** For pages any invited, enabled person may see (e.g. /welcome). */
export async function requireUserPage(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}
