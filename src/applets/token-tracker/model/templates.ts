import { uid } from "./ids";
import { COMMON_TOKENS, LIMITS, type TokenTemplate } from "./types";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const taken = (list: TokenTemplate[], name: string, exceptId?: string) =>
  COMMON_TOKENS.some((p) => p.name.toLowerCase() === name.toLowerCase()) || list.some((t) => t.id !== exceptId && t.name.toLowerCase() === name.toLowerCase());

export function addTemplate(list: TokenTemplate[], t: Omit<TokenTemplate, "id">): Result<TokenTemplate[]> {
  const name = t.name.trim().slice(0, LIMITS.maxName);
  if (!name) return { ok: false, error: "Give the token a name." };
  if (taken(list, name)) return { ok: false, error: `You already have a token called "${name}".` };
  if (list.length >= LIMITS.maxTemplates) return { ok: false, error: "That's the most presets you can save." };
  return { ok: true, value: [...list, { ...t, name, id: uid() }] };
}
export function updateTemplate(list: TokenTemplate[], id: string, patch: Partial<Omit<TokenTemplate, "id">>): Result<TokenTemplate[]> {
  const cur = list.find((t) => t.id === id);
  if (!cur) return { ok: false, error: "That preset no longer exists." };
  const name = (patch.name ?? cur.name).trim().slice(0, LIMITS.maxName);
  if (!name) return { ok: false, error: "Give the token a name." };
  if (taken(list, name, id)) return { ok: false, error: `You already have a token called "${name}".` };
  return { ok: true, value: list.map((t) => (t.id === id ? { ...t, ...patch, name } : t)) };
}
export const removeTemplate = (list: TokenTemplate[], id: string): TokenTemplate[] => list.filter((t) => t.id !== id);
