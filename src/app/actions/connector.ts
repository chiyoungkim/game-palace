"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm, requireAdmin } from "@/lib/forms";
import { revokeFamily } from "@/lib/mcp/oauth";

export async function revokeConnectionAction(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ familyId: z.string().min(8).max(80) }), fd);
  if (!parsed.ok) return;
  await revokeFamily(parsed.data.familyId);
  revalidatePath("/settings/connector");
}
