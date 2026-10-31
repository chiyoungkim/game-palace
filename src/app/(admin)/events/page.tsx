import { requireAdminPage } from "@/lib/authz";
import { deleteEvent, saveEvent, setEventStatus } from "@/app/actions/house";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { Badge, Empty, Field, Hidden, PageHeader, Section } from "@/components/ui";
import { getDb, schema } from "@/db";
import { loadHouse } from "@/lib/data";
import { fmtShort } from "@/lib/format";
import { toInputValue } from "@/lib/time";

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const house = await loadHouse();
  const db = await getDb();
  const games = await db.select().from(schema.games);
  const links = await db.select().from(schema.eventGames);
  const tz = house.settings.timezone;
  const editing = sp.edit ? house.events.find((e) => e.id === Number(sp.edit)) : undefined;
  const editingGames = new Set(links.filter((l) => l.eventId === editing?.id).map((l) => l.gameId));
  const events = [...house.events].sort((a, b) => b.startAt.getTime() - a.startAt.getTime());
  return (
    <>
      <PageHeader title="Events" subtitle="Game nights, D&D sessions, parties and activities." />
      <div className="grid gap-4 lg:grid-cols-5">
        <Section title="All events" className="lg:col-span-3">
          {events.length === 0 ? (
            <Empty>No events yet.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {events.map((e) => {
                const g = links.filter((l) => l.eventId === e.id).map((l) => games.find((x) => x.id === l.gameId)?.name).filter(Boolean);
                return (
                  <li key={e.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-walnut">{e.title}</div>
                      <div className="flex items-center gap-1.5"><Badge tone={e.status} /><Badge tone={e.visibility} /><span className="badge bg-muted/15 text-muted">{e.kind.replace("_", " ")}</span></div>
                    </div>
                    <div className="text-sm text-muted">{fmtShort(e.startAt, tz)} → {fmtShort(e.endAt, tz)}{e.expectedHeadcount ? ` · ${e.expectedHeadcount} people` : ""}</div>
                    {e.description && <p className="mt-1 text-sm">{e.description}</p>}
                    {g.length > 0 && <p className="mt-1 text-sm text-muted">🎲 {g.join(", ")}</p>}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <a href={`/events?edit=${e.id}`} className="btn btn-sm">Edit</a>
                      {e.status !== "cancelled" ? (
                        <form action={setEventStatus}><Hidden name="id" value={e.id} /><input type="hidden" name="status" value="cancelled" /><ConfirmButton message="Cancel this event?">Cancel</ConfirmButton></form>
                      ) : (
                        <form action={setEventStatus}><Hidden name="id" value={e.id} /><input type="hidden" name="status" value="confirmed" /><button className="btn btn-sm">Reinstate</button></form>
                      )}
                      <form action={deleteEvent}><Hidden name="id" value={e.id} /><ConfirmButton message="Delete this event?">Delete</ConfirmButton></form>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
        <Section title={editing ? "Edit event" : "Add event"} className="lg:col-span-2 lg:self-start">
          <ActionForm action={saveEvent} className="space-y-3" key={editing?.id ?? "new"}>
            {editing && <Hidden name="id" value={editing.id} />}
            <Field label="Title"><input name="title" className="input" required defaultValue={editing?.title} placeholder="Wingspan afternoon" /></Field>
            <Field label="Kind">
              <select name="kind" className="input" defaultValue={editing?.kind ?? "game_night"}>
                <option value="game_night">Game night</option>
                <option value="dnd">D&amp;D</option>
                <option value="party">Party</option>
                <option value="activity">Activity</option>
                <option value="other">Other</option>
              </select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Starts"><input type="datetime-local" name="startAt" className="input" required defaultValue={editing ? toInputValue(editing.startAt, tz) : ""} /></Field>
              <Field label="Ends"><input type="datetime-local" name="endAt" className="input" required defaultValue={editing ? toInputValue(editing.endAt, tz) : ""} /></Field>
              <Field label="Expected headcount"><input type="number" min={0} name="expectedHeadcount" className="input" defaultValue={editing?.expectedHeadcount ?? ""} /></Field>
              <Field label="Visibility">
                <select name="visibility" className="input" defaultValue={editing?.visibility ?? "public"}>
                  <option value="public">Public</option>
                  <option value="private">Private</option>
                </select>
              </Field>
            </div>
            <Field label="Description"><textarea name="description" rows={2} className="input" defaultValue={editing?.description ?? ""} /></Field>
            {games.length > 0 && (
              <fieldset>
                <legend className="label">Games planned</legend>
                <div className="grid max-h-40 grid-cols-2 gap-x-3 overflow-y-auto rounded-lg border border-line p-2">
                  {games.map((g) => (
                    <label key={g.id} className="flex min-h-8 items-center gap-2 text-sm">
                      <input type="checkbox" name="gameIds" value={g.id} defaultChecked={editingGames.has(g.id)} className="size-4 accent-brand" /> {g.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="flex gap-2">
              <Submit>{editing ? "Save event" : "Add event (confirmed)"}</Submit>
              {editing && <a href="/events" className="btn">Cancel edit</a>}
            </div>
          </ActionForm>
        </Section>
      </div>
    </>
  );
}
