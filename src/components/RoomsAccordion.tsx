"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { saveRoom } from "@/app/actions/people";
import { ActionForm, Submit } from "@/components/client";
import { Check, Field, Hidden } from "@/components/ui";
import { SPACE_TYPES } from "@/lib/space-types";

const Ctx = createContext<{ openId: string | null; setOpenId: (id: string | null) => void; people: { id: number; name: string }[]; spaces: { id: number; name: string; floor: string }[] }>({ openId: null, setOpenId: () => {}, people: [], spaces: [] });

export interface RoomFormValues {
  id?: number;
  name: string;
  kind: "house" | "external" | "space";
  floor: string;
  spaceType: string;
  linkedSpaceIds: number[];
  /** one item per line; blank = use the default from Settings */
  turnoverChecklist: string;
  sleeps: number | null;
  locationLabel: string;
  address: string;
  hostContact: string;
  link: string;
  detailsVisibility: "admins_only" | "staying_guests" | "everyone_signed_in";
  viewerIds: number[];
  bedDescription: string;
  bathroom: string;
  notes: string;
  dogFriendly: boolean;
  active: boolean;
}

export interface RoomCardItem {
  id: string; // "r12"
  /** Compact collapsed content, rendered on the server. */
  summary: ReactNode;
  /** Server-rendered move up/down buttons. */
  moves?: ReactNode;
  /** Server-rendered delete form (only shown while editing). */
  deleteForm?: ReactNode;
  room: RoomFormValues;
}

const floorField = (room: RoomFormValues) => <Field label="Floor (optional)"><input name="floor" className="input" defaultValue={room.floor} placeholder="Upstairs" /></Field>;

export function RoomForm({ room, cardId }: { room: RoomFormValues; cardId: string }) {
  const { setOpenId, people, spaces } = useContext(Ctx);
  const isNew = !room.id;
  const [kind, setKind] = useState(room.kind);
  const ext = kind === "external";
  const space = kind === "space";
  return (
    <ActionForm action={saveRoom} className="space-y-3" onSuccess={() => setOpenId(null)} aria-label={isNew ? "Add room" : `Edit ${room.name}`} data-card={cardId}>
      {room.id && <Hidden name="id" value={room.id} />}
      <fieldset className="flex flex-wrap gap-x-5 gap-y-1">
        <legend className="label">Where is it?</legend>
        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"><input type="radio" name="kind" value="house" checked={kind === "house"} onChange={() => setKind("house")} className="size-4 accent-brand" /> A guest room (bookable)</label>
        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"><input type="radio" name="kind" value="space" checked={space} onChange={() => setKind("space")} className="size-4 accent-brand" data-testid="kind-space" /> A space: kitchen, bathroom, yard… (not bookable)</label>
        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"><input type="radio" name="kind" value="external" checked={ext} onChange={() => setKind("external")} className="size-4 accent-brand" /> Elsewhere (a friend&apos;s place, Airbnb, hotel)</label>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name"><input name="name" className="input" required defaultValue={room.name} placeholder={ext ? "Mia's apartment" : undefined} /></Field>
        {!space && <Field label={ext ? "Sleeps (leave blank if unknown)" : "Sleeps"}><input name="sleeps" type="number" min={1} className="input" required={!ext} defaultValue={room.sleeps ?? (ext ? "" : 2)} /></Field>}
        {space && (
          <>
            <Field label="Floor (optional)"><input name="floor" className="input" defaultValue={room.floor} placeholder="Upstairs" /></Field>
            <Field label="Type">
              <select name="spaceType" className="input" defaultValue={room.spaceType || "other"}>
                {Object.entries(SPACE_TYPES).map(([k, [icon, label]]) => <option key={k} value={k}>{icon} {label}</option>)}
              </select>
            </Field>
          </>
        )}
        {ext && (
          <>
            <Field label="Public label" hint="Friends see only this, e.g. “Mia's place” or “Airbnb on Butler St”." className="sm:col-span-2"><input name="locationLabel" className="input" required defaultValue={room.locationLabel} /></Field>
            <Field label="Address (admins only)" className="sm:col-span-2"><input name="address" className="input" defaultValue={room.address} /></Field>
            <Field label="Host contact (admins only)"><input name="hostContact" className="input" defaultValue={room.hostContact} placeholder="Mia, 555-0123" /></Field>
            <Field label="Listing link"><input name="link" type="url" className="input" defaultValue={room.link} placeholder="https://airbnb.com/rooms/…" /></Field>
            <fieldset className="sm:col-span-2" data-testid="details-visibility">
              <legend className="label">Who can see the address &amp; contact</legend>
              {([["admins_only", "Only admins"], ["staying_guests", "People staying there (recommended)"], ["everyone_signed_in", "Everyone signed in"]] as const).map(([val, label]) => (
                <label key={val} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                  <input type="radio" name="detailsVisibility" value={val} defaultChecked={room.detailsVisibility === val} className="size-4 accent-brand" /> {label}
                </label>
              ))}
              <p className="mt-1 text-xs text-muted">Guests see it from approval until a day after they leave. The public label is always visible.</p>
            </fieldset>
            {people.length > 0 && (
              <fieldset className="sm:col-span-2">
                <legend className="label">Also show to</legend>
                <div className="grid max-h-40 grid-cols-2 gap-x-3 overflow-y-auto rounded-lg border border-line p-2">
                  {people.map((p) => (
                    <label key={p.id} className="flex min-h-8 items-center gap-2 text-sm">
                      <input type="checkbox" name="viewerIds" value={p.id} defaultChecked={room.viewerIds.includes(p.id)} className="size-4 accent-brand" /> {p.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </>
        )}
        {!space && <Field label="Bed"><input name="bedDescription" className="input" defaultValue={room.bedDescription} placeholder="Queen bed" /></Field>}
        {!space && <Field label="Bathroom (shown to guests)"><input name="bathroom" className="input" defaultValue={room.bathroom} placeholder="Shared hall bath" /></Field>}
        {kind === "house" && floorField(room)}
        {kind === "house" && spaces.length > 0 && (
          <fieldset className="sm:col-span-2" data-testid="linked-spaces">
            <legend className="label">Spaces this room uses (their turnover checklist is added to this room&apos;s turnover)</legend>
            <div className="grid grid-cols-2 gap-x-3 rounded-lg border border-line p-2 sm:grid-cols-3">
              {spaces.map((sp) => (
                <label key={sp.id} className="flex min-h-8 items-center gap-2 text-sm">
                  <input type="checkbox" name="linkedSpaceIds" value={sp.id} defaultChecked={room.linkedSpaceIds.includes(sp.id)} className="size-4 accent-brand" /> {sp.name}{sp.floor ? <span className="text-xs text-muted">({sp.floor})</span> : null}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {kind !== "external" && (
          <Field label={space ? "Turnover checklist for this space (one per line)" : "Turnover checklist override (one per line)"} hint="Leave blank to use the default in Settings." className="sm:col-span-2">
            <textarea name="turnoverChecklist" rows={3} className="input" defaultValue={room.turnoverChecklist} />
          </Field>
        )}
        <Field label="Notes" className="sm:col-span-2"><input name="notes" className="input" defaultValue={room.notes} /></Field>
      </div>
      <div className="flex flex-wrap gap-x-6">
        {kind === "house" && <Check name="dogFriendly" label="Dog-friendly" defaultChecked={room.dogFriendly} />}
        <Check name="active" label={space ? "Active" : "Active (bookable)"} defaultChecked={room.active} />
      </div>
      <div className="flex gap-2">
        <Submit className="btn btn-primary btn-sm">{isNew ? "Add room" : "Save"}</Submit>
        <button type="button" className="btn btn-sm" onClick={() => setOpenId(null)}>Cancel</button>
      </div>
    </ActionForm>
  );
}

/** Compact room cards. Only one card is open for editing at a time; "+ Add room" opens a new card at the top. */
export function RoomsAccordion({ items, people = [], spaces = [] }: { items: RoomCardItem[]; people?: { id: number; name: string }[]; spaces?: { id: number; name: string; floor: string }[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [newKind, setNewKind] = useState<"house" | "external" | "space">("house");
  const blank: RoomFormValues = { kind: "house", floor: "", spaceType: "", linkedSpaceIds: [], turnoverChecklist: "", locationLabel: "", address: "", hostContact: "", link: "", detailsVisibility: "staying_guests", viewerIds: [], name: "", sleeps: 2, bedDescription: "", bathroom: "", notes: "", dogFriendly: false, active: true };
  return (
    <Ctx.Provider value={{ openId, setOpenId, people, spaces }}>
      <div className="mb-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => { setNewKind("house"); setOpenId("new"); }} disabled={openId === "new"}>+ Add</button>
      </div>
      {openId === "new" && (
        <div className="card mb-4 p-3 sm:p-4" data-testid="room-card-new">
          <h2 className="mb-3 text-base font-semibold text-walnut">New room</h2>
          <RoomForm key={`new-${newKind}`} room={{ ...blank, kind: newKind, sleeps: newKind === "space" ? null : blank.sleeps }} cardId="new" />
        </div>
      )}
      {([["house", "Guest rooms (bookable)"], ["space", "Spaces (not bookable)"], ["external", "Elsewhere"]] as const).map(([kind, title]) => {
        const list = items.filter((it) => it.room.kind === kind);
        if (kind !== "house" && list.length === 0) return null;
        return (
          <section key={kind} className="mb-5" aria-label={title} data-testid={`rooms-${kind}`}>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h2>
            <ul className="space-y-2">
              {list.map((it) => {
                const open = openId === it.id;
                return (
                  <li key={it.id} className="card p-3 sm:p-4" data-testid="room-card" data-open={open}>
                    {open ? (
                      <>
                        <h3 className="mb-3 text-base font-semibold text-walnut">Edit {it.room.name}</h3>
                        <RoomForm room={it.room} cardId={it.id} />
                        {it.deleteForm && <div className="mt-3 border-t border-line pt-3">{it.deleteForm}</div>}
                      </>
                    ) : (
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">{it.summary}</div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {it.moves}
                          <button type="button" className="btn btn-sm" onClick={() => setOpenId(it.id)} aria-label={`Edit ${it.room.name}`}>Edit</button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </Ctx.Provider>
  );
}
