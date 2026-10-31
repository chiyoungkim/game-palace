import { requireAdminPage } from "@/lib/authz";
import { addAvailability, deleteAvailability } from "@/app/actions/house";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { Badge, Empty, Field, Hidden, PageHeader, Section } from "@/components/ui";
import { loadHouse } from "@/lib/data";
import { fmtShort } from "@/lib/format";

export default async function AvailabilityPage() {
  await requireAdminPage();
  const { availability, settings } = await loadHouse();
  const tz = settings.timezone;
  const now = new Date();
  return (
    <>
      <PageHeader title="Host availability" subtitle="By default you're available to host. Requests during these blocks are allowed but flagged." />
      <div className="grid gap-4 lg:grid-cols-5">
        <Section title="Blocks" className="lg:col-span-3">
          {availability.length === 0 ? (
            <Empty>No away or not-hosting blocks.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {availability.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <div className="flex items-center gap-2"><Badge tone={a.kind} />{a.endAt < now && <span className="text-xs text-muted">past</span>}</div>
                    <div className="mt-1 text-sm">{fmtShort(a.startAt, tz)} → {fmtShort(a.endAt, tz)}</div>
                    {a.note && <div className="text-sm text-muted">{a.note}</div>}
                  </div>
                  <form action={deleteAvailability}><Hidden name="id" value={a.id} /><ConfirmButton message="Remove this block?">Remove</ConfirmButton></form>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Add a block" className="lg:col-span-2">
          <ActionForm action={addAvailability} className="space-y-3" resetOnSuccess>
            <Field label="Type">
              <select name="kind" className="input" defaultValue="away">
                <option value="away">Away (trip)</option>
                <option value="not_hosting">Not hosting</option>
              </select>
            </Field>
            <Field label="Starts"><input type="datetime-local" name="startAt" className="input" required /></Field>
            <Field label="Ends"><input type="datetime-local" name="endAt" className="input" required /></Field>
            <Field label="Note"><input name="note" className="input" placeholder="Wedding trip, renovations…" /></Field>
            <Submit>Add block</Submit>
          </ActionForm>
        </Section>
      </div>
    </>
  );
}
