import { z } from "zod";
import { decideAction } from "@/lib/assistant/chat";
import { actor, assistantOn, json, ndjson } from "@/lib/assistant/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Confirm or cancel a change the assistant proposed. Confirming runs it exactly once, then the assistant carries on (streamed). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const who = await actor(req, { needsJson: true });
  if ("res" in who) return who.res;
  if (!assistantOn()) return json({ error: "The house assistant isn't switched on." }, 503);
  const parsed = z.object({ decision: z.enum(["confirm", "decline"]) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Choose confirm or decline." }, 400);
  const { id } = await ctx.params;
  return ndjson(async (send) => {
    const r = await decideAction({ user: who.user, actionId: id, decision: parsed.data.decision, send });
    if (!r.ok) {
      send({ t: "error", message: r.error });
      send({ t: "done" });
    }
  }, "/api/ask/actions");
}
