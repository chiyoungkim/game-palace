import { requireAdminPage } from "@/lib/authz";
import { deleteRoom, moveRoom } from "@/app/actions/people";
import { ConfirmButton } from "@/components/client";
import { RoomsAccordion, type RoomCardItem } from "@/components/RoomsAccordion";
import { Badge, Hidden, PageHeader } from "@/components/ui";
import { guestLabel, loadHouse } from "@/lib/data";
import { fmtDay } from "@/lib/format";

export default async function RoomsPage() {
  await requireAdminPage();
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const now = new Date();
  const items: RoomCardItem[] = house.rooms.map((r, i) => {
    const used = house.stays.some((s) => s.roomId === r.id);
    const next = house.stays.filter((s) => s.roomId === r.id && s.status === "approved" && s.departAt > now).sort((a, b) => a.arriveAt.getTime() - b.arriveAt.getTime())[0];
    return {
      id: `r${r.id}`,
      room: {
        id: r.id, name: r.name, sleeps: r.sleeps, bedDescription: r.bedDescription ?? "", bathroom: r.bathroom ?? "", notes: r.notes ?? "",
        dogFriendly: r.dogFriendly, active: r.active,
      },
      summary: (
        <>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-walnut">{r.name}</span>
            <span className="text-sm text-muted">sleeps {r.sleeps}</span>
            {r.bathroom && <span className="text-sm text-muted">{r.bathroom}</span>}
            {r.dogFriendly && <span title="Dog-friendly" aria-label="Dog-friendly">🐕</span>}
            {!r.active ? <Badge tone="skipped">inactive</Badge> : <Badge tone="approved">active</Badge>}
          </div>
          {r.notes && <p className="mt-0.5 truncate text-sm text-muted">{r.notes}</p>}
          {next && <p className="mt-0.5 text-xs text-muted">Next: {guestLabel(next, house.userById)}, {fmtDay(next.arriveAt, tz)}</p>}
        </>
      ),
      moves: (
        <>
          <form action={moveRoom}><Hidden name="id" value={r.id} /><input type="hidden" name="dir" value="up" /><button className="btn btn-sm" disabled={i === 0} aria-label={`Move ${r.name} up`}>↑</button></form>
          <form action={moveRoom}><Hidden name="id" value={r.id} /><input type="hidden" name="dir" value="down" /><button className="btn btn-sm" disabled={i === house.rooms.length - 1} aria-label={`Move ${r.name} down`}>↓</button></form>
        </>
      ),
      deleteForm: used ? (
        <p className="text-xs text-muted">This room has stays, so it can&apos;t be deleted. Mark it inactive instead.</p>
      ) : (
        <form action={deleteRoom}><Hidden name="id" value={r.id} /><ConfirmButton message={`Delete ${r.name}?`}>Delete room</ConfirmButton></form>
      ),
    };
  });
  return (
    <>
      <PageHeader title="Rooms" subtitle="Order here is the row order on the calendar." />
      <RoomsAccordion items={items} />
    </>
  );
}
