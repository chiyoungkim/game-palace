import { saveStay } from "@/app/actions/stays";
import { ActionForm, Submit } from "@/components/client";
import { Check, Field, Hidden } from "@/components/ui";
import { RoomSelect } from "@/components/RoomSelect";
import { GuestPicker } from "@/components/GuestPicker";
import { guestRowsOf, guestUserIds } from "@/lib/stay-guests";
import { partySizeOf, type House, type Stay } from "@/lib/data";
import { expandEvents } from "@/lib/occurrences";
import { fmtDay, fmtRangeShort } from "@/lib/format";
import { toInputValue } from "@/lib/time";

export function StayForm({ house, stay, defaults }: { house: House; stay?: Stay; defaults?: { guestId?: number } }) {
  const tz = house.settings.timezone;
  const guests = house.users.filter((u) => !u.disabled);
  const rooms = house.rooms.filter((r) => r.active || r.id === stay?.roomId);
  const now = new Date();
  const oneOffs = house.events.filter((e) => e.status !== "cancelled" && e.recurrence === "none");
  const occurrences = expandEvents(
    house.events.filter((e) => e.recurrence !== "none"),
    house.overrides,
    { from: new Date(now.getTime() - 7 * 86400_000), to: new Date(now.getTime() + 120 * 86400_000) },
    tz,
  );
  const currentValue = stay?.eventId ? (stay.eventOccurrenceStart ? `${stay.eventId}@${stay.eventOccurrenceStart.toISOString()}` : String(stay.eventId)) : "";
  return (
    <ActionForm action={saveStay} className="card space-y-5 p-4 sm:p-6">
      {stay && <Hidden name="id" value={stay.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <GuestPicker
          members={guests.map((g) => ({ id: g.id, name: g.name }))}
          initialUserIds={stay ? guestUserIds(stay) : defaults?.guestId ? [defaults.guestId] : []}
          initialNames={stay ? guestRowsOf(stay).filter((g) => g.userId == null).map((g) => g.guestName ?? "") : []}
          primaryId={stay?.guestId ?? defaults?.guestId ?? null}
          label="Guests"
          hint="Any number of people can share a room: a room's size is only a suggestion. Choose who is the main guest (the contact)."
        />
        <Field label="Arrive">
          <input type="datetime-local" name="arriveAt" className="input" required defaultValue={stay ? toInputValue(stay.arriveAt, tz) : ""} />
        </Field>
        <Field label="Depart">
          <input type="datetime-local" name="departAt" className="input" required defaultValue={stay ? toInputValue(stay.departAt, tz) : ""} />
        </Field>
        <Field label="Room" hint="A room's size is only a suggestion: friends can share any room.">
          <RoomSelect
            defaultValue={stay?.roomId ?? null}
            rooms={rooms.map((r) => ({ id: r.id, name: r.name, sleeps: r.sleeps, external: r.kind === "external", dogFriendly: r.dogFriendly, label: r.locationLabel }))}
            occupancy={house.stays
              .filter((s) => s.status === "approved" && s.roomId != null && s.id !== stay?.id && s.departAt.getTime() > now.getTime())
              .map((s) => ({ roomId: s.roomId as number, from: toInputValue(s.arriveAt, tz), to: toInputValue(s.departAt, tz), people: partySizeOf(s), range: fmtRangeShort(s.arriveAt, s.departAt, tz) }))}
          />
        </Field>
        <Field label="Visibility" hint="Private stays never appear on the shared Palace calendar.">
          <select name="visibility" className="input" defaultValue={stay?.visibility ?? "public"}>
            <option value="public">Public — friends can see who is here</option>
            <option value="private">Private</option>
          </select>
        </Field>
        <Field label="Linked event">
          <select name="eventId" className="input" defaultValue={currentValue}>
            <option value="">None</option>
            {currentValue && !oneOffs.some((e) => String(e.id) === currentValue) && !occurrences.some((o) => `${o.event.id}@${o.originalStart.toISOString()}` === currentValue) && (
              <option value={currentValue}>{house.events.find((e) => e.id === stay?.eventId)?.title ?? "Event"}{stay?.eventOccurrenceStart ? ` · ${fmtDay(stay.eventOccurrenceStart, tz)}` : ""} (current)</option>
            )}
            {oneOffs.map((e) => (
              <option key={e.id} value={e.id}>{e.title}</option>
            ))}
            {occurrences.map((o) => (
              <option key={`${o.event.id}@${o.originalStart.toISOString()}`} value={`${o.event.id}@${o.originalStart.toISOString()}`}>{o.title} · {fmtDay(o.startAt, tz)}</option>
            ))}
          </select>
        </Field>
      </div>

      <fieldset className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        <legend className="label">Dog and logistics</legend>
        <Check name="bringingDog" label="Bringing a dog" defaultChecked={stay?.bringingDog} />
        <Field label="Number of dogs" className="sm:max-w-40">
          <input type="number" min={0} name="dogCount" className="input" defaultValue={stay?.dogCount ?? 0} />
        </Field>
        <Check name="earlyCheckin" label="Early check-in" defaultChecked={stay?.earlyCheckin} />
        <Check name="lateCheckout" label="Late checkout" defaultChecked={stay?.lateCheckout} />
        <Check name="pickupNeeded" label="Needs airport / station pickup" defaultChecked={stay?.pickupNeeded} />
        <Field label="Pickup details">
          <input name="pickupDetails" className="input" defaultValue={stay?.pickupDetails ?? ""} placeholder="Flight, time, terminal" />
        </Field>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Dietary notes">
          <input name="dietaryNotes" className="input" defaultValue={stay?.dietaryNotes ?? ""} />
        </Field>
        <Field label="Plus-one notes">
          <input name="plusOneNotes" className="input" defaultValue={stay?.plusOneNotes ?? ""} />
        </Field>
        <Field label="Guest notes">
          <textarea name="guestNotes" rows={3} className="input" defaultValue={stay?.guestNotes ?? ""} />
        </Field>
        <Field label="Host notes (private)">
          <textarea name="hostNotes" rows={3} className="input" defaultValue={stay?.hostNotes ?? ""} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Submit>{stay ? "Save changes" : "Create stay (requested)"}</Submit>
      </div>
    </ActionForm>
  );
}
