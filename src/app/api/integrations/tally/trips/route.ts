import { gate, jsonOk, logIntegration } from "@/lib/integration/inbound";
import { listTrips } from "@/lib/integration/trips";

export const dynamic = "force-dynamic";

/** Tally -> GP: the trips (stays and events) the requester was part of. Signature only. */
export async function GET(req: Request) {
  const label = "GET /api/integrations/tally/trips";
  const blocked = await gate(req, label);
  if (blocked) return blocked;
  const sp = new URL(req.url).searchParams;
  const r = await listTrips(sp.get("email"), sp.get("from"), sp.get("to"));
  if ("error" in r) {
    await logIntegration("in", label, 400);
    return new Response(JSON.stringify({ error: r.error }), { status: 400, headers: { "Content-Type": "application/json" } });
  }
  await logIntegration("in", label, 200);
  return jsonOk(r);
}
