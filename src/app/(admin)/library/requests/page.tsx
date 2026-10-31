import { requireAdminPage } from "@/lib/authz";
import Link from "next/link";
import { decideGameRequest } from "@/app/actions/library";
import { ActionForm } from "@/components/client";
import { Badge, Check, Empty, Hidden, PageHeader, Section, Warnings } from "@/components/ui";
import { getDb, schema } from "@/db";
import { loadHouse } from "@/lib/data";
import { fmtDay } from "@/lib/format";
import { warningsForRequest } from "@/lib/gamewarn";

export default async function RequestsPage() {
  await requireAdminPage();
  const db = await getDb();
  const house = await loadHouse();
  const games = await db.select().from(schema.games);
  const reqs = (await db.select().from(schema.gameRequests)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const gameName = (id: number) => games.find((g) => g.id === id)?.name ?? "Deleted game";
  const pending = reqs.filter((r) => r.status === "pending");
  const decided = reqs.filter((r) => r.status !== "pending");
  const warnings = new Map(await Promise.all(pending.map(async (r) => [r.id, await warningsForRequest(r.id)] as const)));
  return (
    <>
      <PageHeader title="Game requests" subtitle="Approved reservations show on the Palace calendar." actions={<Link className="btn" href="/library">← Library</Link>} />
      <div className="space-y-4">
        <Section title={`Pending (${pending.length})`}>
          {pending.length === 0 ? (
            <Empty>No requests waiting.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {pending.map((r) => {
                const w = warnings.get(r.id) ?? [];
                const stay = r.stayId ? house.stays.find((s) => s.id === r.stayId) : null;
                return (
                  <li key={r.id} className="py-3" data-request={r.id}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-walnut">
                          <Link className="hover:underline" href={`/library?game=${r.gameId}`}>{gameName(r.gameId)}</Link>{" "}
                          <span className="badge bg-muted/15 text-muted">{r.kind}</span>
                        </div>
                        <div className="text-sm text-muted">
                          {house.userById.get(r.requestedById)?.name}
                          {r.forDate ? ` · for ${r.forDate}` : ""}
                          {stay ? ` · stay ${fmtDay(stay.arriveAt, house.settings.timezone)}` : ""}
                        </div>
                        {r.note && <p className="text-sm">{r.note}</p>}
                      </div>
                    </div>
                    <Warnings warnings={w} className="mt-2" />
                    <ActionForm action={decideGameRequest} className="mt-2 flex flex-wrap items-center gap-2">
                      <Hidden name="id" value={r.id} />
                      {w.length > 0 && <Check name="override" label="Approve anyway" />}
                      <button name="decision" value="approved" className="btn btn-primary btn-sm">Approve</button>
                      <button name="decision" value="declined" className="btn btn-sm">Decline</button>
                    </ActionForm>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
        <Section title="History">
          {decided.length === 0 ? (
            <Empty>Nothing decided yet.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {decided.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{gameName(r.gameId)} · {r.kind}{r.forDate ? ` · ${r.forDate}` : ""} · {house.userById.get(r.requestedById)?.name}</span>
                  <span className="flex items-center gap-2">
                    <Badge tone={r.status} />
                    {r.status === "approved" && (
                      <ActionForm action={decideGameRequest}>
                        <Hidden name="id" value={r.id} />
                        <button name="decision" value="cancelled" className="btn btn-sm btn-danger">Cancel</button>
                      </ActionForm>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
