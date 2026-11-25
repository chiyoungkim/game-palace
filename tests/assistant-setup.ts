import path from "node:path";
import type { ModelClient, ModelParams, ModelResponse, ToolUseBlock } from "@/lib/ai/model";

export const DAY = 86400_000;
export const NOW = new Date("2026-11-25T17:00:00Z"); // a Wednesday, 12:00 in New York

export const usage = { inputTokens: 1000, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 };
export const say = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stopReason: "end_turn", usage });
let n = 0;
export const callTool = (name: string, input: Record<string, unknown> = {}, lead?: string): ModelResponse => ({
  content: [...(lead ? [{ type: "text" as const, text: lead }] : []), { type: "tool_use", id: `toolu_t${++n}`, name, input } as ToolUseBlock],
  stopReason: "tool_use",
  usage,
});

export type Step = ModelResponse | Error | ((p: ModelParams) => ModelResponse | Promise<ModelResponse>);
/** A model that plays back a script and records every request it was sent. */
export function scripted(steps: Step[]): ModelClient & { calls: ModelParams[]; left: () => number } {
  const calls: ModelParams[] = [];
  let i = 0;
  return {
    calls,
    left: () => steps.length - i,
    async respond(p, onText) {
      calls.push(JSON.parse(JSON.stringify(p)));
      const s = steps[i++];
      if (!s) throw new Error("script exhausted");
      if (s instanceof Error) throw s;
      const r = typeof s === "function" ? await s(p) : s;
      for (const b of r.content) if (b.type === "text") onText?.(b.text);
      return r;
    },
  };
}

export async function bootDb() {
  process.env.PGLITE_DIR = "memory://";
  process.env.SESSION_SECRET = "test-secret-test-secret-123456";
  delete process.env.ADMIN_EMAILS;
  delete process.env.AI_FAKE_MODEL;
  delete process.env.ANTHROPIC_API_KEY;
  const dbmod = await import("@/db");
  const db = await dbmod.getDb();
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
  return { db, schema: dbmod.schema };
}

/** The house: Ada (admin), Bo (visitor staying now, partner Cy), Cy, Dee (no stay), rooms, events, games, guide and notes. */
export async function seedHouse(db: Awaited<ReturnType<typeof bootDb>>["db"], schema: Awaited<ReturnType<typeof bootDb>>["schema"]) {
  const { ensureSettings } = await import("@/lib/data");
  await ensureSettings();
  const users = await db.insert(schema.users).values([
    { name: "Ada Admin", email: "ada@example.com", role: "admin" },
    { name: "Bo Visitor", email: "bo@example.com", role: "visitor" },
    { name: "Cy Visitor", email: "cy@example.com", role: "visitor" },
    { name: "Dee Visitor", email: "dee@example.com", role: "visitor" },
    { name: "Eve Elsewhere", email: "eve@example.com", role: "visitor" },
  ]).returning();
  const id = Object.fromEntries(users.map((u) => [u.name.split(" ")[0], u.id])) as Record<"Ada" | "Bo" | "Cy" | "Dee" | "Eve", number>;
  await db.update(schema.users).set({ partnerUserId: id.Cy }).where((await import("drizzle-orm")).eq(schema.users.id, id.Bo));
  await db.update(schema.users).set({ partnerUserId: id.Bo }).where((await import("drizzle-orm")).eq(schema.users.id, id.Cy));
  const [den, mias] = await db.insert(schema.rooms).values([{ name: "The Den", sleeps: 2, kind: "house" }, { name: "Mia's place", kind: "external", locationLabel: "Mia's place", address: "1 Secret St" }]).returning();
  const t = (d: number) => new Date(NOW.getTime() + d * DAY);
  const stays = await db.insert(schema.stays).values([
    { guestId: id.Bo, roomId: den.id, arriveAt: t(-1), departAt: t(2), status: "approved", visibility: "public" },
    { guestId: id.Cy, roomId: den.id, arriveAt: t(8), departAt: t(10), status: "approved", visibility: "private" },
    { guestId: id.Dee, roomId: den.id, arriveAt: t(8), departAt: t(9), status: "requested", visibility: "public" },
    { guestId: id.Eve, roomId: mias.id, arriveAt: t(-1), departAt: t(2), status: "approved", visibility: "public" },
  ]).returning();
  await db.insert(schema.stayGuests).values([
    { stayId: stays[0].id, userId: id.Bo, isPrimary: true, sortOrder: 0 },
    { stayId: stays[1].id, userId: id.Cy, isPrimary: true, sortOrder: 0 },
    { stayId: stays[2].id, userId: id.Dee, isPrimary: true, sortOrder: 0 },
    { stayId: stays[3].id, userId: id.Eve, isPrimary: true, sortOrder: 0 },
  ]);
  const events = await db.insert(schema.events).values([
    { title: "Game night", kind: "game_night", startAt: t(3), endAt: t(3.2), status: "confirmed", visibility: "public" },
    { title: "Secret surprise party", kind: "party", startAt: t(4), endAt: t(4.2), status: "confirmed", visibility: "private" },
    { title: "Admins only planning", kind: "other", startAt: t(5), endAt: t(5.2), status: "confirmed", visibility: "admins_only" },
  ]).returning();
  const games = await db.insert(schema.games).values([
    { name: "Wingspan", kind: "board", minPlayers: 1, maxPlayers: 5, playTimeMinutes: 70, complexity: 2.4, tags: ["engine"], location: "Living room shelf SECRET-LOC", conditionNotes: "box dented SECRET-COND" },
    { name: "Codenames", kind: "board", minPlayers: 4, maxPlayers: 8, playTimeMinutes: 20, complexity: 1, tags: ["party"], location: "Den shelf SECRET-LOC" },
  ]).returning();
  await db.insert(schema.houseGuideSections).values([
    { title: "Wi-Fi", body: "Network palace-guest, password on the fridge", sortOrder: 1, visibility: "everyone_signed_in" },
    { title: "Door code", body: "The code is 4821", sortOrder: 2, visibility: "staying_guests" },
    { title: "Host notes", body: "Spare linens in hall closet HOST-ONLY-SECRET", sortOrder: 3, visibility: "admins_only" },
  ]);
  const brain = await import("@/lib/brain");
  await brain.createNote({ title: "Grill help", body: "Propane tank lives by the grill", tags: ["house"], visibility: "everyone_signed_in" }, id.Ada);
  await brain.createNote({ title: "Surprise plan", body: "Order the cake from Prantl SECRET-NOTE", tags: ["party"], visibility: "admins_only" }, id.Ada);
  return { id, den, mias, stays, events, games, t };
}
