import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type Db } from "@/db";
import { autoCompleteOccurrence } from "@/lib/chore-auto";
import { nextDue } from "@/lib/chores";
import { ensureSettings, isSpaceId, loadHouse, ruleContext, toStayLike, type Stay } from "@/lib/data";
import { calendarTouched } from "@/lib/gcal-sync";
import { bggSearch, fetchBggThings, parseBggInput } from "@/lib/bgg";
import { choreTotal, donePoints, tickPoints } from "@/lib/gpp";
import { earn, isOptedIn } from "@/lib/gpp-data";
import { AISLES, guessAisle, parseIngredientLine, parseIngredients } from "@/lib/ingredients";
import { regenerateGroceryList } from "@/lib/kitchen-data";
import { currentWeekStart, mondayOf } from "@/lib/meals";
import { checkStay, hasBlock } from "@/lib/rules";
import { notifyPollOpened } from "@/lib/polls-run";
import { guestRows, normalizeGuests, writeStayGuests, type GuestInput } from "@/lib/stay-guests";
import { syncCleaning } from "@/lib/sync";
import { dayKey, parseLocalInput } from "@/lib/time";
import { DATE_HINT, parseInstant, ToolError, when, writeTool, type Ctx } from "./tool";
import { createNote } from "@/lib/brain";
import { noteView, stayView } from "./views";

const weekField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "yyyy-MM-dd").optional().describe("Any day in the week (yyyy-MM-dd); weeks start on Monday. Defaults to this week.");
const weekOf = (raw: string | undefined, ctx: Ctx) => (raw ? mondayOf(raw) : currentWeekStart(ctx.now, ctx.tz));
const warnView = (ws: { code: string; severity: string; message: string }[]) => ws.map((w) => ({ code: w.code, severity: w.severity, message: w.message }));
const clip = (s: string | undefined | null, n: number) => (s ? s.trim().slice(0, n) : null) || null;

/** The occurrence a chore is working on right now (never an old or future one). */
async function currentOccurrence(db: Db, chore: typeof schema.chores.$inferSelect, ctx: Ctx) {
  const comps = await db.select().from(schema.choreCompletions).where(eq(schema.choreCompletions.choreId, chore.id));
  const due = nextDue(chore, comps, ctx.now, ctx.tz);
  if (!due.dueDay || due.state === "snoozed" || due.state === "inactive" || due.state === "done") throw new ToolError(`"${chore.title}" is not due right now (${due.state}).`);
  return due.dueDay;
}

const creditField = z.union([z.number().int().positive(), z.literal("none")]).optional().describe("Who earns the points: a person id, or \"none\". Defaults to the person who connected Claude.");
async function resolveCreditTo(creditTo: number | "none" | undefined, ctx: Ctx): Promise<number | null> {
  if (creditTo === "none") return null;
  const id = creditTo ?? ctx.userId;
  const db = await getDb();
  const u = (await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, id)))[0];
  if (!u) throw new ToolError("That person does not exist.");
  return (await isOptedIn(id)) ? id : null;
}

export const writeTools = [
  writeTool({
    name: "create_stay",
    title: "Create a stay",
    description:
      "Add a guest stay. `guests` lists everyone staying: the first must be a person with an account (the main guest); others can be accounts ({userId}) or just names ({name}). Several people can share a room (its size is only a suggestion), which shows as a warning. status 'approved' (default) books it right away unless a blocking conflict exists (then nothing is created); 'requested' creates it as a pending stay for the admin to review in the app. Warnings are always returned.",
    input: {
      guests: z.array(z.object({ userId: z.number().int().positive().optional(), name: z.string().max(60).optional() })).min(1).max(30),
      roomId: z.number().int().positive().optional().describe("A bookable room id from list_rooms"),
      arriveAt: z.string().describe(`Arrival: ${DATE_HINT}`),
      departAt: z.string().describe(`Departure: ${DATE_HINT}`),
      notes: z.string().max(2000).optional().describe("Host notes (visible to admins only)"),
      status: z.enum(["approved", "requested"]).default("approved"),
    },
    async run(a, ctx) {
      const house = await loadHouse();
      const arriveAt = parseInstant(a.arriveAt, ctx.tz);
      const departAt = parseInstant(a.departAt, ctx.tz);
      if (departAt <= arriveAt) throw new ToolError("Departure must be after arrival.");
      const people = normalizeGuests(a.guests.map((g): GuestInput => (g.userId ? { userId: g.userId } : { name: g.name ?? "" })));
      const first = people[0];
      if (!first || !("userId" in first)) throw new ToolError("The first guest must be a person with an account (userId): they are the main guest.");
      const memberIds = people.filter((p): p is { userId: number } => "userId" in p).map((p) => p.userId);
      if (memberIds.some((id) => !house.userById.has(id))) throw new ToolError("One of the guests (userId) does not exist. Use list_people to find ids.");
      if (a.roomId != null) {
        if (await isSpaceId(a.roomId)) throw new ToolError("That is a space (kitchen, bathroom…), not a bookable room.");
        if (!house.roomById.has(a.roomId)) throw new ToolError("That room does not exist. Use list_rooms.");
      }
      const probe: Stay = {
        id: -1, guestId: first.userId, partnerGuestId: null, roomId: a.roomId ?? null, arriveAt, departAt, status: a.status, visibility: "public", bringingDog: false, dogCount: 0,
        eventId: null, eventOccurrenceStart: null, pickupNeeded: false, pickupDetails: null, earlyCheckin: false, lateCheckout: false, dietaryNotes: null, plusOneNotes: null, guestNotes: null,
        hostNotes: clip(a.notes, 2000), preferredRoomId: null, staysElsewhere: false, elsewhereLabel: null, elsewhereAddress: null, source: "host", decidedAt: null, createdAt: ctx.now, updatedAt: ctx.now,
        guests: guestRows(people, first.userId),
      };
      const warnings = checkStay(toStayLike(probe, house.userById, house.roomById), ruleContext(house, probe));
      if (a.status === "approved" && hasBlock(warnings)) {
        return { created: false, reason: "Blocked: cannot approve while a blocking conflict exists. Nothing was created. Fix the dates/room, or create it with status 'requested'.", warnings: warnView(warnings) };
      }
      const db = await getDb();
      const { id: _id, guests: _g, ...values } = probe;
      void _id; void _g;
      const [row] = await db.insert(schema.stays).values({ ...values, decidedAt: a.status === "approved" ? ctx.now : null }).returning({ id: schema.stays.id });
      const saved = await writeStayGuests(row.id, people, first.userId);
      if (!saved.ok) throw new ToolError(saved.error);
      await syncCleaning();
      await calendarTouched("stays");
      const fresh = await loadHouse();
      const stay = fresh.stays.find((s) => s.id === row.id)!;
      return { created: true, stay: stayView(stay, fresh, ctx), warnings: warnView(warnings) };
    },
  }),
  writeTool({
    name: "tick_chore_items",
    title: "Tick chore checklist items",
    description: "Tick checklist items of a chore's current occurrence (ids from get_this_week_chores). Already-ticked items are left alone. Points are earned per item by `creditTo`. When the last item is ticked the chore is completed automatically (if that setting is on).",
    idempotent: true,
    input: { choreId: z.number().int().positive(), itemIds: z.array(z.string().min(1).max(60)).min(1).max(100), creditTo: creditField },
    async run(a, ctx) {
      const db = await getDb();
      const chore = (await db.select().from(schema.chores).where(eq(schema.chores.id, a.choreId)))[0];
      if (!chore) throw new ToolError("Chore not found.");
      if (chore.checklist.length === 0) throw new ToolError("This chore has no checklist. Use complete_chore.");
      const occurrence = await currentOccurrence(db, chore, ctx);
      const credit = await resolveCreditTo(a.creditTo, ctx);
      const settings = await ensureSettings();
      const have = new Set((await db.select({ itemId: schema.choreChecklistProgress.itemId }).from(schema.choreChecklistProgress).where(and(eq(schema.choreChecklistProgress.choreId, chore.id), eq(schema.choreChecklistProgress.occurrenceKey, occurrence)))).map((r) => r.itemId));
      const known = new Map(chore.checklist.map((i) => [i.id, i]));
      const ticked: string[] = [], already: string[] = [], unknown: string[] = [];
      let gpp = 0;
      for (const id of [...new Set(a.itemIds)]) {
        const item = known.get(id);
        if (!item) { unknown.push(id); continue; }
        if (have.has(id)) { already.push(id); continue; }
        const [row] = await db.insert(schema.choreChecklistProgress).values({ choreId: chore.id, occurrenceKey: occurrence, itemId: id, doneById: ctx.userId, creditedUserId: credit }).onConflictDoNothing().returning({ id: schema.choreChecklistProgress.id });
        if (!row) { already.push(id); continue; }
        ticked.push(id);
        const pts = tickPoints(settings, { points: chore.points, pointsPerItem: chore.pointsPerItem, checklistLength: chore.checklist.length }, item);
        if (credit && pts > 0 && (await earn({ userId: credit, points: pts, sourceType: "checklist_item", sourceId: row.id, createdById: ctx.userId }))) gpp += pts;
      }
      const completion = ticked.length ? await autoCompleteOccurrence(chore, occurrence, { credit: { userId: credit }, createdById: ctx.userId }) : null;
      return { chore: chore.title, occurrence, ticked, alreadyTicked: already, unknownItemIds: unknown, completedChore: completion != null, gppEarned: gpp, creditedTo: credit };
    },
  }),
  writeTool({
    name: "complete_chore",
    title: "Mark a chore done",
    description: "Complete a chore's current occurrence (the same as tapping Done; any unticked checklist items are ticked). The next occurrence is scheduled as usual.",
    input: { choreId: z.number().int().positive(), creditTo: creditField, note: z.string().max(500).optional() },
    async run(a, ctx) {
      const db = await getDb();
      const chore = (await db.select().from(schema.chores).where(eq(schema.chores.id, a.choreId)))[0];
      if (!chore) throw new ToolError("Chore not found.");
      const occurrence = await currentOccurrence(db, chore, ctx);
      const existing = await db.select({ id: schema.choreCompletions.id }).from(schema.choreCompletions).where(and(eq(schema.choreCompletions.choreId, chore.id), eq(schema.choreCompletions.forDate, occurrence)));
      if (existing.length) throw new ToolError("This occurrence is already done.");
      const credit = await resolveCreditTo(a.creditTo, ctx);
      const settings = await ensureSettings();
      let tickedIds: string[] = [];
      if (chore.checklist.length > 0) {
        const have = await db.select({ itemId: schema.choreChecklistProgress.itemId }).from(schema.choreChecklistProgress).where(and(eq(schema.choreChecklistProgress.choreId, chore.id), eq(schema.choreChecklistProgress.occurrenceKey, occurrence)));
        const ids = new Set(chore.checklist.map((i) => i.id));
        tickedIds = have.filter((h) => ids.has(h.itemId)).map((h) => h.itemId);
      }
      const points = donePoints(settings, { points: chore.points, pointsPerItem: chore.pointsPerItem, checklistLength: chore.checklist.length, checklist: chore.checklist }, tickedIds);
      if (chore.checklist.length > 0) await db.insert(schema.choreChecklistProgress).values(chore.checklist.map((i) => ({ choreId: chore.id, occurrenceKey: occurrence, itemId: i.id, doneById: ctx.userId }))).onConflictDoNothing();
      const [comp] = await db.insert(schema.choreCompletions).values({ choreId: chore.id, doneByUserId: ctx.userId, note: clip(a.note, 500), forDate: occurrence, creditedUserId: credit, pointsAwarded: points }).returning({ id: schema.choreCompletions.id });
      await earn({ userId: credit, points, sourceType: "chore_completion", sourceId: comp.id, createdById: ctx.userId });
      await db.update(schema.chores).set({ snoozedUntil: null }).where(eq(schema.chores.id, chore.id));
      await calendarTouched("chores");
      return { completed: chore.title, occurrence, gppAwarded: credit ? points : 0, creditedTo: credit, worth: choreTotal(settings, { points: chore.points, pointsPerItem: chore.pointsPerItem, checklistLength: chore.checklist.length, checklist: chore.checklist }) };
    },
  }),
  writeTool({
    name: "snooze_chore",
    title: "Snooze a chore",
    description: "Hide a chore from This week until a later date (it comes back on that day).",
    idempotent: true,
    input: { choreId: z.number().int().positive(), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "yyyy-MM-dd") },
    async run(a, ctx) {
      const today = dayKey(ctx.now, ctx.tz);
      if (a.until <= today) throw new ToolError("`until` must be after today.");
      const db = await getDb();
      const chore = (await db.select({ id: schema.chores.id, title: schema.chores.title }).from(schema.chores).where(eq(schema.chores.id, a.choreId)))[0];
      if (!chore) throw new ToolError("Chore not found.");
      await db.update(schema.chores).set({ snoozedUntil: parseLocalInput(a.until, ctx.tz) }).where(eq(schema.chores.id, chore.id));
      await calendarTouched("chores");
      return { snoozed: chore.title, until: a.until };
    },
  }),
  writeTool({
    name: "add_grocery_items",
    title: "Add grocery items",
    description: "Add items to a week's grocery list. Each item is a line like \"2 lb apples\" or \"oat milk\".",
    input: { items: z.array(z.string().min(1).max(120)).min(1).max(50), weekStart: weekField },
    async run(a, ctx) {
      const week = weekOf(a.weekStart, ctx);
      const db = await getDb();
      let list = (await db.select().from(schema.groceryLists).where(eq(schema.groceryLists.weekStart, week)))[0];
      if (!list) [list] = await db.insert(schema.groceryLists).values({ weekStart: week }).returning();
      const added: string[] = [], skipped: string[] = [];
      for (const line of a.items) {
        const p = parseIngredientLine(line);
        if (!p) { skipped.push(line); continue; }
        await db.insert(schema.groceryItems).values({ listId: list.id, name: p.name, qty: p.qty, unit: p.unit, aisle: p.aisle ?? guessAisle(p.name), manual: true, sources: ["Added by hand (Claude)"] });
        added.push(line);
      }
      return { weekStart: week, added, couldNotRead: skipped };
    },
  }),
  writeTool({
    name: "regenerate_grocery_list",
    title: "Regenerate the grocery list",
    description: "Rebuild a week's list from the meal plan, guests' favorites and staples. Items you added by hand and anything already ticked off are kept; generated lines that no longer apply are removed.",
    idempotent: true,
    destructive: true,
    input: { weekStart: weekField },
    async run(a, ctx) {
      const week = weekOf(a.weekStart, ctx);
      const r = await regenerateGroceryList(week);
      return { weekStart: week, added: r.inserted, refreshed: r.updated, removed: r.removed };
    },
  }),
  writeTool({
    name: "add_recipe",
    title: "Add a recipe",
    description: "Save a recipe. `ingredientsText` has one ingredient per line, like \"2 cups flour\".",
    input: { name: z.string().min(1).max(120), servings: z.number().int().min(1).max(100), ingredientsText: z.string().min(1).max(8000), instructions: z.string().max(20000).optional(), link: z.string().max(500).optional(), tags: z.array(z.string().max(30)).max(12).optional() },
    async run(a) {
      if (a.link && !/^https?:\/\//i.test(a.link)) throw new ToolError("link must start with http:// or https://");
      const ingredients = parseIngredients(a.ingredientsText);
      if (ingredients.length === 0) throw new ToolError("No ingredients could be read. Use one per line, like \"2 cups flour\".");
      const db = await getDb();
      const [row] = await db.insert(schema.recipes).values({ name: a.name.trim(), servings: a.servings, ingredients, instructions: clip(a.instructions, 20000), link: clip(a.link, 500), tags: (a.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean) }).returning({ id: schema.recipes.id });
      return { recipeId: row.id, name: a.name, ingredientsRead: ingredients.length, aisles: [...new Set(ingredients.map((i) => i.aisle))].filter((x) => (AISLES as readonly string[]).includes(x)) };
    },
  }),
  writeTool({
    name: "plan_meal",
    title: "Plan a meal",
    description: "Add a meal to the plan: a recipe (recipeId) or free text, on a day and slot.",
    input: { date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "yyyy-MM-dd"), slot: z.enum(["breakfast", "lunch", "dinner", "snack", "other"]), recipeId: z.number().int().positive().optional(), freeText: z.string().max(160).optional(), servings: z.number().int().min(1).max(100).optional(), notes: z.string().max(300).optional() },
    async run(a) {
      if (!a.recipeId && !a.freeText?.trim()) throw new ToolError("Give a recipeId or freeText.");
      const db = await getDb();
      if (a.recipeId && !(await db.select({ id: schema.recipes.id }).from(schema.recipes).where(eq(schema.recipes.id, a.recipeId)))[0]) throw new ToolError("Recipe not found. Use list_recipes.");
      const [row] = await db.insert(schema.mealPlanEntries).values({ date: a.date, slot: a.slot, recipeId: a.recipeId ?? null, freeText: a.recipeId ? null : clip(a.freeText, 160), servings: a.servings ?? null, notes: clip(a.notes, 300) }).returning({ id: schema.mealPlanEntries.id });
      return { entryId: row.id, date: a.date, slot: a.slot };
    },
  }),
  writeTool({
    name: "create_event",
    title: "Create an event",
    description: "Add a confirmed one-off event to the calendar.",
    input: {
      title: z.string().min(1).max(120), kind: z.enum(["game_night", "dnd", "party", "activity", "other"]),
      startAt: z.string().describe(DATE_HINT), endAt: z.string().describe(DATE_HINT),
      visibility: z.enum(["public", "private", "admins_only"]), description: z.string().max(2000).optional(), expectedHeadcount: z.number().int().min(0).max(500).optional(),
    },
    async run(a, ctx) {
      const startAt = parseInstant(a.startAt, ctx.tz), endAt = parseInstant(a.endAt, ctx.tz);
      if (endAt <= startAt) throw new ToolError("End must be after start.");
      const db = await getDb();
      const [row] = await db.insert(schema.events).values({ title: a.title.trim(), kind: a.kind, startAt, endAt, visibility: a.visibility, description: clip(a.description, 2000), expectedHeadcount: a.expectedHeadcount ?? null, status: "confirmed", recurrence: "none" }).returning({ id: schema.events.id });
      await syncCleaning();
      await calendarTouched("events");
      return { eventId: row.id, title: a.title, start: when(startAt, ctx.tz), end: when(endAt, ctx.tz) };
    },
  }),
  writeTool({
    name: "create_poll",
    title: "Create a poll",
    description: "Open a poll. kind 'options': options are text labels. kind 'dates': options are {startAt, endAt} slots. Everyone invited (or all signed-in people) is notified.",
    input: {
      title: z.string().min(1).max(120), kind: z.enum(["dates", "options"]),
      options: z.array(z.union([z.string().min(1).max(120), z.object({ startAt: z.string(), endAt: z.string() })])).min(2).max(20),
      audience: z.enum(["everyone_signed_in", "selected"]).default("everyone_signed_in"), inviteeUserIds: z.array(z.number().int().positive()).max(100).optional(),
      deadline: z.string().optional().describe(DATE_HINT), description: z.string().max(2000).optional(),
      eventKind: z.enum(["game_night", "dnd", "party", "activity", "other"]).default("game_night"),
    },
    async run(a, ctx) {
      const deadline = a.deadline ? parseInstant(a.deadline, ctx.tz) : null;
      if (deadline && deadline < ctx.now) throw new ToolError("The deadline is in the past.");
      type Opt = { startAt: Date | null; endAt: Date | null; label: string | null };
      const opts: Opt[] = [];
      for (const o of a.options) {
        if (a.kind === "options") {
          if (typeof o !== "string") throw new ToolError("For kind 'options', each option is a text label.");
          opts.push({ startAt: null, endAt: null, label: o.trim().slice(0, 120) });
        } else {
          if (typeof o === "string") throw new ToolError("For kind 'dates', each option is {startAt, endAt}.");
          const s = parseInstant(o.startAt, ctx.tz), e = parseInstant(o.endAt, ctx.tz);
          if (e <= s) throw new ToolError("A date option ends before it starts.");
          opts.push({ startAt: s, endAt: e, label: null });
        }
      }
      if (a.kind === "dates") opts.sort((x, y) => x.startAt!.getTime() - y.startAt!.getTime());
      const invitees = [...new Set(a.inviteeUserIds ?? [])];
      if (a.audience === "selected" && invitees.length === 0) throw new ToolError("Choose inviteeUserIds, or use audience 'everyone_signed_in'.");
      const db = await getDb();
      const [poll] = await db.insert(schema.polls).values({ title: a.title.trim(), description: clip(a.description, 2000), kind: a.kind, eventKind: a.eventKind, createdById: ctx.userId, audience: a.audience, deadline, status: "open" }).returning();
      await db.insert(schema.pollOptions).values(opts.map((o, i) => ({ pollId: poll.id, ...o, sortOrder: i })));
      if (a.audience === "selected") {
        const valid = new Set((await db.select({ id: schema.users.id }).from(schema.users)).map((u) => u.id));
        await db.insert(schema.pollInvitees).values(invitees.filter((id) => valid.has(id)).map((userId) => ({ pollId: poll.id, userId })));
      }
      await notifyPollOpened(poll, ctx.userId);
      return { pollId: poll.id, title: poll.title, options: opts.length, status: "open" };
    },
  }),
  writeTool({
    name: "add_game",
    title: "Add a game",
    description: "Add a game to the library by `name`, or by a BoardGameGeek link/id (`bgg`) to fill in players, time, complexity and image when BGG lookup is configured. If the game is already in the library nothing is added.",
    idempotent: true,
    input: { name: z.string().min(1).max(120).optional(), bgg: z.string().max(200).optional().describe("A boardgamegeek.com link or numeric id"), kind: z.enum(["board", "mtg_deck", "video", "other"]).default("board") },
    async run(a) {
      if (!a.name?.trim() && !a.bgg?.trim()) throw new ToolError("Give a name or a BGG link/id.");
      const db = await getDb();
      const token = process.env.BGG_API_TOKEN;
      let bgg: Awaited<ReturnType<typeof fetchBggThings>> extends Map<number, infer V> ? V | undefined : never;
      let lookup: "none" | "not_configured" | "not_found" | "found" = "none";
      if (token && (a.bgg || a.name)) {
        const input = a.bgg ? parseBggInput(a.bgg) : { text: a.name as string };
        try {
          if ("id" in input) bgg = (await fetchBggThings([input.id], token)).get(input.id);
          else bgg = (await bggSearch(input.text, token))[0];
          lookup = bgg ? "found" : "not_found";
        } catch {
          lookup = "not_found";
        }
      } else if (a.bgg) lookup = "not_configured";
      const name = (bgg?.name ?? a.name ?? "").trim();
      if (!name) throw new ToolError(lookup === "not_configured" ? "BGG lookup is not configured on this server; give a game name instead." : "Could not find that game on BGG. Try a name.");
      const all = await db.select().from(schema.games);
      const dupe = all.find((g) => (bgg && g.bggId === bgg.bggId) || g.name.trim().toLowerCase() === name.toLowerCase());
      if (dupe) return { added: false, alreadyInLibrary: true, game: { id: dupe.id, name: dupe.name } };
      const parent = bgg?.isExpansion && bgg.baseBggIds?.length ? all.find((g) => g.bggId != null && bgg!.baseBggIds!.includes(g.bggId) && !g.isExpansion) : undefined;
      const [row] = await db.insert(schema.games).values({
        name, kind: a.kind, minPlayers: bgg?.minPlayers ?? null, maxPlayers: bgg?.maxPlayers ?? null, playTimeMinutes: bgg?.playTimeMinutes ?? null,
        complexity: bgg?.complexity != null ? Math.round(Math.min(5, Math.max(1, bgg.complexity)) * 100) / 100 : null, imageUrl: bgg?.imageUrl ?? null, description: clip(bgg?.description, 2000),
        bggId: bgg?.bggId ?? null, yearPublished: bgg?.year ?? null, isExpansion: !!bgg?.isExpansion && !!parent, parentGameId: parent?.id ?? null, bggSync: !!bgg, tags: [],
      }).returning({ id: schema.games.id });
      return { added: true, game: { id: row.id, name }, bggLookup: lookup, filledFromBgg: !!bgg };
    },
  }),
  writeTool({
    name: "add_note",
    title: "Add a Brain note",
    description: "Save a quick note to the admins' Brain. Visibility defaults to admins_only (never shown to guests); only pick staying_guests or everyone_signed_in when the person explicitly asks for guests to see it. Tags are lower-cased; reuse tags that already exist (see search_notes) where you can.",
    input: {
      title: z.string().max(160).optional(),
      body: z.string().min(1).max(20000),
      tags: z.array(z.string().max(40)).max(12).default([]),
      visibility: z.enum(["admins_only", "staying_guests", "everyone_signed_in"]).default("admins_only"),
    },
    async run(a, ctx) {
      let note;
      try {
        note = await createNote({ title: a.title, body: a.body, tags: a.tags, visibility: a.visibility }, ctx.userId);
      } catch (e) {
        throw new ToolError(e instanceof Error ? e.message : "Could not save the note.");
      }
      return { created: true, note: noteView(note, ctx, { snippet: true }), warnings: note.visibility === "admins_only" ? [] : [{ code: "SHARED_WITH_GUESTS", severity: "warn", message: `This note is visible to ${note.visibility === "staying_guests" ? "guests while they are staying" : "everyone signed in"}.` }] };
    },
  }),
];
