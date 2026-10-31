"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { saveRoom } from "@/app/actions/people";
import { ActionForm, Submit } from "@/components/client";
import { Check, Field, Hidden } from "@/components/ui";

const Ctx = createContext<{ openId: string | null; setOpenId: (id: string | null) => void }>({ openId: null, setOpenId: () => {} });

export interface RoomFormValues {
  id?: number;
  name: string;
  sleeps: number;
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

export function RoomForm({ room, cardId }: { room: RoomFormValues; cardId: string }) {
  const { setOpenId } = useContext(Ctx);
  const isNew = !room.id;
  return (
    <ActionForm action={saveRoom} className="space-y-3" onSuccess={() => setOpenId(null)} aria-label={isNew ? "Add room" : `Edit ${room.name}`} data-card={cardId}>
      {room.id && <Hidden name="id" value={room.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name"><input name="name" className="input" required defaultValue={room.name} /></Field>
        <Field label="Sleeps"><input name="sleeps" type="number" min={1} className="input" required defaultValue={room.sleeps} /></Field>
        <Field label="Bed"><input name="bedDescription" className="input" defaultValue={room.bedDescription} placeholder="Queen bed" /></Field>
        <Field label="Bathroom"><input name="bathroom" className="input" defaultValue={room.bathroom} placeholder="Shared hall bath" /></Field>
        <Field label="Notes" className="sm:col-span-2"><input name="notes" className="input" defaultValue={room.notes} /></Field>
      </div>
      <div className="flex flex-wrap gap-x-6">
        <Check name="dogFriendly" label="Dog-friendly" defaultChecked={room.dogFriendly} />
        <Check name="active" label="Active (bookable)" defaultChecked={room.active} />
      </div>
      <div className="flex gap-2">
        <Submit className="btn btn-primary btn-sm">{isNew ? "Add room" : "Save"}</Submit>
        <button type="button" className="btn btn-sm" onClick={() => setOpenId(null)}>Cancel</button>
      </div>
    </ActionForm>
  );
}

/** Compact room cards. Only one card is open for editing at a time; "+ Add room" opens a new card at the top. */
export function RoomsAccordion({ items }: { items: RoomCardItem[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const blank: RoomFormValues = { name: "", sleeps: 2, bedDescription: "", bathroom: "", notes: "", dogFriendly: false, active: true };
  return (
    <Ctx.Provider value={{ openId, setOpenId }}>
      <div className="mb-3">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpenId("new")} disabled={openId === "new"}>+ Add room</button>
      </div>
      <ul className="space-y-2">
        {openId === "new" && (
          <li className="card p-3 sm:p-4" data-testid="room-card-new">
            <h2 className="mb-3 text-base font-semibold text-walnut">New room</h2>
            <RoomForm key="new" room={blank} cardId="new" />
          </li>
        )}
        {items.map((it) => {
          const open = openId === it.id;
          return (
            <li key={it.id} className="card p-3 sm:p-4" data-testid="room-card" data-open={open}>
              {open ? (
                <>
                  <h2 className="mb-3 text-base font-semibold text-walnut">Edit {it.room.name}</h2>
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
    </Ctx.Provider>
  );
}
