import Link from "next/link";
import { withdrawRequest } from "@/app/actions/portal";
import { ConfirmButton } from "@/components/client";
import { Badge, Empty } from "@/components/ui";
import { requireUserPage } from "@/lib/authz";
import { fmtRange } from "@/lib/format";
import { loadMyStays, type StayCard } from "@/lib/portal-data";

export const metadata = { title: "My stays · Game Palace" };

function Card({ s, tz }: { s: StayCard; tz: string }) {
  return (
    <li className="card p-4" data-testid="stay-card">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/my-stays/${s.id}`} className="font-semibold text-walnut hover:underline">{fmtRange(s.arriveAt, s.departAt, tz)}</Link>
        {s.status === "requested" && <Badge tone="pending">waiting for approval</Badge>}
        {s.cancelled && <Badge tone="cancelled">cancelled</Badge>}
        {s.declined && <Badge tone="declined">declined</Badge>}
        {s.pendingChange && <Badge tone="pending">{s.pendingChange.summary} · pending</Badge>}
      </div>
      <p className="text-sm text-muted">{s.external ? "📍 " : "🏠 "}{s.place}{s.withPartner ? ` · with ${s.withPartner}` : ""}{s.dog ? " · 🐕" : ""}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Link href={`/my-stays/${s.id}`} className="btn btn-sm">Details</Link>
        {s.status === "requested" && <Link href={`/my-stays/${s.id}?edit=1`} className="btn btn-sm">Edit</Link>}
        {s.status === "requested" && (
          <form action={withdrawRequest}>
            <input type="hidden" name="id" value={s.id} />
            <ConfirmButton message="Withdraw this request?">Withdraw</ConfirmButton>
          </form>
        )}
      </div>
    </li>
  );
}

export default async function MyStays() {
  const user = await requireUserPage();
  const d = await loadMyStays({ id: user.id, role: user.role, name: user.name }, new Date());
  const none = d.upcoming.length + d.pending.length + d.past.length === 0;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">My stays</h1>
        <Link href="/request" className="btn btn-primary">Request a stay</Link>
      </div>
      {none && <Empty>No stays yet. Ask for one and it&apos;ll show up here.</Empty>}
      {d.pending.length > 0 && <section aria-label="Pending"><h2 className="mb-2 text-lg font-semibold text-walnut">Pending</h2><ul className="space-y-3" data-testid="pending-stays">{d.pending.map((s) => <Card key={s.id} s={s} tz={d.tz} />)}</ul></section>}
      {d.upcoming.length > 0 && <section aria-label="Upcoming"><h2 className="mb-2 text-lg font-semibold text-walnut">Upcoming</h2><ul className="space-y-3" data-testid="upcoming-stays">{d.upcoming.map((s) => <Card key={s.id} s={s} tz={d.tz} />)}</ul></section>}
      {d.past.length > 0 && <section aria-label="Past"><h2 className="mb-2 text-lg font-semibold text-walnut">Past</h2><ul className="space-y-3" data-testid="past-stays">{d.past.map((s) => <Card key={s.id} s={s} tz={d.tz} />)}</ul></section>}
    </div>
  );
}
