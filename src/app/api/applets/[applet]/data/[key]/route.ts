import { deleteValue, getValue, putValue, AppletError } from "@/lib/applets/data";
import { appletUser, errorResponse, json } from "@/lib/applets/api";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ applet: string; key: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  try {
    const { applet, key } = await ctx.params;
    const user = await appletUser(applet);
    const row = await getValue(user.id, applet, decodeURIComponent(key));
    // A key with nothing saved is a normal answer (200, value null, version 0) so first visits don't log errors in the browser.
    if (!row) return json({ key: decodeURIComponent(key), value: null, version: 0, updatedAt: null });
    return json({ key: row.key, value: row.value, version: row.version, updatedAt: row.updatedAt.toISOString() });
  } catch (e) { return errorResponse(e); }
}

/** Body: { value: {...}, expectedVersion?: number }. A stale expectedVersion is a 409 with the current version. */
export async function PUT(req: Request, ctx: Ctx) {
  try {
    const { applet, key } = await ctx.params;
    const user = await appletUser(applet);
    const text = await req.text();
    if (text.length > 400_000) throw new AppletError(413, "too_large", "That is too big to save.");
    let body: { value?: unknown; expectedVersion?: unknown };
    try { body = JSON.parse(text); } catch { throw new AppletError(400, "bad_value", "Send JSON: { value, expectedVersion? }."); }
    if (!body || typeof body !== "object") throw new AppletError(400, "bad_value", "Send JSON: { value, expectedVersion? }.");
    const expected = body.expectedVersion === undefined || body.expectedVersion === null ? undefined : Number(body.expectedVersion);
    const r = await putValue(user.id, applet, decodeURIComponent(key), body.value, expected);
    return json(r);
  } catch (e) { return errorResponse(e); }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  try {
    const { applet, key } = await ctx.params;
    const user = await appletUser(applet);
    return json({ deleted: await deleteValue(user.id, applet, decodeURIComponent(key)) });
  } catch (e) { return errorResponse(e); }
}
