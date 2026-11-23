import { requireAdminPage } from "@/lib/authz";
import { SplitButton } from "@/components/SplitButton";
import { adminOnlyLink, todayKey } from "@/lib/integration/split-data";
import { adjustSupply, deleteLinen, deleteSupply, saveLinen, saveSupply, setLinenStatus } from "@/app/actions/house";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { Badge, Empty, Field, Hidden, PageHeader, Section } from "@/components/ui";
import { getDb, schema } from "@/db";
import { isLow, loadHouse } from "@/lib/data";

const NEXT = { clean: "in_use", in_use: "dirty", dirty: "clean" } as const;

export default async function SuppliesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const me = await requireAdminPage();
  const sp = await searchParams;
  const house = await loadHouse();
  const db = await getDb();
  const linens = await db.select().from(schema.linenSets);
  const editing = sp.edit ? house.supplies.find((s) => s.id === Number(sp.edit)) : undefined;
  const cats = ["linens", "toiletries", "cleaning", "kitchen", "other"] as const;
  return (
    <>
      <PageHeader title="Supplies" subtitle="Low stock (at or below threshold) creates a restock task automatically." />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {cats.map((c) => {
            const items = house.supplies.filter((s) => s.category === c);
            if (!items.length) return null;
            return (
              <Section key={c} title={c[0].toUpperCase() + c.slice(1)}>
                <ul className="divide-y divide-line">
                  {items.map((s) => (
                    <li key={s.id} className={`flex flex-wrap items-center justify-between gap-3 py-2.5 ${isLow(s) ? "-mx-2 rounded-lg bg-danger/10 px-2" : ""}`} data-low={isLow(s)}>
                      <div>
                        <div className="flex items-center gap-2 font-medium">{s.name}{isLow(s) && <Badge tone="low">low</Badge>}</div>
                        <div className="text-xs text-muted">{s.location ?? "—"} · low at {s.lowThreshold}</div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <form action={adjustSupply}><Hidden name="id" value={s.id} /><Hidden name="delta" value={-1} /><button className="btn size-10 !p-0 text-lg" aria-label={`Decrease ${s.name}`}>−</button></form>
                        <span className="min-w-14 text-center font-semibold tabular-nums">{s.quantity}<span className="ml-1 text-xs font-normal text-muted">{s.unit}</span></span>
                        <form action={adjustSupply}><Hidden name="id" value={s.id} /><Hidden name="delta" value={1} /><button className="btn size-10 !p-0 text-lg" aria-label={`Increase ${s.name}`}>+</button></form>
                        <a href={`/supplies?edit=${s.id}`} className="btn btn-sm ml-1">Edit</a>
                        <SplitButton href={adminOnlyLink(me, "restock", s.id, `Restock: ${s.name}`, todayKey(house.settings.timezone))} label="Split restock" />
                      </div>
                    </li>
                  ))}
                </ul>
              </Section>
            );
          })}
          {house.supplies.length === 0 && <Empty>No supplies tracked yet.</Empty>}

          <Section title="Linen sets">
            {linens.length === 0 ? (
              <Empty>No linen sets yet.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {linens.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <div className="font-medium">{l.name}</div>
                      <div className="text-xs text-muted">{l.fitsRoomId ? `Fits ${house.roomById.get(l.fitsRoomId)?.name}` : "Any room"}{l.notes ? ` · ${l.notes}` : ""}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <form action={setLinenStatus}>
                        <Hidden name="id" value={l.id} />
                        <input type="hidden" name="status" value={NEXT[l.status]} />
                        <button className="btn btn-sm" title="Click to change status" aria-label={`${l.name}: ${l.status}. Change status`}><Badge tone={l.status}>{l.status.replace("_", " ")}</Badge> →</button>
                      </form>
                      <form action={deleteLinen}><Hidden name="id" value={l.id} /><ConfirmButton message="Delete this linen set?">×</ConfirmButton></form>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <ActionForm action={saveLinen} className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-3" resetOnSuccess>
              <Field label="New linen set"><input name="name" className="input" required placeholder="Queen set — grey" /></Field>
              <Field label="Fits room">
                <select name="fitsRoomId" className="input" defaultValue="">
                  <option value="">Any</option>
                  {house.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </Field>
              <div className="flex items-end"><Submit className="btn btn-sm">Add set</Submit></div>
            </ActionForm>
          </Section>
        </div>

        <Section title={editing ? `Edit ${editing.name}` : "Add supply"} className="lg:self-start">
          <ActionForm action={saveSupply} className="space-y-3" key={editing?.id ?? "new"} resetOnSuccess={!editing}>
            {editing && <Hidden name="id" value={editing.id} />}
            <Field label="Name"><input name="name" className="input" required defaultValue={editing?.name} placeholder="Bath towels" /></Field>
            <Field label="Category">
              <select name="category" className="input" defaultValue={editing?.category ?? "other"}>
                {cats.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Qty"><input type="number" min={0} name="quantity" className="input" required defaultValue={editing?.quantity ?? 0} /></Field>
              <Field label="Unit"><input name="unit" className="input" defaultValue={editing?.unit ?? ""} placeholder="rolls" /></Field>
              <Field label="Low at"><input type="number" min={0} name="lowThreshold" className="input" required defaultValue={editing?.lowThreshold ?? 0} /></Field>
            </div>
            <Field label="Location"><input name="location" className="input" defaultValue={editing?.location ?? ""} placeholder="Hall closet" /></Field>
            <Field label="Notes"><input name="notes" className="input" defaultValue={editing?.notes ?? ""} /></Field>
            <div className="flex gap-2">
              <Submit>{editing ? "Save" : "Add"}</Submit>
              {editing && (
                <>
                  <a className="btn" href="/supplies">Done</a>
                </>
              )}
            </div>
          </ActionForm>
          {editing && (
            <form action={deleteSupply} className="mt-3"><Hidden name="id" value={editing.id} /><ConfirmButton message="Delete this item?">Delete item</ConfirmButton></form>
          )}
        </Section>
      </div>
    </>
  );
}
