"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { selfCheck } from "@/lib/integration/config";
import { grantTallyAccess, revokeTallyAccessLocally } from "@/lib/integration/provision";
import { idField, parseForm, requireAdmin, type ActionState } from "@/lib/forms";

/** Switch "Give Tally access" on or off for one person. Off only clears the flag here. */
export async function setTallyAccess(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), on: z.enum(["on", "off"]) }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const id = parsed.data.id as number;
  if (parsed.data.on === "off") {
    await revokeTallyAccessLocally(id);
    revalidatePath("/", "layout");
    return { ok: true, message: "Tally access switched off here. Nothing was removed in Tally; remove them there if needed." };
  }
  const r = await grantTallyAccess(id);
  revalidatePath("/", "layout");
  return r.ok ? { ok: true, message: r.message } : { error: r.message };
}

/** People page: give Tally access to everyone selected. */
export async function giveTallyAccessBulk(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const ids = [...new Set(fd.getAll("ids").map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 25);
  if (ids.length === 0) return { error: "Select at least one person." };
  const ok: string[] = [];
  const failed: string[] = [];
  for (const id of ids) {
    const r = await grantTallyAccess(id);
    (r.ok ? ok : failed).push(r.ok ? String(id) : `${id}: ${r.message}`);
    if (!r.ok && /isn't configured/.test(r.message)) break;
  }
  revalidatePath("/", "layout");
  if (failed.length && ok.length === 0) return { error: `Nobody was given access. ${failed[0].replace(/^\d+: /, "")}` };
  return { ok: true, message: `Gave Tally access to ${ok.length} ${ok.length === 1 ? "person" : "people"}.${failed.length ? ` ${failed.length} failed: ${failed.map((f) => f.replace(/^\d+: /, "")).filter((v, i, a) => a.indexOf(v) === i).join(" ")}` : ""}` };
}

/** "Test connection": validates GP's own configuration only. The real end-to-end test is giving one person access. */
export async function checkTallyConfig(): Promise<ActionState> {
  await requireAdmin();
  const c = selfCheck();
  return c.ok ? { ok: true, message: "This side is configured correctly. To test the link end to end, give one person Tally access." } : { error: c.problems.join(" ") };
}
