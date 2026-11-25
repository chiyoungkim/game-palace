"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { suggestTags } from "@/lib/ai/autotag";
import { aiEnabled } from "@/lib/ai/config";
import { VISIBILITIES, addTab, bulkUpdate, createNote, deleteNotes, getNote, normalizeTags, removeTab, updateNote, type NoteRow } from "@/lib/brain";
import { requireAdmin } from "@/lib/forms";

const refresh = () => revalidatePath("/", "layout");

export type NoteResult = { ok: true; note: NoteRow; tagged?: string[] } | { ok: false; error: string };
export type PlainResult = { ok: true; changed?: number } | { ok: false; error: string };
export type TagResult = { ok: true; tags: string[]; fresh: string[] } | { ok: false; error: string };
export interface NoteDraft { title?: string | null; body: string; tags?: string[]; visibility?: string; autoTag?: boolean }

const visibility = z.enum(VISIBILITIES as [string, ...string[]]);
const id = z.number().int().positive();
const fail = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "Something went wrong." });

/** Quick capture. With `autoTag` (and an API key) suggested tags are added, existing tags first. */
export async function captureNote(draft: NoteDraft): Promise<NoteResult> {
  const me = await requireAdmin();
  const parsed = z.object({ title: z.string().max(400).nullish(), body: z.string().min(1, "Write something first.").max(40_000), tags: z.array(z.string().max(100)).max(40).optional(), visibility: visibility.optional(), autoTag: z.boolean().optional() }).safeParse(draft);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid note." };
  const d = parsed.data;
  try {
    let tags = normalizeTags(d.tags ?? []);
    let tagged: string[] | undefined;
    if (d.autoTag && aiEnabled()) {
      const s = await suggestTags({ userId: me.id, title: d.title, body: d.body });
      if (s.ok) {
        tags = normalizeTags([...tags, ...s.tags]);
        tagged = s.tags;
      }
    }
    const note = await createNote({ title: d.title, body: d.body, tags, visibility: (d.visibility as NoteRow["visibility"]) ?? "admins_only" }, me.id);
    refresh();
    return { ok: true, note, tagged };
  } catch (e) {
    return fail(e);
  }
}

export interface NotePatch { title?: string | null; body?: string; tags?: string[]; visibility?: string; pinned?: boolean; archived?: boolean }

export async function saveNote(noteId: number, patch: NotePatch): Promise<NoteResult> {
  await requireAdmin();
  const parsed = z.object({ id, patch: z.object({ title: z.string().max(400).nullish(), body: z.string().max(40_000).optional(), tags: z.array(z.string().max(100)).max(40).optional(), visibility: visibility.optional(), pinned: z.boolean().optional(), archived: z.boolean().optional() }) }).safeParse({ id: noteId, patch });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid note." };
  try {
    const note = await updateNote(parsed.data.id, parsed.data.patch as Parameters<typeof updateNote>[1]);
    if (!note) return { ok: false, error: "That note no longer exists." };
    refresh();
    return { ok: true, note };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteNote(noteId: number): Promise<PlainResult> {
  await requireAdmin();
  if (!id.safeParse(noteId).success) return { ok: false, error: "Invalid note." };
  const n = await deleteNotes([noteId]);
  refresh();
  return n ? { ok: true, changed: n } : { ok: false, error: "That note no longer exists." };
}

export type BulkRequest =
  | { op: "add_tag"; tag: string }
  | { op: "remove_tag"; tag: string }
  | { op: "visibility"; visibility: string }
  | { op: "archive" }
  | { op: "restore" }
  | { op: "delete" };

/** One change for many notes at once (the bulk bar). */
export async function bulkNotes(noteIds: number[], req: BulkRequest): Promise<PlainResult> {
  await requireAdmin();
  const ids = z.array(id).min(1, "Select some notes first.").max(500).safeParse(noteIds);
  if (!ids.success) return { ok: false, error: ids.error.issues[0]?.message ?? "Select some notes first." };
  try {
    let changed = 0;
    if (req.op === "delete") changed = await deleteNotes(ids.data);
    else if (req.op === "visibility") {
      const v = visibility.safeParse(req.visibility);
      if (!v.success) return { ok: false, error: "Choose who can see these notes." };
      changed = await bulkUpdate(ids.data, { op: "visibility", visibility: v.data as NoteRow["visibility"] });
    } else if (req.op === "add_tag" || req.op === "remove_tag") changed = await bulkUpdate(ids.data, { op: req.op, tag: String(req.tag ?? "").slice(0, 100) });
    else changed = await bulkUpdate(ids.data, { op: req.op });
    refresh();
    return { ok: true, changed };
  } catch (e) {
    return fail(e);
  }
}

/** "Suggest tags" on a note (or on text that isn't saved yet). Counts toward the AI budget. */
export async function suggestNoteTags(input: { id?: number; title?: string | null; body?: string }): Promise<TagResult> {
  const me = await requireAdmin();
  if (!aiEnabled()) return { ok: false, error: "Add ANTHROPIC_API_KEY in Vercel to turn this on." };
  let title = input.title ?? null;
  let body = input.body ?? "";
  if (input.id) {
    const n = await getNote(input.id);
    if (!n) return { ok: false, error: "That note no longer exists." };
    title = n.title;
    body = n.body;
  }
  if (!body.trim()) return { ok: false, error: "Write something first." };
  return suggestTags({ userId: me.id, title, body });
}

export async function addSavedTab(input: { name: string; query?: string; tags?: string[]; visibility?: string | null }): Promise<PlainResult> {
  await requireAdmin();
  const parsed = z.object({ name: z.string().min(1, "Give the tab a name.").max(80), query: z.string().max(400).optional(), tags: z.array(z.string().max(100)).max(12).optional(), visibility: visibility.nullish() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid tab." };
  try {
    await addTab({ ...parsed.data, visibility: (parsed.data.visibility ?? null) as NoteRow["visibility"] | null });
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function removeSavedTab(tabId: number): Promise<PlainResult> {
  await requireAdmin();
  if (!id.safeParse(tabId).success) return { ok: false, error: "Invalid tab." };
  await removeTab(tabId);
  refresh();
  return { ok: true };
}

/** "Save as note" on an assistant answer: an admins-only note tagged ai-answer. */
export async function saveAnswerAsNote(text: string): Promise<NoteResult> {
  const me = await requireAdmin();
  const body = String(text ?? "").trim();
  if (!body) return { ok: false, error: "There is nothing to save." };
  try {
    const first = body.split("\n").find((l) => l.trim())?.replace(/[*_#`>-]/g, "").trim().slice(0, 60);
    const note = await createNote({ title: first || "Assistant answer", body, tags: ["ai-answer"], visibility: "admins_only" }, me.id);
    refresh();
    return { ok: true, note };
  } catch (e) {
    return fail(e);
  }
}
