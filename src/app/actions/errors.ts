"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { idField, parseForm, requireAdmin } from "@/lib/forms";
import { resolveAllErrors, resolveError } from "@/lib/errors";

export async function resolveErrorAction(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  await resolveError(parsed.data.id as number);
  revalidatePath("/", "layout");
}

export async function resolveAllErrorsAction() {
  await requireAdmin();
  await resolveAllErrors();
  revalidatePath("/", "layout");
}
