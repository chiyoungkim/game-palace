import { getCurrentUser } from "@/lib/authz";
import { allowClientReport, MAX_CLIENT_PAYLOAD, reportError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** Browser error reports. Signed-in people only, rate limited, 4 KB cap. Returns no data. */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > MAX_CLIENT_PAYLOAD) return new Response(null, { status: 413 });
  const text = await req.text();
  if (text.length > MAX_CLIENT_PAYLOAD) return new Response(null, { status: 413 });
  let body: { message?: unknown; stack?: unknown; route?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (typeof body.message !== "string" || !body.message.trim()) return new Response(null, { status: 400 });
  if (!(await allowClientReport(user.id))) return new Response(null, { status: 429 });
  await reportError({
    source: "client",
    message: body.message,
    stack: typeof body.stack === "string" ? body.stack : null,
    route: typeof body.route === "string" ? body.route : null,
    userId: user.id,
  });
  return new Response(null, { status: 204 });
}
