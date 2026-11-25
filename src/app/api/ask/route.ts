import { z } from "zod";
import { MAX_MESSAGE_CHARS, sendMessage } from "@/lib/assistant/chat";
import { actor, assistantOn, json, ndjson } from "@/lib/assistant/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const body = z.object({
  message: z.string().min(1).max(MAX_MESSAGE_CHARS + 1000),
  conversationId: z.number().int().positive().nullish(),
  pinnedNoteIds: z.array(z.number().int().positive()).max(20).optional(),
});

/** Send a message; the answer streams back as JSON lines (text, tool activity, confirm cards). */
export async function POST(req: Request) {
  const who = await actor(req, { needsJson: true });
  if ("res" in who) return who.res;
  if (!assistantOn()) return json({ error: "The house assistant isn't switched on." }, 503);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "That message couldn't be read." }, 400);
  const { message, conversationId, pinnedNoteIds } = parsed.data;
  return ndjson(async (send) => {
    const r = await sendMessage({ user: who.user, text: message, conversationId, pinnedNoteIds, send });
    if (!r.ok) {
      send({ t: "error", message: r.error });
      send({ t: "done" });
    }
  }, "/api/ask");
}
