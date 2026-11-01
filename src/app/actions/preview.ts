"use server";

import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { PREVIEW_COOKIE, PREVIEW_MINUTES, cookieOptions, signPreview } from "@/lib/auth";
import { requireRealAdmin } from "@/lib/authz";
import { adminEmailsFromEnv, effectiveAccount } from "@/lib/roles";

/** Start a read-only preview of the guest portal as one person. Admins only; logged in Settings. */
export async function startPreview(fd: FormData): Promise<void> {
  const admin = await requireRealAdmin();
  const id = Number(fd.get("userId"));
  if (!Number.isInteger(id) || id <= 0 || id === admin.id) redirect("/welcome");
  const db = await getDb();
  const row = (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0];
  const target = effectiveAccount(row, adminEmailsFromEnv());
  if (!target) redirect("/welcome");
  (await cookies()).set(PREVIEW_COOKIE, await signPreview(admin.id, target.id), cookieOptions(PREVIEW_MINUTES * 60));
  await db.insert(schema.previewLog).values({ adminId: admin.id, targetUserId: target.id });
  redirect("/welcome");
}

/** Leave the preview and go back to the admin side. */
export async function stopPreview(): Promise<void> {
  await requireRealAdmin();
  (await cookies()).delete(PREVIEW_COOKIE);
  redirect("/");
}
