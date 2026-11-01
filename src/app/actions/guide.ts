"use server";

import { asc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { idField, parseForm, reqStr, requireAdmin, type ActionState } from "@/lib/forms";

const refresh = () => revalidatePath("/", "layout");

const sectionForm = z.object({
  id: idField,
  title: reqStr("Title").pipe(z.string().max(120)),
  body: z.string().max(20000).default(""),
  visibility: z.enum(["everyone_signed_in", "staying_guests", "admins_only"]),
});

export async function saveGuideSection(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(sectionForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const { id, ...values } = parsed.data;
  const db = await getDb();
  if (id) {
    await db.update(schema.houseGuideSections).set({ ...values, updatedAt: new Date() }).where(eq(schema.houseGuideSections.id, id));
  } else {
    const all = await db.select({ s: schema.houseGuideSections.sortOrder }).from(schema.houseGuideSections);
    await db.insert(schema.houseGuideSections).values({ ...values, sortOrder: all.reduce((m, r) => Math.max(m, r.s), 0) + 1 });
  }
  refresh();
  return { ok: true, message: "Saved." };
}

export async function deleteGuideSection(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.houseGuideSections).where(eq(schema.houseGuideSections.id, parsed.data.id as number));
  refresh();
}

export async function moveGuideSection(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), dir: z.enum(["up", "down"]) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  const rows = await db.select().from(schema.houseGuideSections).orderBy(asc(schema.houseGuideSections.sortOrder), asc(schema.houseGuideSections.id));
  const i = rows.findIndex((r) => r.id === parsed.data.id);
  const j = parsed.data.dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= rows.length) return;
  const order = rows.map((r) => r.id);
  [order[i], order[j]] = [order[j], order[i]];
  for (let k = 0; k < order.length; k++) await db.update(schema.houseGuideSections).set({ sortOrder: k + 1 }).where(eq(schema.houseGuideSections.id, order[k]));
  refresh();
}
