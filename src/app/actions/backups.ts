"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin, type ActionState } from "@/lib/forms";
import { runBackup } from "@/lib/backup";

export async function backupNow(): Promise<ActionState> {
  await requireAdmin();
  let r;
  try {
    r = await runBackup("manual");
  } catch (e) {
    return { error: `Backup failed: ${e instanceof Error ? e.message : String(e)}` }; // always show the real reason
  }
  revalidatePath("/", "layout");
  return r.ok ? { ok: true, message: `Backup saved (${Math.round((r.size ?? 0) / 1024)} KB).` } : { error: r.error ?? "Backup failed." };
}
