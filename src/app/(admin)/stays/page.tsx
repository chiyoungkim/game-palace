import { requireAdminPage } from "@/lib/authz";
import Link from "next/link";
import { guestLabel, loadHouse } from "@/lib/data";
import { fmtRange, nights } from "@/lib/format";
import { Badge, Empty, LinkButton, PageHeader } from "@/components/ui";

const FILTERS = ["all", "requested", "approved", "declined", "cancelled"] as const;

export default async function StaysPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const status = FILTERS.includes(sp.status as never) ? (sp.status as string) : "all";
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const rows = house.stays
    .filter((s) => status === "all" || s.status === status)
    .sort((a, b) => b.arriveAt.getTime() - a.arriveAt.getTime());
  return (
    <>
      <PageHeader title="Stays" actions={<LinkButton primary href="/stays/new">+ New stay</LinkButton>} />
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <Link key={f} href={f === "all" ? "/stays" : `/stays?status=${f}`} className={`btn btn-sm capitalize ${status === f ? "btn-primary" : ""}`}>
            {f}
          </Link>
        ))}
      </div>
      {rows.length === 0 ? (
        <Empty>No stays here yet.</Empty>
      ) : (
        <ul className="space-y-2">
          {rows.map((s) => (
            <li key={s.id}>
              <Link href={`/stays/${s.id}`} className="card flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3.5 hover:border-brand/50 sm:p-4">
                <div>
                  <div className="flex items-center gap-2 font-semibold text-walnut">
                    {guestLabel(s, house.userById)}
                    {s.visibility === "private" && <span title="Private" aria-label="private">🔒</span>}
                    {s.bringingDog && <span title="Bringing a dog" aria-label="dog">🐕</span>}
                  </div>
                  <div className="text-sm text-muted">{fmtRange(s.arriveAt, s.departAt, tz)} · {nights(s.arriveAt, s.departAt)}n</div>
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-muted">{s.roomId ? house.roomById.get(s.roomId)?.name : "No room"}</span>
                  <Badge tone={s.status} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
