"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { fetchBggThings } from "@/lib/bgg";
import { bggBaseOf } from "@/lib/expansions";
import { requireAdmin, type ActionState } from "@/lib/forms";

/** Link the ticked "gameId:parentId" suggestions. Everything is re-validated here (never trusts the form). */
export async function applyExpansionLinks(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const pairs = fd.getAll("link").map(String).map((v) => v.split(":").map(Number)).filter((p) => p.length === 2 && p.every((n) => Number.isInteger(n) && n > 0));
  if (pairs.length === 0) return { error: "Tick at least one link." };
  const db = await getDb();
  const all = await db.select().from(schema.games);
  const byId = new Map(all.map((g) => [g.id, g]));
  let done = 0;
  for (const [gid, pid] of pairs) {
    const g = byId.get(gid);
    const p = byId.get(pid);
    if (!g || !p || g.id === p.id || p.parentGameId != null || p.isExpansion) continue;
    if (all.some((x) => x.parentGameId === g.id)) continue; // g has its own expansions, can't become one
    await db.update(schema.games).set({ parentGameId: p.id, isExpansion: true }).where(eq(schema.games.id, g.id));
    byId.set(g.id, { ...g, parentGameId: p.id, isExpansion: true });
    done++;
  }
  revalidatePath("/", "layout");
  return { ok: true, message: `Linked ${done} expansion${done === 1 ? "" : "s"}.` };
}

/** Exact links from BoardGameGeek: item type sets isExpansion, inbound boardgameexpansion links give the base. Needs BGG_API_TOKEN. */
export async function linkExpansionsFromBgg(): Promise<ActionState> {
  await requireAdmin();
  const token = process.env.BGG_API_TOKEN;
  if (!token) return { error: "BGG_API_TOKEN is not set. The name-based suggestions below still work." };
  const db = await getDb();
  const all = await db.select().from(schema.games);
  const withId = all.filter((g) => g.bggId != null);
  if (withId.length === 0) return { error: "None of your games have a BoardGameGeek id yet. Import from BGG or use “Fill details from BGG” first." };
  try {
    const things = await fetchBggThings(withId.map((g) => g.bggId as number), token);
    const known = new Set(withId.map((g) => g.bggId as number));
    const byBgg = new Map(withId.map((g) => [g.bggId as number, g]));
    let flagged = 0;
    let linked = 0;
    for (const g of withId) {
      const t = things.get(g.bggId as number);
      if (!t) continue;
      const patch: { isExpansion?: boolean; parentGameId?: number } = {};
      if (t.isExpansion && !g.isExpansion) patch.isExpansion = true;
      if (t.isExpansion && g.parentGameId == null) {
        const baseBgg = bggBaseOf((t.baseBggIds ?? []).map((id) => ({ id, inbound: true })), known);
        const base = baseBgg != null ? byBgg.get(baseBgg) : undefined;
        if (base && !base.isExpansion && base.id !== g.id) patch.parentGameId = base.id;
      }
      if (Object.keys(patch).length) {
        await db.update(schema.games).set(patch).where(eq(schema.games.id, g.id));
        if (patch.isExpansion) flagged++;
        if (patch.parentGameId) linked++;
      }
    }
    revalidatePath("/", "layout");
    return { ok: true, message: `BGG: marked ${flagged} as expansions and linked ${linked} to their base game.` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "BoardGameGeek lookup failed." };
  }
}
