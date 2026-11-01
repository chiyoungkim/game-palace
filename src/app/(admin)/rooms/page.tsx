import { requireAdminPage } from "@/lib/authz";
import { deleteRoom, moveRoom } from "@/app/actions/people";
import { ConfirmButton } from "@/components/client";
import { RoomsAccordion, type RoomCardItem } from "@/components/RoomsAccordion";
import { SPACE_TYPES } from "@/lib/space-types";
import { Badge, Hidden, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { VISIBILITY_LABEL } from "@/lib/room-access";
import { guestLabel, loadHouse } from "@/lib/data";
import { fmtDay } from "@/lib/format";

export default async function RoomsPage() {
  await requireAdminPage();
  const house = await loadHouse();
  const viewerRows = await (await getDb()).select().from(schema.roomDetailViewers);
  const people = house.users.filter((u) => u.role !== "admin" && !u.disabled).map((u) => ({ id: u.id, name: u.name }));
  const tz = house.settings.timezone;
  const now = new Date();
  const choreRows = await (await getDb()).select({ roomId: schema.chores.roomId, active: schema.chores.active, checklist: schema.chores.checklist }).from(schema.chores);
  const choresIn = (id: number) => choreRows.filter((c) => c.active && (c.roomId === id || (c.roomId == null && c.checklist.some((i) => i.spaceId === id)))).length;
  const items: RoomCardItem[] = [...house.rooms, ...house.spaces].map((r) => {
    const sameKind = [...house.rooms, ...house.spaces].filter((x) => x.kind === r.kind);
    const pos = sameKind.findIndex((x) => x.id === r.id);
    const ext = r.kind === "external";
    const used = house.stays.some((s) => s.roomId === r.id);
    const next = house.stays.filter((s) => s.roomId === r.id && s.status === "approved" && s.departAt > now).sort((a, b) => a.arriveAt.getTime() - b.arriveAt.getTime())[0];
    return {
      id: `r${r.id}`,
      room: {
        id: r.id, kind: r.kind, floor: r.floor ?? "", spaceType: r.spaceType ?? "", linkedSpaceIds: r.linkedSpaceIds, turnoverChecklist: (r.turnoverChecklist ?? []).join("\n"), locationLabel: r.locationLabel ?? "", address: r.address ?? "", hostContact: r.hostContact ?? "", link: r.link ?? "", detailsVisibility: r.detailsVisibility, viewerIds: viewerRows.filter((v) => v.roomId === r.id).map((v) => v.userId), name: r.name, sleeps: r.sleeps, bedDescription: r.bedDescription ?? "", bathroom: r.bathroom ?? "", notes: r.notes ?? "",
        dogFriendly: r.dogFriendly, active: r.active,
      },
      summary: r.kind === "space" ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="space-summary">
          <span aria-hidden="true" className="text-lg">{(SPACE_TYPES[r.spaceType ?? "other"] ?? SPACE_TYPES.other)[0]}</span>
          <span className="font-semibold text-walnut">{r.name}</span>
          {r.floor && <span className="text-sm text-muted">{r.floor}</span>}
          <span className="text-sm text-muted">{choresIn(r.id)} active chore{choresIn(r.id) === 1 ? "" : "s"}</span>
          {!r.active && <Badge tone="skipped">inactive</Badge>}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-walnut">{r.name}</span>
            {ext && <span className="badge bg-sky/15 text-sky">external</span>}
            {ext && r.locationLabel && <span className="text-sm text-walnut">📍 {r.locationLabel}</span>}
            <span className="text-sm text-muted">{r.sleeps != null ? `sleeps ${r.sleeps}` : "sleeps ?"}</span>
            {r.bathroom && <span className="text-sm text-muted">{r.bathroom}</span>}
            {!ext && r.dogFriendly && <span title="Dog-friendly" aria-label="Dog-friendly">🐕</span>}
            {!r.active ? <Badge tone="skipped">inactive</Badge> : <Badge tone="approved">active</Badge>}
          </div>
          {ext && (
            <p className="mt-0.5 truncate text-xs text-muted" data-testid="details-summary">
              Address: {VISIBILITY_LABEL[r.detailsVisibility]}{viewerRows.filter((v) => v.roomId === r.id).length > 0 ? ` + ${viewerRows.filter((v) => v.roomId === r.id).length}` : ""}
            </p>
          )}
          {ext && (r.address || r.link) && (
            <p className="mt-0.5 truncate text-xs text-muted">
              {r.address}{r.address && r.link ? " · " : ""}
              {r.link && <a href={r.link} target="_blank" rel="noreferrer" className="link">listing ↗</a>}
            </p>
          )}
          {r.notes && <p className="mt-0.5 truncate text-sm text-muted">{r.notes}</p>}
          {next && <p className="mt-0.5 text-xs text-muted">Next: {guestLabel(next, house.userById)}, {fmtDay(next.arriveAt, tz)}</p>}
        </>
      ),
      moves: (
        <>
          <form action={moveRoom}><Hidden name="id" value={r.id} /><input type="hidden" name="dir" value="up" /><button className="btn btn-sm" disabled={pos === 0} aria-label={`Move ${r.name} up`}>↑</button></form>
          <form action={moveRoom}><Hidden name="id" value={r.id} /><input type="hidden" name="dir" value="down" /><button className="btn btn-sm" disabled={pos === sameKind.length - 1} aria-label={`Move ${r.name} down`}>↓</button></form>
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
      <PageHeader title="Rooms" subtitle="Guest rooms are bookable and form the calendar rows. Spaces (kitchen, bathrooms, yard…) hold chores and are never bookable." />
      <RoomsAccordion items={items} people={people} spaces={house.spaces.map((sp) => ({ id: sp.id, name: sp.name, floor: sp.floor ?? "" }))} />
    </>
  );
}
