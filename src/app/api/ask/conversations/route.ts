import { listConversations } from "@/lib/assistant/chat";
import { actor, json } from "@/lib/assistant/http";

export const dynamic = "force-dynamic";

/** The signed-in person's own conversations, newest first. */
export async function GET(req: Request) {
  const who = await actor(req);
  if ("res" in who) return who.res;
  return json({ conversations: await listConversations(who.user.id) });
}
