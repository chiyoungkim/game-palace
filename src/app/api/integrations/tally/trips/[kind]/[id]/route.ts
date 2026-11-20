import { gate, jsonOk, logIntegration, notFound } from "@/lib/integration/inbound";
import { getTrip } from "@/lib/integration/trips";

export const dynamic = "force-dynamic";

/** One trip, same visibility as the list; 404 when the requester may not see it. */
export async function GET(req: Request, ctx: { params: Promise<{ kind: string; id: string }> }) {
  const label = "GET /api/integrations/tally/trips/[kind]/[id]";
  const blocked = await gate(req, label);
  if (blocked) return blocked;
  const { kind, id } = await ctx.params;
  const trip = await getTrip(kind, decodeURIComponent(id), new URL(req.url).searchParams.get("email"));
  if (!trip) {
    await logIntegration("in", label, 404);
    return notFound();
  }
  await logIntegration("in", label, 200);
  return jsonOk(trip);
}
