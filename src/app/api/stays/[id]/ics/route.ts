import { getCurrentUser } from "@/lib/authz";
import { buildIcs } from "@/lib/ics";
import { loadStayDetail } from "@/lib/portal-data";

export const dynamic = "force-dynamic";

/** One approved stay as a calendar file. Only the guest or partner may download it (everyone else gets 404). */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id)) return new Response("Not found", { status: 404 });
  const d = await loadStayDetail({ id: user.id, role: user.role, name: user.name }, id, new Date());
  if (!d || d.stay.status !== "approved" || d.stay.cancelled) return new Response("Not found", { status: 404 });
  const body = buildIcs(
    [
      {
        uid: `guest-stay-${id}`,
        summary: `Stay at ${d.houseName}`,
        start: d.stay.arriveAt,
        end: d.stay.departAt,
        location: d.stay.details?.address ?? (d.stay.external ? d.stay.place : d.houseName),
        description: `Where: ${d.stay.place}`,
      },
    ],
    { name: `${d.houseName}: my stay`, timezone: d.tz },
  );
  return new Response(body, { headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="stay-${id}.ics"` } });
}
