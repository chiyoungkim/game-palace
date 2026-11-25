import type { ContentBlock, ModelClient, ModelParams, ModelResponse, TextBlock, ToolUseBlock } from "./model";

/**
 * A scripted stand-in for the model, for local development, Playwright and unit tests. It is only ever returned by
 * getModelClient() when fakeModelEnabled() (AI_FAKE_MODEL=1, not production, not Vercel). It reads the last thing the
 * person said and either calls one of the tools it was offered or answers from the last tool result.
 */

const USAGE = { inputTokens: 1200, outputTokens: 60, cacheReadTokens: 0, cacheWriteTokens: 0 };
let n = 0;
const id = () => `toolu_fake_${Date.now().toString(36)}_${++n}`;

const lastRealUserText = (p: ModelParams): string => {
  for (let i = p.messages.length - 1; i >= 0; i--) {
    const m = p.messages[i];
    if (m.role !== "user") continue;
    const t = m.content.filter((b): b is TextBlock => b.type === "text" && !b.text.startsWith("[pinned notes]")).map((b) => b.text).join(" ");
    if (t.trim()) return t;
  }
  return "";
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
function nextWeekday(from: Date, weekday: number, minDays: number): Date {
  let d = new Date(from.getTime() + minDays * 86400_000);
  while (d.getUTCDay() !== weekday) d = new Date(d.getTime() + 86400_000);
  return d;
}

/** Plain words for a tool result, so the scripted answer reads naturally. */
function readable(content: string): string {
  try {
    const j = JSON.parse(content) as Record<string, unknown>;
    const results = j.results as { title?: string; text?: string }[] | undefined;
    if (results?.length) return results.slice(0, 2).map((r) => `${r.title ? `**${r.title}**: ` : ""}${(r.text ?? "").slice(0, 200)}`).join("\n\n");
    if (Array.isArray(j.days)) return `Availability: ${(j.days as { day: string; label: string }[]).map((d) => `${d.day} ${d.label}`).join(", ")}`;
    if (typeof j.message === "string") return j.message;
    if (j.requested || j.created || j.saved || j.added) return `Done. ${JSON.stringify(j).slice(0, 220)}`;
    return JSON.stringify(j).slice(0, 260);
  } catch {
    return content.slice(0, 260);
  }
}

export function fakeModel(now: () => Date = () => new Date()): ModelClient {
  return {
    async respond(params: ModelParams, onText): Promise<ModelResponse> {
      const has = (name: string) => params.tools.some((t) => t.name === name);
      const first = (...names: string[]) => names.find(has);
      const last = params.messages[params.messages.length - 1];
      const say = async (text: string): Promise<ModelResponse> => {
        for (const w of text.match(/\S+\s*/g) ?? []) {
          onText?.(w);
          await new Promise((r) => setTimeout(r, 4));
        }
        return { content: [{ type: "text", text }], stopReason: "end_turn", usage: USAGE };
      };
      const call = (name: string, input: Record<string, unknown>, lead = ""): ModelResponse => {
        if (lead) onText?.(lead);
        const blocks: (TextBlock | ToolUseBlock)[] = [...(lead ? [{ type: "text" as const, text: lead }] : []), { type: "tool_use", id: id(), name, input }];
        return { content: blocks, stopReason: "tool_use", usage: USAGE };
      };
      if (params.system[0]?.text.startsWith("You tag short personal notes")) {
        const text = params.messages[0].content.map((b) => (b.type === "text" ? b.text : "")).join("");
        const known = (/Existing tags: (.*)/.exec(text)?.[1] ?? "").split(",").map((t) => t.trim()).filter((t) => t && !t.startsWith("("));
        const body = text.toLowerCase();
        const hits = known.filter((t) => body.includes(t.replace(/-/g, " ")) || body.includes(t));
        const fresh = /wi-?fi|password/.test(body) ? "wifi" : /grill|propane/.test(body) ? "grill" : "ideas";
        return { content: [{ type: "text", text: JSON.stringify({ tags: [...hits.slice(0, 2), fresh] }) }], stopReason: "end_turn", usage: { ...USAGE, outputTokens: 20 } };
      }
      const asked = lastRealUserText(params).toLowerCase();
      if (/\b(boom|explode)\b/.test(asked)) throw new Error("fake model exploded");

      // Answer after tool results
      const results = last.role === "user" ? last.content.filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result") : [];
      if (results.length) {
        const r = results[0];
        const prevCall = params.messages.flatMap((m) => m.content).find((b): b is ToolUseBlock => b.type === "tool_use" && b.id === r.tool_use_id);
        if (/^the person declined/i.test(r.content)) return say("No problem, I haven't changed anything.");
        if (/^not confirmed|^this change was not confirmed|^that confirmation expired/i.test(r.content)) return say("Okay, I left that alone. Nothing was changed.");
        if (r.is_error) return say(`That didn't work: ${r.content.slice(0, 200)}`);
        if (prevCall?.name === "upcoming_events" && /rsvp/.test(asked) && has("rsvp")) {
          try {
            const ev = (JSON.parse(r.content) as { events?: { eventId: number; occurrence: string }[] }).events?.[0];
            if (ev) return call("rsvp", { eventId: ev.eventId, occurrence: ev.occurrence, answer: "yes" }, "Let me RSVP you for that one. ");
          } catch { /* fall through */ }
        }
        return say(`**Done.** ${readable(r.content)}`);
      }

      const today = now();
      if (/wi-?fi|password|internet/.test(asked)) {
        const t = first("search_knowledge");
        if (t) return call(t, { query: "wifi" }, "Let me check the house guide. ");
      }
      if (/\b(free|available|availability|open)\b|basement/.test(asked)) {
        const from = nextWeekday(today, 5, 7), to = nextWeekday(today, 0, 7);
        const t = first("availability", "get_availability");
        if (t) return call(t, { from: iso(from), to: iso(to > from ? to : new Date(from.getTime() + 2 * 86400_000)) }, "Checking availability… ");
      }
      if (/\b(request|book)\b.*\bstay\b|\bstay\b.*\b(request|book)|\bi'?d like to stay\b|\brequest a stay\b/.test(asked) && has("request_stay")) {
        const arrive = nextWeekday(today, 5, 21), depart = new Date(arrive.getTime() + 2 * 86400_000);
        return call("request_stay", { arriveAt: `${iso(arrive)}T15:00`, departAt: `${iso(depart)}T11:00`, withPartner: false, notes: "Booked through the house assistant" }, "I can send that request for you. ");
      }
      if (/game/.test(asked) && has("find_games")) return call("find_games", { players: 6 }, "Looking through the library… ");
      if (/rsvp|\bevents?\b|game night/.test(asked) && has("upcoming_events")) return call("upcoming_events", {}, "Checking what's coming up… ");
      if (/\bpoints?\b|gpp/.test(asked) && has("my_points")) return call("my_points", {});
      if (/my stays?|my requests?|am i staying/.test(asked) && has("my_stays")) return call("my_stays", {});
      if (/who'?s here|this weekend|in the house/.test(asked) && has("get_overview")) return call("get_overview", {}, "Checking the house… ");
      if (/chores?/.test(asked) && has("get_this_week_chores")) return call("get_this_week_chores", {}, "Checking the chore list… ");
      if (/grocer|propane|add .* to the (shopping|grocery)/.test(asked) && has("add_grocery_items")) {
        const m = /add (.+?) to the/.exec(asked);
        return call("add_grocery_items", { items: [m ? m[1] : "propane"] }, "Sure. ");
      }
      if (/\b(remember|note that|save a note|jot)\b/.test(asked) && has("add_note")) return call("add_note", { title: "From the assistant", body: lastRealUserText(params).slice(0, 500), tags: ["assistant"] }, "I'll save that. ");
      if (/\bnotes?\b/.test(asked) && has("search_notes")) return call("search_notes", { query: asked.replace(/.*\bnotes?\b/, "").trim() || undefined, limit: 5 });
      if (/pinned notes|these notes|summari[sz]e/.test(asked) && /notes/.test(JSON.stringify(params.messages[0]?.content ?? ""))) return say("Here is a quick summary of the notes you pinned: they are all about running the house.");
      return say("I'm not sure — ask the hosts.");
    },
  };
}
