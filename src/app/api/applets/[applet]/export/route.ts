import { exportAll } from "@/lib/applets/data";
import { appletUser, errorResponse } from "@/lib/applets/api";

export const dynamic = "force-dynamic";

/** Download everything this person saved for the tool as JSON. */
export async function GET(_req: Request, ctx: { params: Promise<{ applet: string }> }) {
  try {
    const { applet } = await ctx.params;
    const user = await appletUser(applet);
    const data = await exportAll(user.id, applet);
    return new Response(JSON.stringify(data, null, 2), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${applet}-my-data.json"`, "Cache-Control": "no-store" } });
  } catch (e) { return errorResponse(e); }
}
