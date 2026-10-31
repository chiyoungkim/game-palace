import { requireAdminPage } from "@/lib/authz";
import { deleteRoom, moveRoom, saveRoom } from "@/app/actions/people";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { Badge, Check, Field, Hidden, PageHeader, Section } from "@/components/ui";
import { loadHouse, type Room } from "@/lib/data";

function RoomForm({ room }: { room?: Room }) {
  return (
    <ActionForm action={saveRoom} className="space-y-3" resetOnSuccess={!room}>
      {room && <Hidden name="id" value={room.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name"><input name="name" className="input" required defaultValue={room?.name} /></Field>
        <Field label="Sleeps"><input name="sleeps" type="number" min={1} className="input" required defaultValue={room?.sleeps ?? 2} /></Field>
        <Field label="Bed"><input name="bedDescription" className="input" defaultValue={room?.bedDescription ?? ""} placeholder="Queen bed" /></Field>
        <Field label="Bathroom"><input name="bathroom" className="input" defaultValue={room?.bathroom ?? ""} placeholder="Shared hall bath" /></Field>
        <Field label="Notes" className="sm:col-span-2"><input name="notes" className="input" defaultValue={room?.notes ?? ""} /></Field>
      </div>
      <div className="flex flex-wrap gap-x-6">
        <Check name="dogFriendly" label="Dog-friendly" defaultChecked={room?.dogFriendly} />
        <Check name="active" label="Active (bookable)" defaultChecked={room ? room.active : true} />
      </div>
      <Submit className="btn btn-primary btn-sm">{room ? "Save room" : "Add room"}</Submit>
    </ActionForm>
  );
}

export default async function RoomsPage() {
  await requireAdminPage();
  const house = await loadHouse();
  return (
    <>
      <PageHeader title="Rooms" subtitle="Order here is the row order on the calendar." />
      <div className="space-y-4">
        {house.rooms.map((r, i) => {
          const used = house.stays.some((s) => s.roomId === r.id);
          return (
            <Section
              key={r.id}
              title={r.name}
              actions={
                <div className="flex items-center gap-2">
                  {r.dogFriendly && <Badge tone="approved">🐕 dogs ok</Badge>}
                  {!r.active && <Badge tone="skipped">inactive</Badge>}
                  <form action={moveRoom}><Hidden name="id" value={r.id} /><input type="hidden" name="dir" value="up" /><button className="btn btn-sm" disabled={i === 0} aria-label={`Move ${r.name} up`}>↑</button></form>
                  <form action={moveRoom}><Hidden name="id" value={r.id} /><input type="hidden" name="dir" value="down" /><button className="btn btn-sm" disabled={i === house.rooms.length - 1} aria-label={`Move ${r.name} down`}>↓</button></form>
                </div>
              }
            >
              <RoomForm room={r} />
              {!used && (
                <form action={deleteRoom} className="mt-3">
                  <Hidden name="id" value={r.id} />
                  <ConfirmButton message={`Delete ${r.name}?`}>Delete room</ConfirmButton>
                </form>
              )}
            </Section>
          );
        })}
        <Section title="Add a room"><RoomForm /></Section>
      </div>
    </>
  );
}
