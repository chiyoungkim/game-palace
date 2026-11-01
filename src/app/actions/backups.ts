"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin, type ActionState } from "@/lib/forms";
import { runBackup } from "@/lib/backup";

export async function backupNow(): Promise<ActionState> {
  await requireAdmin();
  const r = await runBackup("manual");
  revalidatePath("/", "layout");
  return r.ok ? { ok: true, message: `Backup saved (${Math.round((r.size ?? 0) / 1024)} KB).` } : { error: r.error ?? "Backup failed." };
}
