"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { loadHouse } from "@/lib/data";
import { resolveGameTarget } from "@/lib/expansions-data";
import { warningsForRequest } from "@/lib/gamewarn";
import { checkbox, idField, localDate, optDecimal, optInt, optStr, parseForm, reqStr, requireAdmin, type ActionState } from "@/lib/forms";
import { lockAfterEdit } from "@/lib/bgg-fields";
import { dayKey } from "@/lib/time";
import { saveUpload } from "@/lib/uploads";

const refresh = () => revalidatePath("/", "layout");

const gameForm = z.object({
  id: idField,
  name: reqStr("Name"),
  kind: z.enum(["board", "mtg_deck", "video", "other"]),
  minPlayers: optInt,
  maxPlayers: optInt,
  playTimeMinutes: optInt,
  complexity: optDecimal.refine((v) => v == null || (v >= 1 && v <= 5), "Complexity is 1 to 5").transform((v) => (v == null ? null : Math.round(v * 100) / 100)),
  tags: optStr,
  description: optStr,
  imageUrl: optStr,
  bggId: optInt,
  yearPublished: optInt,
  bggSync: checkbox,
  location: optStr,
  conditionNotes: optStr,
  available: checkbox,
  isExpansion: checkbox,
  parentGameId: idField,
});

export async function saveGame(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(gameForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  if (d.minPlayers != null && d.maxPlayers != null && d.minPlayers > d.maxPlayers) {
    return { error: "Min players cannot exceed max players." };
  }
  let imageUrl = d.imageUrl;
  const file = fd.get("imageFile");
  if (file instanceof File && file.size > 0) {
    try {
      imageUrl = await saveUpload(file);
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Upload failed" };
    }
  }
  const { id, tags, ...rest } = d;
  const dbx = await getDb();
  const parentGameId = rest.parentGameId;
  if (parentGameId != null) {
    const parent = (await dbx.select().from(schema.games).where(eq(schema.games.id, parentGameId)))[0];
    if (!parent || parent.id === id) return { error: "Choose a different base game." };
    if (parent.parentGameId != null) return { error: `${parent.name} is itself an expansion; pick its base game.` };
    if (id) {
      const kids = await dbx.select({ id: schema.games.id }).from(schema.games).where(eq(schema.games.parentGameId, id));
      if (kids.length > 0) return { error: "This game has expansions of its own, so it can't become an expansion." };
    }
  }
  const values = {
    ...rest,
    parentGameId,
    isExpansion: rest.isExpansion || parentGameId != null,
    imageUrl,
    tags: (tags ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
  };
  const db = await getDb();
  let gameId = id;
  const synced = { bggSync: rest.bggSync && rest.bggId != null };
  if (gameId) {
    // a BGG-sourced field the admin just changed by hand becomes theirs: lock it so refreshes leave it alone
    const before = (await db.select().from(schema.games).where(eq(schema.games.id, gameId)))[0];
    const bggLockedFields = before ? lockAfterEdit(before, values) : [];
    await db.update(schema.games).set({ ...values, ...synced, bggLockedFields }).where(eq(schema.games.id, gameId));
  } else {
    const [row] = await db.insert(schema.games).values({ ...values, ...synced }).returning({ id: schema.games.id });
    gameId = row.id;
  }
  refresh();
  redirect(`/library?game=${gameId}`);
}

export async function deleteGame(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.games).where(eq(schema.games.id, parsed.data.id as number));
  refresh();
  redirect("/library");
}

const requestForm = z.object({
  gameId: idField.refine((v) => v != null, "Pick a game"),
  kind: z.enum(["suggest", "reserve"]),
  requestedById: idField.refine((v) => v != null, "Pick who is asking"),
  stayId: idField,
  eventId: idField,
  forDate: localDate,
  note: optStr,
});

const expansionList = (fd: FormData) => fd.getAll("expansionIds").map(Number).filter((n) => Number.isInteger(n) && n > 0);

export async function createGameRequest(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(requestForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  let forDate = d.forDate;
  if (d.kind === "reserve") {
    if (!forDate && d.stayId) {
      const house = await loadHouse();
      const stay = house.stays.find((s) => s.id === d.stayId);
      if (stay) forDate = dayKey(stay.arriveAt, house.settings.timezone);
    }
    if (!forDate) return { error: "Choose a date (or a stay) to reserve the game for." };
  }
  const db = await getDb();
  const target = await resolveGameTarget(d.gameId as number, expansionList(fd));
  if (!target) return { error: "Game not found." };
  await db.insert(schema.gameRequests).values({
    gameId: target.gameId,
    expansionIds: target.expansionIds,
    requestedById: d.requestedById as number,
    kind: d.kind,
    stayId: d.stayId,
    eventId: d.eventId,
    forDate,
    note: d.note,
    status: "pending",
  });
  refresh();
  return { ok: true, message: d.kind === "reserve" ? "Reservation requested." : "Suggestion added." };
}

const decideForm = z.object({
  id: idField.refine((v) => v != null),
  decision: z.enum(["approved", "declined", "cancelled"]),
  override: checkbox,
});

export async function decideGameRequest(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(decideForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const db = await getDb();
  const req = (await db.select().from(schema.gameRequests).where(eq(schema.gameRequests.id, parsed.data.id as number)))[0];
  if (!req) return { error: "Request not found." };
  if (parsed.data.decision === "approved") {
    const warnings = await warningsForRequest(req.id);
    if (warnings.length > 0 && !parsed.data.override) {
      return { error: "Review the warnings and tick “Approve anyway” to continue." };
    }
  }
  await db.update(schema.gameRequests).set({ status: parsed.data.decision }).where(eq(schema.gameRequests.id, req.id));
  refresh();
  return { ok: true };
}
