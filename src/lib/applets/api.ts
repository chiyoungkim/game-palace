import { getCurrentUser, getPreview, type SessionUser } from "@/lib/authz";
import { AppletError } from "./data";
import { canUseApplet, getApplet } from "./registry";

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });

/**
 * Everything under /api/applets/<id>/... runs as the REAL signed-in person and only ever touches their own rows.
 * While an admin is previewing someone, every tool call is refused (neither the admin's nor the previewed person's data is served).
 */
export async function appletUser(appletId: string): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AppletError(401, "unauthorized", "Please sign in.");
  if (await getPreview()) throw new AppletError(403, "preview", "Tools are switched off while previewing as someone else.");
  const applet = getApplet(appletId);
  if (!applet || !canUseApplet(appletId, user.role)) throw new AppletError(404, "not_found", "That tool doesn't exist.");
  return user;
}

export const errorResponse = (e: unknown) => {
  if (e instanceof AppletError) return json({ error: e.code, message: e.message, ...e.extra }, e.status, e.status === 429 ? { "Retry-After": "30" } : {});
  console.error("[applets]", e);
  return json({ error: "server", message: "Something went wrong saving. Please try again." }, 500);
};
