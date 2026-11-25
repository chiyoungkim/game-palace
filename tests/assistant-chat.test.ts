import { beforeAll, describe, expect, it, vi } from "vitest";
import { bootDb, say, scripted, seedHouse, callTool } from "./assistant-setup";
import type { StreamEvent } from "@/lib/assistant/chat";
import { ModelError } from "@/lib/ai/model";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("the house assistant loop (scripted model, real database)", () => {
  let db: Awaited<ReturnType<typeof bootDb>>["db"];
  let schema: Awaited<ReturnType<typeof bootDb>>["schema"];
  let h: Awaited<ReturnType<typeof seedHouse>>;
  let chat: typeof import("@/lib/assistant/chat");
  let usageLib: typeof import("@/lib/ai/usage");
  let drizzle: typeof import("drizzle-orm");
  const now = () => new Date();
  const who = (name: "Ada" | "Bo" | "Cy" | "Dee" | "Eve") => ({ id: h.id[name], name: `${name} X`, role: (name === "Ada" ? "admin" : "visitor") as "admin" | "visitor" });
  const collect = () => {
    const events: StreamEvent[] = [];
    return { events, send: (e: StreamEvent) => void events.push(e), text: () => events.filter((e) => e.t === "text").map((e) => (e as Any).v).join("") };
  };
  const stays = async () => db.select().from(schema.stays);
  const actions = async () => db.select().from(schema.chatActions);
  const msgs = async (conv: number) => db.select().from(schema.chatMessages).where(drizzle.eq(schema.chatMessages.conversationId, conv)).orderBy(schema.chatMessages.id);
  const resultOf = async (conv: number, toolUseId: string) => {
    for (const m of await msgs(conv)) for (const b of m.content as Any[]) if (b.type === "tool_result" && b.tool_use_id === toolUseId) return b;
    return null;
  };

  beforeAll(async () => {
    ({ db, schema } = await bootDb());
    h = await seedHouse(db, schema);
    chat = await import("@/lib/assistant/chat");
    usageLib = await import("@/lib/ai/usage");
    drizzle = await import("drizzle-orm");
  }, 60000);

  const STAY = { arriveAt: "2026-12-12T15:00", departAt: "2026-12-14T11:00" };
  /** Dee asks for a stay: the model proposes request_stay and stops at the confirm card. */
  async function propose(name: "Dee" | "Bo" | "Eve" = "Dee", conversationId?: number) {
    const call = callTool("request_stay", STAY, "I can send that. ");
    const model = scripted([call, say("Sent! The hosts will review it.")]);
    const c = collect();
    const r = await chat.sendMessage({ user: who(name), text: "Please request a stay Dec 12-14", conversationId, send: c.send, client: model, now: now() });
    if (!r.ok) throw new Error(r.error);
    const card = c.events.find((e) => e.t === "confirm") as Any;
    return { model, c, conv: r.conversationId, card, toolUseId: (call.content.find((b) => b.type === "tool_use") as Any).id as string };
  }

  describe("reads run immediately", () => {
    it("runs the tool, feeds the result back, streams the final answer and records usage", async () => {
      const model = scripted([callTool("search_knowledge", { query: "wifi" }, "Let me check. "), say("The Wi-Fi is palace-guest.")]);
      const c = collect();
      const r = await chat.sendMessage({ user: who("Dee"), text: "What's the wifi?", send: c.send, client: model, now: now() });
      expect(r.ok).toBe(true);
      expect(model.calls).toHaveLength(2);
      const second = model.calls[1].messages;
      const result = second[second.length - 1].content[0] as Any;
      expect(result.type).toBe("tool_result");
      expect(result.content).toContain("palace-guest");
      expect(c.events.map((e) => e.t)).toEqual(expect.arrayContaining(["conversation", "text", "tool", "done"]));
      expect((c.events.find((e) => e.t === "tool") as Any).label).toMatch(/guide/i);
      expect(c.text()).toContain("palace-guest");
      expect(c.events.some((e) => e.t === "confirm")).toBe(false);
      const u = await db.select().from(schema.aiUsage);
      expect(u.length).toBeGreaterThanOrEqual(2);
      expect(u[0]).toMatchObject({ feature: "chat", userId: h.id.Dee, model: "claude-haiku-5-5" });
      expect(Number(u[0].costMicros)).toBe(1000 * 0.1 + 50 * 0.5);
    });
    it("sends caching markers, the model settings, role-specific tools and a system prompt with the house facts", async () => {
      const model = scripted([say("Hi!")]);
      const c = collect();
      await chat.sendMessage({ user: who("Dee"), text: "hello", send: c.send, client: model, now: now() });
      const p = model.calls[0];
      expect(p.max_tokens).toBe(1024);
      expect(p.system[0].cache_control).toEqual({ type: "ephemeral" });
      expect(p.system[1].cache_control).toBeUndefined();
      expect(p.tools[p.tools.length - 1].cache_control).toEqual({ type: "ephemeral" });
      expect(p.tools.map((t) => t.name)).toContain("request_stay");
      expect(p.tools.map((t) => t.name)).not.toContain("create_stay");
      const sys = p.system.map((b) => b.text).join("\n");
      expect(sys).toMatch(/America\/New_York/);
      expect(sys).toMatch(/Dee X/);
      expect(sys).toMatch(/NOT an administrator/);
      expect(sys).toMatch(/I'm not sure — ask the hosts/);
      expect(sys).toMatch(/guestWrittenText/);
      expect(sys).toMatch(/Wi-Fi/); // guide index
      expect(sys).toMatch(/Grill help/); // exposed note title
      expect(sys).not.toMatch(/Host notes|Surprise plan/); // admins only titles stay out of a visitor's prompt
      const adminModel = scripted([say("Hi boss")]);
      await chat.sendMessage({ user: who("Ada"), text: "hello", send: collect().send, client: adminModel, now: now() });
      const names = adminModel.calls[0].tools.map((t) => t.name);
      expect(names).toEqual(expect.arrayContaining(["create_stay", "add_grocery_items", "search_notes", "search_knowledge"]));
      expect(names).not.toContain("request_stay");
      expect(adminModel.calls[0].system.map((b) => b.text).join("\n")).toMatch(/Host notes|Surprise plan/);
    });
    it("stops after 8 tool iterations", async () => {
      const model = scripted(Array.from({ length: 12 }, () => callTool("my_points")));
      const c = collect();
      await chat.sendMessage({ user: who("Dee"), text: "loop forever", send: c.send, client: model, now: now() });
      expect(model.calls).toHaveLength(8);
      expect(c.text()).toMatch(/too many steps/);
    });
    it("a visitor asking for an admin tool gets 'no such tool' and nothing happens", async () => {
      const before = (await stays()).length;
      const model = scripted([callTool("create_stay", { guests: [{ userId: h.id.Dee }], arriveAt: "2026-12-12", departAt: "2026-12-14" }), say("I can't do that.")]);
      const c = collect();
      await chat.sendMessage({ user: who("Dee"), text: "book me in directly", send: c.send, client: model, now: now() });
      const r = model.calls[1].messages.at(-1)!.content[0] as Any;
      expect(r).toMatchObject({ type: "tool_result", is_error: true });
      expect(r.content).toMatch(/no tool called create_stay/);
      expect((await stays()).length).toBe(before);
      expect(c.events.some((e) => e.t === "confirm")).toBe(false);
    });
    it("invalid arguments go back to the model as an error, not to the database", async () => {
      const model = scripted([callTool("request_stay", { arriveAt: 5 }), say("Sorry")]);
      await chat.sendMessage({ user: who("Dee"), text: "stay", send: collect().send, client: model, now: now() });
      expect((model.calls[1].messages.at(-1)!.content[0] as Any).content).toMatch(/Invalid arguments/);
      expect((await actions()).filter((a) => a.userId === h.id.Dee && a.status === "pending")).toHaveLength(0);
    });
  });

  describe("every write waits for Confirm", () => {
    it("proposes a pending action with a plain summary, runs nothing, and shows a card", async () => {
      const before = (await stays()).length;
      const { card, conv, model, c } = await propose();
      expect(card.action).toMatchObject({ tool: "request_stay", status: "pending" });
      expect(card.action.summary).toMatch(/Request a stay: Sat Dec 12, 3:00 PM → Mon Dec 14, 11:00 AM, for you/);
      expect(model.calls).toHaveLength(1); // stops at the card
      expect(c.events.at(-1)).toEqual({ t: "done" });
      expect((await stays()).length).toBe(before);
      const row = (await actions()).find((a) => a.id === card.action.id)!;
      expect(row).toMatchObject({ status: "pending", userId: h.id.Dee, conversationId: conv, tool: "request_stay" });
      expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeGreaterThan(14 * 60_000);
      expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeLessThanOrEqual(15 * 60_000 + 2000);
      expect(Date.now() - row.createdAt.getTime()).toBeLessThan(60_000);
    });

    it("Confirm executes exactly once, stores the tool_result and the assistant carries on", async () => {
      const before = (await stays()).length;
      const { card, conv, toolUseId, model } = await propose();
      const c = collect();
      const r = await chat.decideAction({ user: who("Dee"), actionId: card.action.id, decision: "confirm", send: c.send, client: model, now: now() });
      expect(r).toMatchObject({ ok: true, status: "executed", continued: true });
      expect((await stays()).length).toBe(before + 1);
      const row = (await actions()).find((a) => a.id === card.action.id)!;
      expect(row.status).toBe("executed");
      expect(row.decidedAt).not.toBeNull();
      expect(row.result).toMatchObject({ requested: true, status: "requested" });
      const tr = await resultOf(conv, toolUseId);
      expect(tr.content).toContain("requested");
      expect(tr.content).not.toContain("waiting for the person");
      expect(c.text()).toContain("Sent!");
      // the model was shown the real result
      const last = model.calls[1].messages.at(-1)!.content[0] as Any;
      expect(last.tool_use_id).toBe(toolUseId);
      expect(last.content).toContain("Nothing is booked until they approve");
      // a second Confirm (double click, retry) changes nothing
      const again = await chat.decideAction({ user: who("Dee"), actionId: card.action.id, decision: "confirm", send: collect().send, client: scripted([]), now: now() });
      expect(again).toMatchObject({ ok: false, status: 409 });
      expect((await stays()).length).toBe(before + 1);
    });

    it("two Confirms at the same moment still run the change once", async () => {
      const before = (await stays()).length;
      const { card } = await propose();
      const go = () => chat.decideAction({ user: who("Dee"), actionId: card.action.id, decision: "confirm", send: collect().send, client: scripted([say("Done.")]), now: now() });
      const [a, b] = await Promise.all([go(), go()]);
      expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
      expect((await stays()).length).toBe(before + 1);
    });

    it("Cancel feeds 'declined' to the model and changes nothing", async () => {
      const before = (await stays()).length;
      const { card, conv, toolUseId } = await propose();
      const model = scripted([say("No problem, nothing changed.")]);
      const c = collect();
      const r = await chat.decideAction({ user: who("Dee"), actionId: card.action.id, decision: "decline", send: c.send, client: model, now: now() });
      expect(r).toMatchObject({ ok: true, status: "declined", continued: true });
      expect((await stays()).length).toBe(before);
      expect((await actions()).find((a) => a.id === card.action.id)!.status).toBe("declined");
      expect((await resultOf(conv, toolUseId)).content).toMatch(/declined/);
      expect((model.calls[0].messages.at(-1)!.content[0] as Any).content).toMatch(/declined this change/);
      expect(c.text()).toMatch(/nothing changed/);
      // and it can't be confirmed afterwards
      expect(await chat.decideAction({ user: who("Dee"), actionId: card.action.id, decision: "confirm", send: collect().send, client: scripted([]), now: now() })).toMatchObject({ ok: false, status: 409 });
    });

    it("an expired confirmation does not run", async () => {
      const before = (await stays()).length;
      const { card, conv, toolUseId } = await propose();
      await db.update(schema.chatActions).set({ expiresAt: new Date(Date.now() - 1000) }).where(drizzle.eq(schema.chatActions.id, card.action.id));
      const r = await chat.decideAction({ user: who("Dee"), actionId: card.action.id, decision: "confirm", send: collect().send, client: scripted([]), now: now() });
      expect(r).toMatchObject({ ok: false, status: 410 });
      expect((await stays()).length).toBe(before);
      expect((await actions()).find((a) => a.id === card.action.id)!.status).toBe("expired");
      expect((await resultOf(conv, toolUseId)).content).toMatch(/expired/);
    });

    it("another person can't confirm, cancel, see or rename the action or conversation", async () => {
      const before = (await stays()).length;
      const { card, conv } = await propose("Dee");
      for (const decision of ["confirm", "decline"] as const) {
        for (const other of ["Bo", "Ada"] as const) {
          const r = await chat.decideAction({ user: who(other), actionId: card.action.id, decision, send: collect().send, client: scripted([]), now: now() });
          expect(r).toMatchObject({ ok: false, status: 404 });
        }
      }
      expect((await actions()).find((a) => a.id === card.action.id)!.status).toBe("pending");
      expect((await stays()).length).toBe(before);
      expect(await chat.viewConversation(h.id.Bo, conv)).toBeNull();
      expect(await chat.renameConversation(h.id.Bo, conv, "mine now")).toBe(false);
      expect(await chat.deleteConversation(h.id.Bo, conv)).toBe(false);
      expect((await chat.listConversations(h.id.Bo)).map((x) => x.id)).not.toContain(conv);
      expect(await chat.decideAction({ user: who("Dee"), actionId: "not-a-uuid", decision: "confirm", send: collect().send, client: scripted([]), now: now() })).toMatchObject({ ok: false, status: 404 });
      // sending into someone else's conversation is refused too
      const r = await chat.sendMessage({ user: who("Bo"), text: "hi", conversationId: conv, send: collect().send, client: scripted([]), now: now() });
      expect(r).toMatchObject({ ok: false, status: 404 });
    });

    it("sending a new message instead expires the pending action and tells the model 'not confirmed'", async () => {
      const before = (await stays()).length;
      const { card, conv, toolUseId } = await propose();
      const model = scripted([say("Okay, forgetting that.")]);
      await chat.sendMessage({ user: who("Dee"), text: "actually never mind", conversationId: conv, send: collect().send, client: model, now: now() });
      expect((await actions()).find((a) => a.id === card.action.id)!.status).toBe("expired");
      const r = await resultOf(conv, toolUseId);
      expect(r).toMatchObject({ is_error: true });
      expect(r.content).toMatch(/Not confirmed/);
      const sent = model.calls[0].messages;
      expect(JSON.stringify(sent)).toMatch(/Not confirmed/);
      // later Confirm is refused
      expect(await chat.decideAction({ user: who("Dee"), actionId: card.action.id, decision: "confirm", send: collect().send, client: scripted([]), now: now() })).toMatchObject({ ok: false, status: 409 });
      expect((await stays()).length).toBe(before);
    });

    it("an admin's write (grocery list) works the same way, and a demoted admin can't confirm it", async () => {
      const call = callTool("add_grocery_items", { items: ["propane"] });
      const model = scripted([call, say("Added propane.")]);
      const c = collect();
      const r = await chat.sendMessage({ user: who("Ada"), text: "Add propane to the grocery list", send: c.send, client: model, now: now() });
      if (!r.ok) throw new Error(r.error);
      const card = c.events.find((e) => e.t === "confirm") as Any;
      expect(card.action.summary).toBe("Add to the grocery list: propane");
      expect(await db.select().from(schema.groceryItems)).toHaveLength(0);
      // Ada is demoted before confirming: the admin tool is no longer hers
      const stale = { ...who("Ada"), role: "visitor" as const };
      const refused = await chat.decideAction({ user: stale, actionId: card.action.id, decision: "confirm", send: collect().send, client: scripted([say("I can't.")]), now: now() });
      expect(refused).toMatchObject({ ok: true, status: "failed" });
      expect(await db.select().from(schema.groceryItems)).toHaveLength(0);
      const second = await chat.sendMessage({ user: who("Ada"), text: "Add propane to the grocery list", send: c.send, client: scripted([callTool("add_grocery_items", { items: ["propane"] }), say("Added propane.")]), now: now() });
      if (!second.ok) throw new Error(second.error);
      const card2 = c.events.filter((e) => e.t === "confirm").at(-1) as Any;
      const ok = await chat.decideAction({ user: who("Ada"), actionId: card2.action.id, decision: "confirm", send: collect().send, client: scripted([say("Added propane.")]), now: now() });
      expect(ok).toMatchObject({ ok: true, status: "executed" });
      const items = await db.select().from(schema.groceryItems);
      expect(items.map((i) => i.name)).toEqual(["propane"]);
    });

    it("a failing tool is reported to the model and recorded as failed", async () => {
      const call = callTool("rsvp", { eventId: 99999, occurrence: "2026-12-01T00:00:00.000Z", answer: "yes" });
      const c = collect();
      const r = await chat.sendMessage({ user: who("Dee"), text: "rsvp yes", send: c.send, client: scripted([call, say("x")]), now: now() });
      if (!r.ok) throw new Error(r.error);
      const card = c.events.find((e) => e.t === "confirm") as Any;
      const model = scripted([say("That event isn't open.")]);
      const d = await chat.decideAction({ user: who("Dee"), actionId: card.action.id, decision: "confirm", send: collect().send, client: model, now: now() });
      expect(d).toMatchObject({ ok: true, status: "failed" });
      expect((await actions()).find((a) => a.id === card.action.id)).toMatchObject({ status: "failed" });
      expect((model.calls[0].messages.at(-1)!.content[0] as Any)).toMatchObject({ is_error: true });
    });
  });

  describe("limits", () => {
    it("budget exceeded: friendly message, the model is never called", async () => {
      await db.insert(schema.aiUsage).values({ userId: h.id.Ada, feature: "chat", model: "m", costMicros: 10_000_000 });
      const model = scripted([say("should not be used")]);
      const c = collect();
      const at = new Date();
      const r = await chat.sendMessage({ user: who("Eve"), text: "hello?", send: c.send, client: model, now: at });
      expect(r.ok).toBe(true);
      expect(model.calls).toHaveLength(0);
      const { next } = usageLib.monthBounds(at, "America/New_York");
      const label = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "America/New_York" }).format(next);
      expect(c.text()).toContain(`out of juice until ${label}`);
      expect(c.text()).toMatch(/until \w+ 1\./);
      await db.delete(schema.aiUsage);
    });
    it("budget exceeded mid-conversation also stops a continued turn", async () => {
      const { card } = await propose("Dee");
      await db.insert(schema.aiUsage).values({ userId: h.id.Ada, feature: "chat", model: "m", costMicros: 10_000_000 });
      const model = scripted([say("nope")]);
      const c = collect();
      const r = await chat.decideAction({ user: who("Dee"), actionId: card.action.id, decision: "confirm", send: c.send, client: model, now: now() });
      expect(r).toMatchObject({ ok: true, status: "executed", continued: false }); // the change still ran; only the chatter stopped
      expect(model.calls).toHaveLength(0);
      expect(c.text()).toMatch(/out of juice/);
      await db.delete(schema.aiUsage);
    });
    it("a month's spend is counted in the house time zone", async () => {
      const tz = "America/New_York";
      const { start } = usageLib.monthBounds(new Date("2026-12-15T12:00:00Z"), tz);
      expect(start.toISOString()).toBe("2026-12-01T05:00:00.000Z");
      expect(usageLib.monthBounds(new Date("2026-12-01T03:00:00Z"), tz).start.toISOString()).toBe("2026-11-01T04:00:00.000Z"); // still November in New York
      expect(usageLib.monthBounds(new Date("2026-12-31T23:00:00Z"), tz).next.toISOString()).toBe("2027-01-01T05:00:00.000Z");
      await db.insert(schema.aiUsage).values([{ userId: null, feature: "chat", model: "m", costMicros: 1_500_000, createdAt: new Date("2026-12-10T12:00:00Z") }, { userId: null, feature: "chat", model: "m", costMicros: 9_000_000, createdAt: new Date("2026-11-10T12:00:00Z") }]);
      expect(await usageLib.monthSpendMicros(new Date("2026-12-15T12:00:00Z"), tz)).toBe(1_500_000);
      const st = await usageLib.budgetStatus(new Date("2026-12-15T12:00:00Z"), tz);
      expect(st).toMatchObject({ spentUsd: 1.5, budgetUsd: 10, exceeded: false });
      expect((await usageLib.budgetStatus(new Date("2026-11-15T12:00:00Z"), tz, { AI_MONTHLY_BUDGET_USD: "8" })).exceeded).toBe(true);
      await db.delete(schema.aiUsage);
    });
    it("rate limit: visitors 30 an hour, admins 120; a deleted conversation does not reset it", async () => {
      const model = scripted(Array.from({ length: 200 }, () => say("ok")));
      const { sendMessage } = chat;
      const at = now();
      let last: Any = null;
      let n = 0;
      let convId: number | undefined;
      for (; n < 40; n++) {
        last = await sendMessage({ user: who("Cy"), text: `hi ${n}`, conversationId: convId, send: collect().send, client: model, now: at });
        if (!last.ok) break;
        convId = last.conversationId;
      }
      expect(n).toBe(30);
      expect(last).toMatchObject({ ok: false, status: 429 });
      expect(last.error).toMatch(/30 an hour/);
      await chat.deleteConversation(h.id.Cy, convId!);
      expect(await sendMessage({ user: who("Cy"), text: "again", send: collect().send, client: model, now: at })).toMatchObject({ ok: false, status: 429 });
      expect(await sendMessage({ user: who("Bo"), text: "other person", send: collect().send, client: model, now: at })).toMatchObject({ ok: true });
      // an hour later it is open again
      expect(await sendMessage({ user: who("Cy"), text: "later", send: collect().send, client: model, now: new Date(at.getTime() + 3601_000) })).toMatchObject({ ok: true });
      const { allowChatMessage } = await import("@/lib/ratelimit");
      const [boss] = await db.insert(schema.users).values({ name: "Boss Admin", email: "boss@example.com", role: "admin" }).returning();
      let admin = 0;
      while ((await allowChatMessage(boss.id, "admin", at)).ok) admin++;
      expect(admin).toBe(120);
    });
    it("messages over 4000 characters (or empty) are refused before anything is stored", async () => {
      const model = scripted([say("no")]);
      const n = (await db.select().from(schema.chatConversations)).length;
      expect(await chat.sendMessage({ user: who("Dee"), text: "x".repeat(4001), send: collect().send, client: model, now: now() })).toMatchObject({ ok: false, status: 400 });
      expect(await chat.sendMessage({ user: who("Dee"), text: "   ", send: collect().send, client: model, now: now() })).toMatchObject({ ok: false, status: 400 });
      expect((await chat.sendMessage({ user: who("Dee"), text: "y".repeat(4000), send: collect().send, client: model, now: now() })).ok).toBe(true);
      expect((await db.select().from(schema.chatConversations)).length).toBe(n + 1);
    });
  });

  describe("errors", () => {
    it("a failing model call becomes a friendly message and is recorded through the app's error alerts", async () => {
      const c = collect();
      const model = scripted([new ModelError("Anthropic is rate limiting or overloaded (429): slow down", "The house assistant is busy right now. Please try again in a minute.", 429)]);
      const r = await chat.sendMessage({ user: who("Dee"), text: "hello there", send: c.send, client: model, now: now() });
      expect(r.ok).toBe(true);
      const err = c.events.find((e) => e.t === "error") as Any;
      expect(err.message).toMatch(/busy right now/);
      expect(err.message).not.toMatch(/429|Anthropic/);
      const rows = await db.select().from(schema.appErrors);
      expect(rows.some((e) => /rate limiting or overloaded/.test(e.message) && e.route === "/api/ask")).toBe(true);
      const odd = scripted([Object.assign(new Error("boom with sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789"), { status: 401 })]);
      const c2 = collect();
      await chat.sendMessage({ user: who("Dee"), text: "again", send: c2.send, client: odd, now: now() });
      expect((c2.events.find((e) => e.t === "error") as Any).message).toMatch(/isn't set up properly/);
      expect(JSON.stringify(await db.select().from(schema.appErrors))).not.toMatch(/sk-ant-api03-abcdefgh/);
    });
    it("a tool that throws an unexpected error doesn't break the turn", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const { visitorTools } = await import("@/lib/assistant/visitor-tools");
      const t = visitorTools.find((x) => x.name === "my_points")!;
      const orig = t.run;
      t.run = async () => { throw new Error("db exploded"); };
      try {
        const model = scripted([callTool("my_points"), say("Sorry, that failed.")]);
        await chat.sendMessage({ user: who("Dee"), text: "points?", send: collect().send, client: model, now: now() });
        expect((model.calls[1].messages.at(-1)!.content[0] as Any)).toMatchObject({ is_error: true, content: "Something went wrong running that tool." });
      } finally {
        t.run = orig;
        spy.mockRestore();
      }
    });
  });

  describe("history and the conversation view", () => {
    it("trims to the last 30 messages, starts on a user message and keeps tool pairs whole", async () => {
      const { trimHistory } = await import("@/lib/assistant/history");
      const msgs: Any[] = [];
      for (let i = 0; i < 40; i++) {
        msgs.push({ role: "user", content: [{ type: "text", text: `q${i}` }] });
        msgs.push({ role: "assistant", content: [{ type: "tool_use", id: `t${i}`, name: "x", input: {} }] });
        msgs.push({ role: "user", content: [{ type: "tool_result", tool_use_id: `t${i}`, content: "r" }] });
        msgs.push({ role: "assistant", content: [{ type: "text", text: `a${i}` }] });
      }
      const t = trimHistory(msgs);
      expect(t.length).toBeLessThanOrEqual(30);
      expect(t[0].role).toBe("user");
      expect(t[0].content[0].type).toBe("text");
      const uses = new Set(t.flatMap((m) => m.content).filter((b) => b.type === "tool_use").map((b: Any) => b.id));
      for (const b of t.flatMap((m) => m.content)) if (b.type === "tool_result") expect(uses.has(b.tool_use_id)).toBe(true);
      // token cap
      const big = Array.from({ length: 6 }, (_, i) => [{ role: "user", content: [{ type: "text", text: "x".repeat(60_000) }] }, { role: "assistant", content: [{ type: "text", text: `a${i}` }] }]).flat() as Any[];
      const small = trimHistory(big);
      expect(small.reduce((n, m) => n + JSON.stringify(m.content).length / 3.5, 0)).toBeLessThanOrEqual(60_000);
      expect(small[0].role).toBe("user");
    });
    it("the browser view has text, tool chips and confirm cards, and never tool results", async () => {
      const { conv, card } = await propose("Eve");
      const v = (await chat.viewConversation(h.id.Eve, conv))!;
      expect(v.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
      expect(v.messages[1].parts.some((p) => p.type === "confirm" && p.action.id === card.action.id)).toBe(true);
      expect(JSON.stringify(v)).not.toMatch(/waiting for the person|tool_result/);
    });
    it("rename and delete work for the owner only", async () => {
      const { conv } = await propose("Eve");
      expect(await chat.renameConversation(h.id.Eve, conv, "  Trip   plans ")).toBe(true);
      expect((await chat.listConversations(h.id.Eve)).find((c) => c.id === conv)!.title).toBe("Trip plans");
      expect(await chat.renameConversation(h.id.Eve, conv, "   ")).toBe(false);
      expect(await chat.deleteConversation(h.id.Eve, conv)).toBe(true);
      expect(await chat.viewConversation(h.id.Eve, conv)).toBeNull();
      expect((await db.select().from(schema.chatActions)).some((a) => a.conversationId === conv)).toBe(false);
    });
  });

  describe("pinned notes ('Ask about these')", () => {
    it("an admin's pinned notes become context in the first message; a visitor's are ignored", async () => {
      const notes = await db.select().from(schema.brainNotes);
      const secret = notes.find((n) => /SECRET-NOTE/.test(n.body))!;
      const model = scripted([say("Here is the summary.")]);
      const c = collect();
      const r = await chat.sendMessage({ user: who("Ada"), text: "Summarize these", pinnedNoteIds: [secret.id], send: c.send, client: model, now: now() });
      if (!r.ok) throw new Error(r.error);
      const first = model.calls[0].messages[0].content as Any[];
      expect(first[0].text).toContain("[pinned notes]");
      expect(first[0].text).toContain("SECRET-NOTE");
      expect(first[1]).toMatchObject({ type: "text", text: "Summarize these" });
      const view = (await chat.viewConversation(h.id.Ada, r.conversationId))!;
      expect(view.messages[0].pinned).toBe(1);
      expect(JSON.stringify(view)).not.toContain("SECRET-NOTE");
      const vModel = scripted([say("ok")]);
      await chat.sendMessage({ user: who("Dee"), text: "Summarize these", pinnedNoteIds: [secret.id], send: collect().send, client: vModel, now: now() });
      expect(JSON.stringify(vModel.calls[0])).not.toContain("SECRET-NOTE");
    });
  });

  describe("recent assistant changes (audit trail)", () => {
    it("lists who proposed what and how it ended", async () => {
      const rows = await chat.recentActions(50);
      expect(rows.length).toBeGreaterThan(3);
      expect(new Set(rows.map((r) => r.status))).toEqual(expect.objectContaining(new Set(["executed", "declined", "expired"])));
      expect(rows[0]).toEqual(expect.objectContaining({ tool: expect.any(String), summary: expect.any(String), userName: expect.any(String) }));
    });
  });
});
