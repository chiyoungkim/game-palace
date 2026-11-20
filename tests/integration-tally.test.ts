import http from "node:http";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ReplayCache, SIGNATURE_HEADER, signRequest, signatureValid } from "@/lib/integration/sign";

let currentUid: number | null = null;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "gp_session" && currentUid != null ? { name, value: (globalThis as { __tok?: Record<number, string> }).__tok![currentUid] } : undefined),
    set: () => {},
    delete: () => {},
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

const SECRET = "k".repeat(48);
const DAY = 86400_000;
const BASE = "https://palace.test";
const S = "SENTINEL-";
const fd = (o: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x); return f; };
const BASE_T = Math.floor(Date.now() / 60000) * 60000; // occurrences are minute-aligned
const iso = (n: number) => new Date(BASE_T + n * DAY);

/** A pretend Tally: verifies GP's signature with the shared helper and answers by email. */
function startMockTally() {
  const cache = new ReplayCache();
  const calls: { body: Record<string, unknown>; headerOk: boolean }[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const header = req.headers[SIGNATURE_HEADER.toLowerCase()] as string | undefined;
      const v = signatureValid({ secret: SECRET, header, method: req.method ?? "", pathWithQuery: req.url ?? "", rawBody: raw });
      const fresh = v.ok && cache.remember(`${v.t}.${v.v1}`, Date.now());
      const reply = (status: number, body: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
      if (req.method !== "POST" || req.url !== "/api/integrations/game-palace/people" || req.headers["content-type"] !== "application/json") return reply(404, {});
      if (!fresh) return reply(401, {});
      const body = JSON.parse(raw) as { gpUserId: string; name: string; email: string | null };
      calls.push({ body, headerOk: true });
      if (body.email === "hang@example.com") return; // never answers
      if (body.email?.startsWith("ambig")) return reply(409, { error: "ambiguous_email" });
      if (body.email?.startsWith("conflict")) return reply(409, { error: "linked_elsewhere" });
      if (body.email === "boom@example.com") return reply(500, { error: "boom" });
      if (body.email === "weird@example.com") return reply(200, { nope: true });
      if (body.email === null) return reply(200, { status: "created_ghost", tallyPersonId: `t-${body.gpUserId}`, isGhost: true });
      if (body.email === "linkme@example.com") return reply(200, { status: "linked", tallyPersonId: `t-${body.gpUserId}`, isGhost: false });
      if (body.email === "already@example.com") return reply(200, { status: "exists", tallyPersonId: `t-${body.gpUserId}`, isGhost: false });
      return reply(200, { status: "created", tallyPersonId: `t-${body.gpUserId}`, isGhost: false });
    });
  });
  return new Promise<{ url: string; calls: typeof calls; close: () => Promise<void> }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${port}`, calls, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) });
    });
  });
}

describe("Tally integration", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const seed: Record<string, number> = {};
  let peopleRoute: typeof import("@/app/api/integrations/tally/people/route");
  let tripsRoute: typeof import("@/app/api/integrations/tally/trips/route");
  let tripRoute: typeof import("@/app/api/integrations/tally/trips/[kind]/[id]/route");
  let tally: Awaited<ReturnType<typeof startMockTally>>;
  let inbound: typeof import("@/lib/integration/inbound");

  // Identical requests signed within the same second share a MAC and would (correctly) count as replays, so each call gets its own second.
  let tick = 0;
  const signed = (pathWithQuery: string, over: { secret?: string; now?: Date } = {}) =>
    new Request(BASE + pathWithQuery, { headers: { [SIGNATURE_HEADER]: signRequest({ secret: over.secret ?? SECRET, method: "GET", pathWithQuery, now: over.now ?? new Date(Date.now() - (++tick % 250) * 1000) }) } });
  async function get<T = Record<string, any>>(pathWithQuery: string): Promise<{ status: number; data: T; text: string }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    let res: Response;
    if (pathWithQuery.startsWith("/api/integrations/tally/people")) res = await peopleRoute.GET(signed(pathWithQuery));
    else if (/trips\/(stay|event|x)\//.test(pathWithQuery)) {
      const [, kind, id] = /trips\/([^/]+)\/([^?]+)/.exec(pathWithQuery)!;
      res = await tripRoute.GET(signed(pathWithQuery), { params: Promise.resolve({ kind, id }) });
    } else res = await tripsRoute.GET(signed(pathWithQuery));
    const text = await res.text();
    let data = {} as T;
    try { data = JSON.parse(text); } catch { /* empty body */ }
    return { status: res.status, data, text };
  }
  const trips = async (email: string, extra = "") => (await get(`/api/integrations/tally/trips?email=${encodeURIComponent(email)}${extra}`)).data.trips as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  const titles = (t: Record<string, any>[]) => t.map((x) => `${x.kind}:${x.title}`); // eslint-disable-line @typescript-eslint/no-explicit-any

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    process.env.APP_URL = BASE;
    process.env.TALLY_LINK_SECRET = SECRET;
    delete process.env.ADMIN_EMAILS;
    tally = await startMockTally();
    process.env.TALLY_BASE_URL = tally.url;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    const { signSession } = await import("@/lib/auth");
    const rows = await db.insert(schema.users).values([
      { name: "Ada Admin", email: "ada@example.com", role: "admin", phone: S + "phone", notes: S + "notes", adminNotes: S + "admin" },
      { name: "Bo Admin", email: "Bo@Example.com", role: "admin" },
      { name: "Alex Guest", email: "alex@example.com", role: "visitor", dietaryNotes: S + "diet", dogNotes: S + "dog" },
      { name: "Sam Guest", email: "sam@example.com", role: "visitor" },
      { name: "Jo Guest", email: "jo@example.com", role: "visitor" },
      { name: "Dee Gone", email: "dee@example.com", role: "visitor", disabled: true },
      { name: "Nina NoEmail", role: "visitor" },
    ] as never).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    await db.insert(schema.settings).values({ icsToken: "tok" });
    const rooms = await db.insert(schema.rooms).values([
      { name: "Den", sleeps: 2, address: S + "addr", hostContact: S + "contact", link: S + "link" },
      { name: "Airbnb unit 4B", kind: "external", locationLabel: "Mia's place", address: S + "addr2", hostContact: S + "contact2", link: S + "link2" },
    ] as never).returning();
    const st = async (over: Record<string, unknown>, guests: { userId?: number; guestName?: string }[]) => {
      const [row] = await db.insert(schema.stays).values({ status: "approved", guestNotes: S + "gnotes", hostNotes: S + "hnotes", dietaryNotes: S + "diet2", pickupDetails: S + "pickup", ...over } as never).returning();
      await db.insert(schema.stayGuests).values(guests.map((g, i) => ({ stayId: row.id, userId: g.userId ?? null, guestName: g.guestName ?? null, isPrimary: i === 0, sortOrder: i })));
      return row.id;
    };
    seed.s1 = await st({ guestId: ids.Alex, roomId: rooms[0].id, arriveAt: iso(-10), departAt: iso(-8) }, [{ userId: ids.Alex }, { userId: ids.Sam }, { guestName: "Pat" }]);
    seed.s2 = await st({ guestId: ids.Jo, roomId: rooms[1].id, arriveAt: iso(7), departAt: iso(9), visibility: "private" }, [{ userId: ids.Jo }]);
    seed.s3 = await st({ guestId: ids.Alex, roomId: rooms[0].id, arriveAt: iso(3), departAt: iso(4), status: "requested" }, [{ userId: ids.Alex }]);
    seed.s4 = await st({ guestId: ids.Sam, roomId: rooms[0].id, arriveAt: iso(-200), departAt: iso(-198) }, [{ userId: ids.Sam }]);
    seed.s5 = await st({ guestId: ids.Sam, arriveAt: iso(5), departAt: iso(6), staysElsewhere: true, elsewhereLabel: S + "label", elsewhereAddress: S + "eaddr" }, [{ userId: ids.Sam }]);
    const ev = async (over: Record<string, unknown>) => (await db.insert(schema.events).values({ status: "confirmed", visibility: "public", description: S + "edesc", ...over } as never).returning())[0].id;
    const t = (n: number, h = 0) => new Date(iso(n).getTime() + h * 3600_000);
    seed.e1 = await ev({ title: "Game night", startAt: t(-9), endAt: t(-9, 3) });
    seed.e2 = await ev({ title: "D&D night", startAt: t(-14), endAt: t(-14, 2), recurrence: "weekly" });
    seed.e3 = await ev({ title: "Secret party", startAt: t(-9), endAt: t(-9, 3), visibility: "private" });
    seed.e4 = await ev({ title: "Maybe someday", startAt: t(-9), endAt: t(-9, 3), status: "proposed" });
    seed.e2start = t(-14).getTime();
    await db.insert(schema.eventRsvps).values([
      { eventId: seed.e1, userId: ids.Ada, occurrenceStart: t(-9), rsvp: "yes" },
      { eventId: seed.e1, userId: ids.Sam, occurrenceStart: t(-9), rsvp: "maybe" },
      { eventId: seed.e1, userId: ids.Jo, occurrenceStart: t(-9), rsvp: "no" },
      { eventId: seed.e2, userId: ids.Alex, occurrenceStart: t(-14), rsvp: "yes" },
      { eventId: seed.e3, userId: ids.Jo, occurrenceStart: t(-9), rsvp: "yes" },
    ]);
    await db.insert(schema.requestComments).values({ subjectType: "stay", subjectId: seed.s1, authorId: ids.Alex, body: S + "comment" } as never);
    peopleRoute = await import("@/app/api/integrations/tally/people/route");
    tripsRoute = await import("@/app/api/integrations/tally/trips/route");
    tripRoute = await import("@/app/api/integrations/tally/trips/[kind]/[id]/route");
    inbound = await import("@/lib/integration/inbound");
  }, 60000);

  afterAll(async () => { await tally.close(); });
  beforeEach(() => { inbound.resetInboundLimit(); currentUid = null; });

  describe("inbound endpoints", () => {
    it("404 (not 500) on every endpoint when the secret is not configured", async () => {
      delete process.env.TALLY_LINK_SECRET;
      try {
        for (const r of [await peopleRoute.GET(signed("/api/integrations/tally/people")), await tripsRoute.GET(signed("/api/integrations/tally/trips?email=a@b.c")), await tripRoute.GET(signed("/api/integrations/tally/trips/stay/1?email=a@b.c"), { params: Promise.resolve({ kind: "stay", id: "1" }) })]) expect(r.status).toBe(404);
      } finally { process.env.TALLY_LINK_SECRET = SECRET; }
    });

    it("bare 401 for missing, wrong-secret, stale and replayed signatures", async () => {
      const p = "/api/integrations/tally/people";
      expect((await peopleRoute.GET(new Request(BASE + p))).status).toBe(401);
      expect((await peopleRoute.GET(signed(p, { secret: "z".repeat(48) }))).status).toBe(401);
      expect((await peopleRoute.GET(signed(p, { now: new Date(Date.now() - 301_000) }))).status).toBe(401);
      expect((await peopleRoute.GET(signed(p, { now: new Date(Date.now() + 301_000) }))).status).toBe(401);
      const req = () => new Request(BASE + p, { headers: { [SIGNATURE_HEADER]: signRequest({ secret: SECRET, method: "GET", pathWithQuery: p, now: new Date(Date.now() - 5000) }) } });
      expect((await peopleRoute.GET(req())).status).toBe(200);
      const r = await peopleRoute.GET(req()); // identical (t, v1): a replay
      expect(r.status).toBe(401);
      expect(await r.text()).toBe("");
      // tampering with the query after signing
      const header = signRequest({ secret: SECRET, method: "GET", pathWithQuery: p + "?q=a" });
      expect((await peopleRoute.GET(new Request(BASE + p + "?q=b", { headers: { [SIGNATURE_HEADER]: header } }))).status).toBe(401);
    });

    it("rate limits signed callers modestly (429 after 120 a minute)", async () => {
      let last = 0;
      for (let i = 0; i < 121; i++) last = (await peopleRoute.GET(signed(`/api/integrations/tally/people?q=zz${i}`))).status;
      expect(last).toBe(429);
    });

    it("people: everyone (enabled and disabled), sorted by name, searchable, only id/name/email/disabled", async () => {
      const r = await get("/api/integrations/tally/people");
      expect(r.status).toBe(200);
      const names = r.data.people.map((p: { name: string }) => p.name);
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
      expect(names).toContain("Dee Gone");
      const dee = r.data.people.find((p: { name: string }) => p.name === "Dee Gone");
      expect(dee).toEqual({ gpUserId: String(ids.Dee), name: "Dee Gone", email: "dee@example.com", disabled: true });
      expect(r.data.people.find((p: { name: string }) => p.name === "Nina NoEmail").email).toBeNull();
      expect(Object.keys(r.data.people[0]).sort()).toEqual(["disabled", "email", "gpUserId", "name"]);
      expect((await get("/api/integrations/tally/people?q=ALEX")).data.people).toHaveLength(1);
      expect((await get("/api/integrations/tally/people?q=jo@ex")).data.people).toHaveLength(1);
      expect(r.text).not.toContain(S);
    });

    it("a non-admin sees only their own trips (stay + an event during it), with name-only guests as gpUserId null", async () => {
      const t = await trips("alex@example.com");
      expect(titles(t)).toEqual(expect.arrayContaining(["stay:Alex, Sam & Pat · Den", "event:Game night", "event:D&D night"]));
      expect(titles(t)).not.toContain("event:Secret party"); // private event: not reachable through a stay
      expect(titles(t)).not.toContain("event:Maybe someday"); // proposed
      expect(t.filter((x) => x.kind === "stay")).toHaveLength(1); // not the requested one, not Jo's, not Sam's old one
      const stay = t.find((x) => x.kind === "stay")!;
      expect(stay).toMatchObject({ id: String(seed.s1), place: "Game Palace", gpUrl: `${BASE}/my-stays/${seed.s1}` });
      expect(stay.people).toEqual([
        { gpUserId: String(ids.Alex), name: "Alex Guest", email: "alex@example.com" },
        { gpUserId: String(ids.Sam), name: "Sam Guest", email: "sam@example.com" },
        { gpUserId: null, name: "Pat", email: null },
      ]);
      // only the one D&D occurrence he RSVP'd to
      expect(t.filter((x) => x.title === "D&D night")).toHaveLength(1);
      const dnd = t.find((x) => x.title === "D&D night")!;
      expect(dnd.id).toBe(`${seed.e2}-${new Date(seed.e2start).toISOString()}`);
      expect(dnd.gpUrl).toBe(`${BASE}/welcome/events/${seed.e2}?o=${encodeURIComponent(new Date(seed.e2start).toISOString())}`);
      expect(t.map((x) => x.start)).toEqual([...t.map((x) => x.start)].sort().reverse()); // newest first
    });

    it("event people: RSVP yes, maybe flagged, 'no' left out, and the hosts (admins) who did not decline", async () => {
      const game = (await trips("alex@example.com")).find((x) => x.title === "Game night")!;
      expect(game.place).toBe("Game Palace");
      const by = Object.fromEntries(game.people.map((p: { name: string }) => [p.name, p]));
      expect(by["Ada Admin"]).toEqual({ gpUserId: String(ids.Ada), name: "Ada Admin", email: "ada@example.com" });
      expect(by["Sam Guest"].rsvp).toBe("maybe");
      expect(by["Bo Admin"]).toBeTruthy();
      expect(by["Jo Guest"]).toBeUndefined();
    });

    it("private stays go to their guests (external place uses the public label); a person's RSVP reaches even a private event", async () => {
      const t = await trips("JO@example.com"); // case-insensitive
      const stay = t.find((x) => x.kind === "stay")!;
      expect(stay).toMatchObject({ id: String(seed.s2), place: "Mia's place", title: "Jo · Mia's place" });
      expect(titles(t)).toContain("event:Secret party");
      expect(titles(t)).not.toContain("event:Game night"); // she said no
      expect(await trips("sam@example.com")).toSatisfy((x: Record<string, any>[]) => !x.some((y) => y.id === String(seed.s2))); // eslint-disable-line @typescript-eslint/no-explicit-any
    });

    it("an admin sees every approved stay and confirmed occurrence in the window, nothing pending, old or proposed", async () => {
      const t = await trips("bo@example.com");
      const stays = t.filter((x) => x.kind === "stay").map((x) => x.id).sort();
      expect(stays).toEqual([String(seed.s1), String(seed.s2)].sort());
      expect(titles(t)).toEqual(expect.arrayContaining(["event:Game night", "event:Secret party"]));
      expect(titles(t)).not.toContain("event:Maybe someday");
      expect(t.filter((x) => x.title === "D&D night").length).toBeGreaterThanOrEqual(5);
      expect(t.find((x) => x.id === String(seed.s1))!.gpUrl).toBe(`${BASE}/stays/${seed.s1}`);
      expect(t.length).toBeLessThanOrEqual(100);
    });

    it("window parameters narrow, widen and are validated", async () => {
      const day = (n: number) => iso(n).toISOString().slice(0, 10);
      expect((await trips("alex@example.com", `&from=${day(-300)}&to=${day(-100)}`))).toEqual([]);
      expect((await trips("sam@example.com", `&from=${day(-300)}&to=${day(-100)}`)).map((x) => x.id)).toEqual([String(seed.s4)]);
      expect((await get("/api/integrations/tally/trips?email=alex@example.com&from=nope")).status).toBe(400);
    });

    it("disabled, unknown and missing requesters get an empty list", async () => {
      for (const e of ["dee@example.com", "nobody@example.com", ""]) expect(await trips(e)).toEqual([]);
      expect((await get("/api/integrations/tally/trips")).data).toEqual({ trips: [] });
    });

    it("single trip: same visibility, 404 otherwise", async () => {
      const one = await get(`/api/integrations/tally/trips/stay/${seed.s1}?email=alex@example.com`);
      expect(one.status).toBe(200);
      expect(one.data.id).toBe(String(seed.s1));
      expect((await get(`/api/integrations/tally/trips/stay/${seed.s2}?email=alex@example.com`)).status).toBe(404);
      expect((await get(`/api/integrations/tally/trips/stay/${seed.s2}?email=ada@example.com`)).status).toBe(200);
      expect((await get(`/api/integrations/tally/trips/stay/${seed.s3}?email=ada@example.com`)).status).toBe(404); // requested, not approved
      expect((await get(`/api/integrations/tally/trips/stay/${seed.s1}?email=dee@example.com`)).status).toBe(404);
      const dnd = (await trips("alex@example.com")).find((x) => x.title === "D&D night")!;
      const ev = await get(`/api/integrations/tally/trips/event/${encodeURIComponent(dnd.id)}?email=alex@example.com`);
      expect(ev.status).toBe(200);
      expect(ev.data).toEqual(dnd); // a bare trip object (not wrapped)
      expect(ev.data.localDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(dnd.localDate).toBe(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(dnd.start)));
      expect(ev.data.id).toContain(":"); // the id travels percent-encoded (%3A) and the signature covers the raw path
      const other = `${seed.e2}-${new Date(seed.e2start + 7 * DAY).toISOString()}`;
      expect((await get(`/api/integrations/tally/trips/event/${encodeURIComponent(other)}?email=alex@example.com`)).status).toBe(404); // not RSVP'd
      expect((await get(`/api/integrations/tally/trips/event/${encodeURIComponent(other)}?email=ada@example.com`)).status).toBe(200);
      for (const bad of ["x/1", "stay/abc", "event/zzz"]) expect((await get(`/api/integrations/tally/trips/${bad}?email=ada@example.com`)).status).toBe(404);
    });

    it("sentinel: no notes, addresses, contacts, comments, phones or dietary text in any response", async () => {
      const all = [
        (await get("/api/integrations/tally/people")).text,
        ...(await Promise.all(["ada@example.com", "alex@example.com", "jo@example.com", "sam@example.com"].map(async (e) => (await get(`/api/integrations/tally/trips?email=${e}&from=${iso(-400).toISOString().slice(0, 10)}`)).text))),
        (await get(`/api/integrations/tally/trips/stay/${seed.s2}?email=ada@example.com`)).text,
      ].join("\n");
      expect(all).not.toContain(S);
      expect(all).not.toContain("Airbnb unit 4B"); // the private room name of an external place never leaves; only its public label
    });

    it("keeps an integration log of status codes only", async () => {
      const rows = await db.select().from(schema.integrationLog);
      expect(rows.some((r) => r.direction === "in" && r.status === 200)).toBe(true);
      expect(rows.some((r) => r.direction === "in" && r.status === 401)).toBe(true);
      expect(Object.keys(rows[0]).sort()).toEqual(["createdAt", "direction", "endpoint", "id", "status"]);
    });
  });

  describe("giving Tally access (GP -> Tally)", () => {
    const mk = async (name: string, email: string | null) => (await db.insert(schema.users).values({ name, email, role: "visitor" } as never).returning())[0].id;
    const user = async (id: number) => (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0];
    const errors = () => db.select().from(schema.appErrors);

    it("created / linked / exists / created_ghost are stored, and the signed request carries id, name and email", async () => {
      const { setTallyAccess } = await import("@/app/actions/tally");
      currentUid = ids.Ada;
      tally.calls.length = 0;
      const cases: [string, string | null, string, string][] = [["New One", "New@Example.com", "created", "Tally account created"], ["Link Me", "linkme@example.com", "linked", "Linked to their existing"], ["Already", "already@example.com", "exists", "Already linked"], ["Ghosty", null, "created_ghost", "ghost"]];
      for (const [name, email, status, msg] of cases) {
        const id = await mk(name, email);
        const r = await setTallyAccess(null, fd({ id: String(id), on: "on" }));
        expect(r).toMatchObject({ ok: true });
        expect(r?.message).toContain(msg);
        const u = await user(id);
        expect(u).toMatchObject({ tallyAccess: true, tallyStatus: status, tallyPersonId: `t-${id}`, tallyError: null });
        expect(u.tallyLinkedAt).toBeInstanceOf(Date);
        const call = tally.calls[tally.calls.length - 1];
        expect(call.body).toEqual({ gpUserId: String(id), name, email: email ? email.toLowerCase() : null });
      }
    });

    it("turning it off only clears the flag here and never calls Tally", async () => {
      const { setTallyAccess } = await import("@/app/actions/tally");
      currentUid = ids.Ada;
      const id = await mk("Switch Off", "off@example.com");
      await setTallyAccess(null, fd({ id: String(id), on: "on" }));
      const before = tally.calls.length;
      const r = await setTallyAccess(null, fd({ id: String(id), on: "off" }));
      expect(r?.message).toMatch(/Nothing was removed in Tally/);
      expect(tally.calls.length).toBe(before);
      expect(await user(id)).toMatchObject({ tallyAccess: false, tallyPersonId: `t-${id}` });
    });

    it("failures are readable, leave access off, and (except an expected 409) raise an error alert", async () => {
      const { setTallyAccess } = await import("@/app/actions/tally");
      currentUid = ids.Ada;
      const e0 = (await errors()).length;
      const conflict = await mk("Conflict", "conflict@example.com");
      const r1 = await setTallyAccess(null, fd({ id: String(conflict), on: "on" }));
      expect(r1?.error).toMatch(/already linked to a different/);
      expect(await user(conflict)).toMatchObject({ tallyAccess: false, tallyStatus: "error" });
      expect((await errors()).length).toBe(e0); // an expected conflict is not a bug
      const ambig = await mk("Ambig", "ambig@example.com");
      expect((await setTallyAccess(null, fd({ id: String(ambig), on: "on" })))?.error).toMatch(/matches two Tally accounts/);
      const boom = await mk("Boom", "boom@example.com");
      expect((await setTallyAccess(null, fd({ id: String(boom), on: "on" })))?.error).toMatch(/error \(500\)/);
      const weird = await mk("Weird", "weird@example.com");
      expect((await setTallyAccess(null, fd({ id: String(weird), on: "on" })))?.error).toMatch(/wasn't what we expected/);
      expect((await errors()).some((e) => e.route === "integration:tally")).toBe(true);
      expect((await user(boom)).tallyError).toMatch(/500/);
    });

    it("gives up after 8 seconds when Tally never answers", async () => {
      const { setTallyAccess } = await import("@/app/actions/tally");
      currentUid = ids.Ada;
      const id = await mk("Hanger", "hang@example.com");
      const t0 = Date.now();
      const r = await setTallyAccess(null, fd({ id: String(id), on: "on" }));
      expect(Date.now() - t0).toBeGreaterThanOrEqual(7500);
      expect(Date.now() - t0).toBeLessThan(12000);
      expect(r?.error).toMatch(/8 seconds/);
      expect((await user(id)).tallyAccess).toBe(false);
      expect((await db.select().from(schema.integrationLog)).some((x) => x.direction === "out" && x.status === 408)).toBe(true);
    }, 20000);

    it("a wrong shared secret on our side is reported as a signature problem; unset secret refuses without calling out", async () => {
      const { setTallyAccess } = await import("@/app/actions/tally");
      currentUid = ids.Ada;
      const id = await mk("Badsecret", "bad@example.com");
      process.env.TALLY_LINK_SECRET = "q".repeat(48);
      try {
        expect((await setTallyAccess(null, fd({ id: String(id), on: "on" })))?.error).toMatch(/rejected the signature/);
        delete process.env.TALLY_LINK_SECRET;
        const before = tally.calls.length;
        expect((await setTallyAccess(null, fd({ id: String(id), on: "on" })))?.error).toMatch(/isn't configured/);
        expect(tally.calls.length).toBe(before);
      } finally { process.env.TALLY_LINK_SECRET = SECRET; }
    });

    it("bulk: gives access to everyone selected and summarises failures; visitors are refused", async () => {
      const { giveTallyAccessBulk, setTallyAccess, checkTallyConfig } = await import("@/app/actions/tally");
      const a = await mk("Bulk A", "bulka@example.com");
      const b = await mk("Bulk B", null);
      const c = await mk("Bulk C", "conflict-bulk@example.com");
      currentUid = ids.Ada;
      const r = await giveTallyAccessBulk(null, fd({ ids: [String(a), String(b), String(c)] }));
      expect(r).toMatchObject({ ok: true });
      expect(r?.message).toMatch(/Gave Tally access to 2 people\. 1 failed/);
      expect((await user(a)).tallyAccess).toBe(true);
      expect((await user(b)).tallyStatus).toBe("created_ghost");
      expect((await user(c)).tallyAccess).toBe(false);
      expect((await giveTallyAccessBulk(null, fd({})))?.error).toMatch(/Select at least one/);
      expect((await checkTallyConfig())?.ok).toBe(true);
      currentUid = ids.Alex;
      const before = tally.calls.length;
      await expect(giveTallyAccessBulk(null, fd({ ids: [String(a)] }))).rejects.toThrow();
      await expect(setTallyAccess(null, fd({ id: String(a), on: "on" }))).rejects.toThrow();
      await expect(checkTallyConfig()).rejects.toThrow();
      expect(tally.calls.length).toBe(before);
    });
  });
});
