"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { getCurrentUser } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { checkbox, idField, localDate, optStr, parseForm, reqInt, reqStr, requireAdmin, type ActionState } from "@/lib/forms";
import { canSpend, parseRewards } from "@/lib/gpp";
import { balanceFor, isOptedIn, moveCredit } from "@/lib/gpp-data";
import { parseLocalInput } from "@/lib/time";

const refresh = () => revalidatePath("/", "layout");

/** A manual ledger row's date: noon on the chosen day in the house timezone (so it sorts sensibly), else now. */
async function when(day: string | null): Promise<Date> {
  if (!day) return new Date();
  const tz = (await ensureSettings()).timezone;
  return parseLocalInput(`${day}T12:00`, tz);
}

const spendForm = z.object({ userId: idField.refine((v) => v != null, "Pick a person"), amount: reqInt("Amount", 1), note: reqStr("What did they get?"), date: localDate, allowNegative: checkbox });

/** Spend points on a reward. Refuses to go below zero unless the allow-negative setting (or the box on the dialog) is on. */
export async function spendPoints(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(spendForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const me = await getCurrentUser();
  if (!(await isOptedIn(d.userId))) return { error: "That person is not earning GPP." };
  const settings = await ensureSettings();
  const balance = await balanceFor(d.userId as number);
  if (!canSpend(balance, d.amount, settings.gppAllowNegative || d.allowNegative)) return { error: `Not enough points: balance is ${balance} GPP.` };
  const db = await getDb();
  await db.insert(schema.gppLedger).values({ userId: d.userId as number, delta: -d.amount, kind: "spend", sourceType: "manual", note: d.note, createdById: me?.id ?? null, createdAt: await when(d.date) });
  refresh();
  return { ok: true, message: `Spent ${d.amount} GPP.` };
}

const adjustForm = z.object({ userId: idField.refine((v) => v != null, "Pick a person"), amount: z.coerce.number().int().refine((n) => n !== 0 && Math.abs(n) <= 100_000, "Enter a non-zero amount"), note: reqStr("Reason"), date: localDate });

/** Add or remove points by hand, with a reason. */
export async function adjustPoints(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(adjustForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const me = await getCurrentUser();
  if (!(await isOptedIn(d.userId))) return { error: "That person is not earning GPP." };
  const settings = await ensureSettings();
  if (d.amount < 0 && !settings.gppAllowNegative && (await balanceFor(d.userId as number)) + d.amount < 0) return { error: "That would take the balance below zero." };
  const db = await getDb();
  await db.insert(schema.gppLedger).values({ userId: d.userId as number, delta: d.amount, kind: "adjust", sourceType: "manual", note: d.note, createdById: me?.id ?? null, createdAt: await when(d.date) });
  refresh();
  return { ok: true, message: "Adjustment saved." };
}

/** Change who a finished chore / cleaning task was credited to: reverses the old person's points and earns them for the new one. */
export async function reassignCredit(fd: FormData): Promise<void> {
  await requireAdmin();
  const parsed = parseForm(z.object({ type: z.enum(["chore_completion", "cleaning_task"]), id: idField.refine((v) => v != null), credit: optStr }), fd);
  if (!parsed.ok) return;
  const { type, credit } = parsed.data;
  const id = parsed.data.id as number;
  const to = credit === "none" || !credit ? null : Number(credit);
  if (to != null && !(await isOptedIn(to))) return;
  const me = await getCurrentUser();
  const db = await getDb();
  if (type === "chore_completion") {
    const row = (await db.select().from(schema.choreCompletions).where(eq(schema.choreCompletions.id, id)))[0];
    if (!row || row.skipped) return;
    await moveCredit({ sourceType: type, sourceId: id, toUserId: to, points: row.pointsAwarded ?? 0, createdById: me?.id ?? null });
    await db.update(schema.choreCompletions).set({ creditedUserId: to }).where(eq(schema.choreCompletions.id, id));
  } else {
    const row = (await db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.id, id)))[0];
    if (!row || row.status !== "done") return;
    await moveCredit({ sourceType: type, sourceId: id, toUserId: to, points: row.pointsAwarded ?? 0, createdById: me?.id ?? null });
    await db.update(schema.cleaningTasks).set({ creditedUserId: to }).where(eq(schema.cleaningTasks.id, id));
  }
  refresh();
}

const settingsForm = z.object({
  pointsMode: z.enum(["per_item", "per_chore"]),
  defaultPoints: reqInt("Default points", 0),
  allowNegative: checkbox,
  rewards: optStr,
  kindTurnover: z.coerce.number().int().min(0).max(10000).optional().catch(undefined),
  kindPreArrival: z.coerce.number().int().min(0).max(10000).optional().catch(undefined),
  kindPostEvent: z.coerce.number().int().min(0).max(10000).optional().catch(undefined),
  kindLaundry: z.coerce.number().int().min(0).max(10000).optional().catch(undefined),
  kindRestock: z.coerce.number().int().min(0).max(10000).optional().catch(undefined),
});

/** GPP settings: mode, default points, allow-negative, per-kind cleaning points, rewards list. Changing mode affects future completions only. */
export async function saveGppSettings(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(settingsForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  if (d.defaultPoints > 10000) return { error: "Default points can be at most 10,000." };
  const kinds: Record<string, number> = {};
  const set = (k: string, v: number | undefined) => { if (typeof v === "number" && !Number.isNaN(v)) kinds[k] = v; };
  set("turnover", d.kindTurnover); set("pre_arrival_reset", d.kindPreArrival); set("post_event", d.kindPostEvent); set("laundry", d.kindLaundry); set("restock", d.kindRestock);
  const rewards = parseRewards(d.rewards ?? "").map((r, i) => ({ id: `r${i + 1}`, ...r }));
  const db = await getDb();
  const s = await ensureSettings();
  await db.update(schema.settings).set({ pointsMode: d.pointsMode, defaultPoints: d.defaultPoints, gppAllowNegative: d.allowNegative, gppCleaningPoints: Object.keys(kinds).length ? kinds : null, gppRewards: rewards }).where(eq(schema.settings.id, s.id));
  refresh();
  return { ok: true, message: "Points settings saved. The mode applies to future completions only." };
}
