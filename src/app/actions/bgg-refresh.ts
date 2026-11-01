"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { getDb, schema } from "@/db";
import { executeRun, lastRun, resetFieldToBgg, runText, startRun, type RunSummary } from "@/lib/bgg-refresh";
import { checkbox, requireAdmin, type ActionState } from "@/lib/forms";

export interface RunView {
  id: number;
  status: string;
  trigger: string;
  startedAt: string;
  finishedAt: string | null;
  totalGames: number;
  processedGames: number;
  text: string;
  error: string | null;
  summary: RunSummary | null;
}

const view = (r: Awaited<ReturnType<typeof lastRun>>): RunView | null =>
  r && {
    id: r.id,
    status: r.status,
    trigger: r.trigger,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    totalGames: r.totalGames,
    processedGames: r.processedGames,
    text: runText(r),
    error: r.error,
    summary: (r.changes as RunSummary | null) ?? null,
  };

/** Start a background refresh of every game that is linked to BGG and has sync on. Returns at once; progress is polled. */
export async function refreshFromBgg(): Promise<ActionState> {
  await requireAdmin();
  const token = process.env.BGG_API_TOKEN;
  if (!token) return { error: "BGG_API_TOKEN is not set." };
  const started = await startRun({ trigger: "manual" });
  if ("skipped" in started) return started.skipped === "running" ? { error: "A refresh is already running." } : { ok: true, message: "No games are set to sync with BoardGameGeek." };
  const { run, ids } = started;
  after(async () => {
    await executeRun(run.id, ids, { token });
    revalidatePath("/library");
  });
  revalidatePath("/library");
  return { ok: true, message: `Refreshing ${ids.length} game${ids.length === 1 ? "" : "s"} in the background.` };
}

export async function getBggRefreshStatus(): Promise<RunView | null> {
  await requireAdmin();
  return view(await lastRun());
}

export async function setBggWeeklyRefresh(fd: FormData): Promise<void> {
  await requireAdmin();
  const db = await getDb();
  await db.update(schema.settings).set({ bggWeeklyRefresh: checkbox.parse(fd.get("weekly")) });
  revalidatePath("/settings");
}

/** The lock icon's "Reset to BGG" button on the game form (a formAction): unlock the field and apply BGG's value now. */
export async function resetToBgg(field: string, fd: FormData): Promise<void> {
  await requireAdmin();
  const id = Number(fd.get("id"));
  const token = process.env.BGG_API_TOKEN;
  if (!Number.isInteger(id) || id < 1) redirect("/library");
  if (!token) redirect(`/library/${id}/edit?reset=error&msg=${encodeURIComponent("BGG_API_TOKEN is not set.")}`);
  const r = await resetFieldToBgg(id, field, { token });
  revalidatePath("/", "layout");
  redirect(`/library/${id}/edit?reset=${r.ok ? "ok" : "error"}&msg=${encodeURIComponent(r.ok ? r.message : r.error)}`);
}
