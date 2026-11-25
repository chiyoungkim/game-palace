import { z } from "zod";
import { deleteConversation, renameConversation, viewConversation } from "@/lib/assistant/chat";
import { actor, json } from "@/lib/assistant/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const idOf = async (c: Ctx) => Number((await c.params).id);

export async function GET(req: Request, c: Ctx) {
  const who = await actor(req);
  if ("res" in who) return who.res;
  const v = await viewConversation(who.user.id, await idOf(c));
  return v ? json(v) : json({ error: "Not found." }, 404);
}

export async function PATCH(req: Request, c: Ctx) {
  const who = await actor(req, { needsJson: true });
  if ("res" in who) return who.res;
  const parsed = z.object({ title: z.string().min(1).max(200) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Give the chat a name." }, 400);
  return (await renameConversation(who.user.id, await idOf(c), parsed.data.title)) ? json({ ok: true }) : json({ error: "Not found." }, 404);
}

export async function DELETE(req: Request, c: Ctx) {
  const who = await actor(req);
  if ("res" in who) return who.res;
  return (await deleteConversation(who.user.id, await idOf(c))) ? json({ ok: true }) : json({ error: "Not found." }, 404);
}
