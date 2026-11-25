import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { SessionUser } from "@/lib/authz";
import { STATUS_LABEL } from "@/lib/availability";
import { ensureSettings } from "@/lib/data";
import { groupShelf } from "@/lib/expansions";
import { searchKnowledge } from "@/lib/knowledge";
import { DATE_HINT, ToolError, parseInstant, parseRange, readTool, when, writeTool, type Ctx, type ToolDef } from "@/lib/mcp/tool";
import { compact } from "@/lib/mcp/views";
import { loadPalaceInput } from "@/lib/palace-data";
import { loadGuestAvailability, loadGuestEvents, loadGuestLibrary, loadMyStays } from "@/lib/portal-data";
import { loadMyPoints } from "@/lib/gpp-data";
import { adminEmailsFromEnv, effectiveAccount } from "@/lib/roles";
import { dayKey, parseLocalInput, shiftDayKey, toInputValue } from "@/lib/time";
import { buildVisitorView } from "@/lib/visitor";
import { computeHeadsUp, setRsvp, submitGameRequest, submitStayRequest } from "@/lib/visitor-requests";

/**
 * The house assistant's tools for a VISITOR. Each one calls the same loader or domain function the visitor pages and
 * server actions call (loadMyStays, loadGuestAvailability, loadGuestEvents, buildVisitorView, submitStayRequest, setRsvp, ...),
 * so what comes back is never more than the visitor UI shows that person, and every write goes through the same
 * validation, rate limit and admin notification. No admin tool is reachable from here.
 *
 * What visitors cannot do in the app, the assistant cannot do either: the grocery list is admin-only (so there is no grocery tool),
 * and favorites are an admin-only note about a guest (so there is no favorites tool).
 */

type Viewer = Pick<SessionUser, "id" | "name" | "role">;

/** The signed-in person behind this call, always treated as a VISITOR (the guest portal does the same for admins). Disabled or unknown accounts get nothing. */
export async function visitorOf(ctx: Pick<Ctx, "userId">): Promise<Viewer> {
  const db = await getDb();
  const row = (await db.select().from(schema.users).where(eq(schema.users.id, ctx.userId)))[0];
  const acct = effectiveAccount(row, adminEmailsFromEnv());
  if (!acct) throw new ToolError("This account can't use the house assistant.");
  return { id: acct.id, name: acct.name, role: "visitor" };
}

const dateField = z.string().describe(`A date: ${DATE_HINT}`);

/** "yyyy-MM-dd" gets a default time; "yyyy-MM-ddTHH:mm" is house time. Returns the wall-clock string the request form uses. */
function localStamp(raw: string, tz: string, defaultTime: string): string {
  const s = raw.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? parseLocalInput(`${s}T${defaultTime}`, tz) : parseInstant(s, tz);
  return toInputValue(d, tz);
}

export const visitorReadTools = [
  readTool({
    name: "my_stays",
    title: "My stays and requests",
    description: "The signed-in guest's own upcoming stays, pending requests and recent past stays, with status. Room details such as an address appear only when the house allows this guest to see them.",
    input: {},
    async run(_a, ctx) {
      const me = await visitorOf(ctx);
      const r = await loadMyStays(me, ctx.now);
      const card = (c: (typeof r.upcoming)[number]) =>
        compact({ id: c.id, status: c.status, arrive: when(c.arriveAt, r.tz), depart: when(c.departAt, r.tz), place: c.place, withPeople: c.withPartner ?? undefined, bringingDog: c.dog || undefined, details: c.details ?? undefined, pendingChange: c.pendingChange?.summary });
      return { upcoming: r.upcoming.map(card), pendingRequests: r.pending.map(card), recentPast: r.past.slice(0, 5).map(card) };
    },
  }),
  readTool({
    name: "availability",
    title: "House availability by day",
    description: "For each day in the range: open, limited, full, hosts away or not hosting: the same calendar guests see on the Calendar page (not which room is free, which guests do not see; the hosts choose the room). Also lists first names of other guests whose stays are public.",
    input: { from: dateField, to: dateField },
    async run(a, ctx) {
      const me = await visitorOf(ctx);
      const r = parseRange(a.from, a.to, ctx.tz);
      if (r.to.getTime() - r.from.getTime() > 62 * 86400_000) throw new ToolError("Please ask for 62 days or fewer.");
      const fromKey = dayKey(r.from, ctx.tz);
      const toKey = dayKey(new Date(r.to.getTime() - 1), ctx.tz);
      const months = new Set<string>();
      for (let d = fromKey; d <= toKey; d = shiftDayKey(d, 1)) months.add(d.slice(0, 7));
      const days: { day: string; status: string; label: string; otherGuestsStaying?: string[] }[] = [];
      for (const month of [...months].sort()) {
        const av = await loadGuestAvailability(me, month);
        for (const [day, st] of Object.entries(av.days).sort()) {
          if (day < fromKey || day > toKey) continue;
          const staying = av.around.filter((x) => !x.mine && dayKey(x.arriveAt, av.tz) <= day && dayKey(new Date(x.departAt.getTime() - 1), av.tz) >= day).map((x) => x.names);
          days.push(compact({ day, status: st, label: STATUS_LABEL[st], otherGuestsStaying: staying }));
        }
      }
      return { timezone: ctx.tz, days };
    },
  }),
  readTool({
    name: "upcoming_events",
    title: "Upcoming events",
    description: "Public, confirmed events coming up with the guest's own RSVP and who is going (first names). Use eventId and occurrence from here with rsvp. Event titles proposed by guests are under guestWrittenText.",
    input: { days: z.number().int().min(1).max(120).default(30), limit: z.number().int().min(1).max(30).default(10) },
    async run(a, ctx) {
      const me = await visitorOf(ctx);
      const events = (await loadGuestEvents(me, ctx.now, a.days)).slice(0, a.limit);
      const db = await getDb();
      const proposed = new Map((await db.select({ id: schema.events.id, by: schema.events.proposedById }).from(schema.events)).map((e) => [e.id, e.by]));
      return {
        events: events.map((e) => {
          const guestTitle = proposed.get(e.eventId) != null;
          return compact({
            eventId: e.eventId, occurrence: e.occ, title: guestTitle ? undefined : e.title, guestWrittenText: guestTitle ? { title: e.title } : undefined, kind: e.kind,
            start: when(e.startAt, ctx.tz), end: when(e.endAt, ctx.tz), repeats: e.recurring || undefined,
            myRsvp: e.rsvp.mine ?? "none", going: e.rsvp.yes, maybe: e.rsvp.maybe,
          });
        }),
      };
    },
  }),
  readTool({
    name: "find_games",
    title: "Find games in the library",
    description: "The game library as guests see it (no shelf locations or condition notes): filter by name or tag, number of players, play time or complexity. Shows whether a game is available, upcoming days it is already reserved, and this guest's own game requests. Expansions are listed under their base game.",
    input: {
      query: z.string().max(80).optional().describe("Part of a name or a tag, e.g. 'co-op'"),
      players: z.number().int().min(1).max(30).optional().describe("How many people will play"),
      maxMinutes: z.number().int().min(5).max(600).optional(),
      maxComplexity: z.number().min(1).max(5).optional(),
      limit: z.number().int().min(1).max(30).default(12),
    },
    async run(a, ctx) {
      const me = await visitorOf(ctx);
      const { input, games } = await loadPalaceInput({ from: ctx.now, to: new Date(ctx.now.getTime() + 86400_000) });
      const view = buildVisitorView({ ...input, games });
      const lib = await loadGuestLibrary(me, ctx.now);
      const q = a.query?.trim().toLowerCase();
      const rows = groupShelf(view.games)
        .map(({ game: g, expansions }) => {
          const maxP = Math.max(g.maxPlayers ?? 0, ...expansions.map((e) => e.maxPlayers ?? 0)) || null;
          return { g, expansions, maxP };
        })
        .filter(({ g, maxP }) =>
          (!q || g.name.toLowerCase().includes(q) || g.tags.some((t) => t.toLowerCase().includes(q))) &&
          (a.players == null || ((g.minPlayers ?? 1) <= a.players && (maxP == null || a.players <= maxP))) &&
          (a.maxMinutes == null || g.playTimeMinutes == null || g.playTimeMinutes <= a.maxMinutes) &&
          (a.maxComplexity == null || g.complexity == null || g.complexity <= a.maxComplexity),
        )
        .slice(0, a.limit);
      return {
        count: rows.length,
        games: rows.map(({ g, expansions, maxP }) => compact({
          id: g.id, name: g.name, kind: g.kind, players: g.minPlayers && g.maxPlayers ? `${g.minPlayers}-${g.maxPlayers}` : undefined, maxPlayersWithExpansions: maxP && maxP !== g.maxPlayers ? maxP : undefined,
          minutes: g.playTimeMinutes ?? undefined, complexity: g.complexity ?? undefined, tags: g.tags, description: g.description?.slice(0, 200) ?? undefined, available: g.available,
          expansions: expansions.map((e) => e.name), reservedOn: lib.reserved.filter((r) => r.gameId === g.id).map((r) => r.date),
        })),
        myRequests: lib.mine.map((r) => compact({ id: r.id, game: r.gameName, kind: r.kind, status: r.status, forDate: r.forDate ?? undefined })),
      };
    },
  }),
  readTool({
    name: "search_knowledge",
    title: "Search the house guide and notes from the hosts",
    description: "Search the house guide (Wi-Fi, parking, rules...) and notes the hosts chose to share, limited to what this guest may read right now (some sections appear only while they are staying). Answer house questions from this.",
    input: { query: z.string().min(1).max(200) },
    async run(a, ctx) {
      const me = await visitorOf(ctx);
      return searchKnowledge(me, ctx.now, a.query);
    },
  }),
  readTool({
    name: "my_points",
    title: "My Game Palace Points",
    description: "The guest's own Game Palace Points balance and recent history, if they take part.",
    input: {},
    async run(_a, ctx) {
      const me = await visitorOf(ctx);
      const p = await loadMyPoints(me.id);
      if (!p) return { takingPart: false, message: "This guest is not taking part in Game Palace Points." };
      return { takingPart: true, balance: p.balance, recent: p.history.slice(0, 10).map((h) => ({ points: h.delta, kind: h.kind, note: h.note ?? undefined, when: when(h.createdAt, ctx.tz) })) };
    },
  }),
] as ToolDef[];

export const visitorWriteTools = [
  writeTool({
    name: "request_stay",
    title: "Request a stay",
    description: "Ask the hosts for a stay, the same as the Request page: it creates a REQUESTED stay that the hosts approve or decline (nothing is booked). Dates are house time; the house limits (max nights, how far ahead) apply and the hosts are notified. Check availability first. Returns heads-up notes about the dates: read them back.",
    input: {
      arriveAt: dateField,
      departAt: dateField,
      withPartner: z.boolean().default(false).describe("Bring the partner linked to the guest's profile"),
      extraGuestNames: z.array(z.string().min(1).max(60)).max(10).default([]).describe("Names of other people coming who are not members"),
      bringingDog: z.boolean().default(false),
      dogCount: z.number().int().min(1).max(5).optional(),
      notes: z.string().max(1000).optional().describe("A note for the hosts"),
    },
    async run(a, ctx) {
      const me = await visitorOf(ctx);
      const settings = await ensureSettings();
      const arriveAt = localStamp(a.arriveAt, settings.timezone, "15:00");
      const departAt = localStamp(a.departAt, settings.timezone, "11:00");
      const res = await submitStayRequest(me, {
        arriveAt, departAt, withPartner: a.withPartner, placeMode: "palace", preferredRoomId: null, elsewhereLabel: null, elsewhereAddress: null, bringingDog: a.bringingDog, dogCount: a.dogCount ?? null,
        pickupNeeded: false, pickupDetails: null, earlyCheckin: false, lateCheckout: false, dietaryNotes: null, plusOneNotes: null, visibility: "public", guestNotes: a.notes?.trim() || null, guestUserIds: [], guestNames: a.extraGuestNames,
      });
      if ("error" in res) throw new ToolError(res.error);
      const warnings = (await computeHeadsUp(arriveAt, departAt, a.bringingDog)).map((m) => ({ severity: "info", message: m }));
      return { requested: true, stayId: res.id, status: "requested", people: res.people, arrive: when(parseLocalInput(arriveAt, ctx.tz), ctx.tz), depart: when(parseLocalInput(departAt, ctx.tz), ctx.tz), message: "Sent to the hosts for approval. Nothing is booked until they approve.", warnings };
    },
  }),
  writeTool({
    name: "rsvp",
    title: "RSVP to an event",
    description: "Answer yes, maybe or no for one occurrence of a public event (ids from upcoming_events), or 'clear' to take the answer back.",
    idempotent: true,
    input: { eventId: z.number().int().positive(), occurrence: z.string().describe("The occurrence value from upcoming_events"), answer: z.enum(["yes", "maybe", "no", "clear"]) },
    async run(a, ctx) {
      const me = await visitorOf(ctx);
      const events = await loadGuestEvents(me, ctx.now, 120);
      const ev = events.find((e) => e.eventId === a.eventId && e.occ === a.occurrence);
      if (!ev) throw new ToolError("That event isn't open for RSVPs. Use upcoming_events to find it.");
      if (!(await setRsvp(me.id, ev.eventId, new Date(ev.occ), a.answer))) throw new ToolError("That event isn't open for RSVPs.");
      return { saved: true, event: ev.title, start: when(ev.startAt, ctx.tz), answer: a.answer };
    },
  }),
  writeTool({
    name: "request_game",
    title: "Suggest or reserve a game",
    description: "Suggest a game for the library or ask to reserve it for a day, the same as the Game library page. The hosts approve or decline reservations. Use find_games for the id.",
    input: {
      gameId: z.number().int().positive(),
      kind: z.enum(["suggest", "reserve"]),
      forDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "yyyy-MM-dd").optional().describe("Required to reserve: the day"),
      stayId: z.number().int().positive().optional().describe("One of the guest's own stays (from my_stays)"),
      note: z.string().max(500).optional(),
    },
    async run(a, ctx) {
      const me = await visitorOf(ctx);
      const res = await submitGameRequest(me, { gameId: a.gameId, kind: a.kind, forDate: a.forDate ?? null, stayId: a.stayId ?? null, note: a.note?.trim() || null, expansionIds: [] });
      if ("error" in res) throw new ToolError(res.error);
      return { requested: true, game: res.gameName, kind: a.kind, forDate: a.kind === "reserve" ? a.forDate : undefined, message: `${res.message} The hosts will review it.` };
    },
  }),
] as ToolDef[];

export const visitorTools: ToolDef[] = [...visitorReadTools, ...visitorWriteTools];

