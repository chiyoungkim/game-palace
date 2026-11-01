import { z } from "zod";

export type ActionState = { error?: string; ok?: boolean; message?: string; data?: unknown } | null;

export const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());

export const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null),
  z.string().nullable(),
);

export const reqStr = (label: string) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim() : ""), z.string().min(1, `${label} is required`));

export const optInt = z.preprocess(
  (v) => (v == null || v === "" ? null : Number(v)),
  z.number().int().nullable(),
);

/** Optional decimal (e.g. complexity 2.45); blank -> null. */
export const optDecimal = z.preprocess(
  (v) => (v == null || (typeof v === "string" && v.trim() === "") ? null : Number(v)),
  z.number().finite().nullable(),
);

export const reqInt = (label: string, min = 0) =>
  z.preprocess(
    (v) => (v == null || v === "" ? NaN : Number(v)),
    z.number({ error: `${label} must be a number` }).int(`${label} must be a whole number`).min(min, `${label} must be at least ${min}`),
  );

export const idField = z.preprocess((v) => (v == null || v === "" ? null : Number(v)), z.number().int().positive().nullable());

export const localDateTime = (label: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : ""),
    z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, `${label} is required`),
  );

export const localDate = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date").nullable(),
);

export function formObject(fd: FormData): Record<string, FormDataEntryValue | FormDataEntryValue[]> {
  const out: Record<string, FormDataEntryValue | FormDataEntryValue[]> = {};
  for (const key of new Set(fd.keys())) {
    const all = fd.getAll(key);
    out[key] = all.length > 1 ? all : all[0];
  }
  return out;
}

export function parseForm<S extends z.ZodType>(
  schema: S,
  fd: FormData,
): { ok: true; data: z.output<S> } | { ok: false; error: string } {
  const res = schema.safeParse(formObject(fd));
  if (res.success) return { ok: true, data: res.data };
  const issue = res.error.issues[0];
  return { ok: false, error: issue?.message ?? "Invalid input" };
}

export { requireAdmin } from "./authz";
