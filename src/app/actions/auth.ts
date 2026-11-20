"use server";

import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { PREVIEW_COOKIE, SESSION_COOKIE, cookieOptions, devLoginEnabled, safeNext, signSession } from "@/lib/auth";
import { effectiveAccount, adminEmailsFromEnv } from "@/lib/roles";

/** Dev-only sign-in as a seeded user. Refuses unless DEV_LOGIN=1 and not running on Vercel. */
export async function devLogin(fd: FormData) {
  if (!devLoginEnabled()) throw new Error("Dev login is disabled.");
  const id = Number(fd.get("userId"));
  if (!Number.isInteger(id)) throw new Error("Pick a user.");
  const db = await getDb();
  const row = (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0];
  const user = effectiveAccount(row, adminEmailsFromEnv());
  if (!user) throw new Error("That user cannot sign in.");
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, id));
  (await cookies()).set(SESSION_COOKIE, await signSession(user.id), cookieOptions());
  redirect(safeNext(String(fd.get("next") ?? "")) ?? (user.role === "admin" ? "/" : "/welcome"));
}

export async function logout() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  jar.delete(PREVIEW_COOKIE);
  redirect("/login");
}
