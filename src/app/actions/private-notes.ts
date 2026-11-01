"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { idField, optStr, parseForm, reqStr, requireAdmin, type ActionState } from "@/lib/forms";

const refresh = () => revalidatePath("/", "layout");

/** ADMIN ONLY: free-form private notes about a person. Visitors can never read this column. */
export async function saveAdminNotes(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), adminNotes: optStr }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const db = await getDb();
  await db.update(schema.users).set({ adminNotes: parsed.data.adminNotes?.slice(0, 5000) ?? null }).where(eq(schema.users.id, parsed.data.id as number));
  refresh();
  return { ok: true, message: "Private notes saved." };
}

const favForm = z.object({
  userId: idField.refine((v) => v != null),
  category: z.enum(["snack", "drink", "food", "other"]),
  item: reqStr("Item").pipe(z.string().max(80)),
  notes: optStr,
});

export async function addFavorite(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(favForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const db = await getDb();
  const u = (await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, d.userId as number)))[0];
  if (!u) return { error: "Person not found." };
  await db.insert(schema.guestFavorites).values({ userId: u.id, category: d.category, item: d.item, notes: d.notes?.slice(0, 120) ?? null });
  refresh();
  return { ok: true, message: "Added." };
}

export async function deleteFavorite(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.guestFavorites).where(eq(schema.guestFavorites.id, parsed.data.id as number));
  refresh();
}
