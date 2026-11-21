import { deleteAll, listKeys } from "@/lib/applets/data";
import { appletUser, errorResponse, json } from "@/lib/applets/api";

export const dynamic = "force-dynamic";

/** The keys this person has saved for the tool (never anyone else's). */
export async function GET(_req: Request, ctx: { params: Promise<{ applet: string }> }) {
  try {
    const user = await appletUser((await ctx.params).applet);
    return json({ keys: (await listKeys(user.id, (await ctx.params).applet)).map((k) => ({ ...k, updatedAt: k.updatedAt.toISOString() })) });
  } catch (e) { return errorResponse(e); }
}

/** Delete everything this person saved for the tool. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ applet: string }> }) {
  try {
    const { applet } = await ctx.params;
    const user = await appletUser(applet);
    return json({ deleted: await deleteAll(user.id, applet) });
  } catch (e) { return errorResponse(e); }
}
