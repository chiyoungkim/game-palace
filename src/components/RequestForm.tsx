"use client";

import { useEffect, useState } from "react";
import { headsUp, requestStay, updateMyRequest } from "@/app/actions/portal";
import { ActionForm, Submit } from "@/components/client";
import { Field } from "@/components/ui";
import { GuestPicker } from "@/components/GuestPicker";
import type { RequestFormData } from "@/lib/portal-data";

export interface RequestInitial {
  id?: number;
  arriveAt: string;
  departAt: string;
  withPartner: boolean;
  /** other members and name-only guests already on the request */
  extraUserIds?: number[];
  extraNames?: string[];
  placeMode: "palace" | "room" | "elsewhere";
  preferredRoomId: number | null;
  elsewhereLabel: string;
  elsewhereAddress: string;
  bringingDog: boolean;
  dogCount: number;
  pickupNeeded: boolean;
  pickupDetails: string;
  earlyCheckin: boolean;
  lateCheckout: boolean;
  dietaryNotes: string;
  plusOneNotes: string;
  event: string;
  visibility: "public" | "private";
  guestNotes: string;
}

function Toggle({ name, label, checked, onChange, hint }: { name: string; label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-line bg-white px-3 py-2.5 text-sm">
      <input type="checkbox" name={name} checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-5 accent-brand" />
      <span><span className="font-medium">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </label>
  );
}

export function RequestForm({ data, initial, edit }: { data: RequestFormData; initial: RequestInitial; edit?: boolean }) {
  const [arrive, setArrive] = useState(initial.arriveAt);
  const [depart, setDepart] = useState(initial.departAt);
  const [dog, setDog] = useState(initial.bringingDog);
  const [partner, setPartner] = useState(initial.withPartner);
  const [place, setPlace] = useState(initial.placeMode);
  const [pickup, setPickup] = useState(initial.pickupNeeded);
  const [early, setEarly] = useState(initial.earlyCheckin);
  const [late, setLate] = useState(initial.lateCheckout);
  const [vis, setVis] = useState(initial.visibility);
  const [notes, setNotes] = useState<string[]>([]);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      headsUp(arrive, depart, dog).then((n) => live && setNotes(n)).catch(() => live && setNotes([]));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [arrive, depart, dog]);

  return (
    <ActionForm action={edit ? updateMyRequest : requestStay} className="space-y-5" data-testid="request-form">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <fieldset className="card space-y-3 p-4">
        <legend className="px-1 text-sm font-semibold text-walnut">When</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Arrive"><input className="input" type="datetime-local" name="arriveAt" required value={arrive} onChange={(e) => setArrive(e.target.value)} /></Field>
          <Field label="Leave"><input className="input" type="datetime-local" name="departAt" required value={depart} onChange={(e) => setDepart(e.target.value)} /></Field>
        </div>
        <p className="text-xs text-muted">Up to {data.maxNights} nights. A rough time is fine, hosts will confirm.</p>
        {notes.length > 0 && (
          <ul className="space-y-1.5" aria-label="Heads-up" data-testid="headsup">
            {notes.map((n) => <li key={n} className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-sm text-[#7a5200]">ℹ️ {n} You can still ask.</li>)}
          </ul>
        )}
      </fieldset>

      <fieldset className="card space-y-3 p-4">
        <legend className="px-1 text-sm font-semibold text-walnut">Who</legend>
        <label className="flex items-center gap-3 text-sm"><input type="radio" name="whoMode" checked={!partner} onChange={() => setPartner(false)} className="size-5 accent-brand" /> Just me</label>
        <label className="flex items-center gap-3 text-sm">
          <input type="radio" name="whoMode" checked={partner} disabled={!data.partner} onChange={() => setPartner(true)} className="size-5 accent-brand" />
          Me{data.partner ? ` + ${data.partner}` : " + my partner"}
          {!data.partner && <span className="text-xs text-muted">(no partner linked on your profile; ask the hosts)</span>}
        </label>
        {partner && <input type="hidden" name="withPartner" value="on" />}
        <div className="grid">
          <GuestPicker
            members={data.members}
            initialUserIds={initial.extraUserIds ?? []}
            initialNames={initial.extraNames ?? []}
            lockedPrimary
            excludeIds={data.partnerId ? [data.partnerId] : []}
            label="Add people"
            hint="Anyone who is coming with you: pick members who have an account, or type a name. The hosts see the final list."
          />
        </div>
        <Toggle name="bringingDog" label="Bringing a dog" checked={dog} onChange={setDog} />
        {dog && <Field label="How many dogs?"><input className="input w-24" type="number" min={1} max={5} name="dogCount" defaultValue={initial.dogCount || 1} /></Field>}
      </fieldset>

      <fieldset className="card space-y-3 p-4">
        <legend className="px-1 text-sm font-semibold text-walnut">Where</legend>
        <label className="flex items-center gap-3 text-sm"><input type="radio" name="placeMode" value="palace" checked={place === "palace"} onChange={() => setPlace("palace")} className="size-5 accent-brand" /> At the Palace (any room)</label>
        {data.canChooseRoom && (
          <label className="flex items-center gap-3 text-sm"><input type="radio" name="placeMode" value="room" checked={place === "room"} onChange={() => setPlace("room")} className="size-5 accent-brand" /> A room I&apos;d prefer</label>
        )}
        <label className="flex items-center gap-3 text-sm"><input type="radio" name="placeMode" value="elsewhere" checked={place === "elsewhere"} onChange={() => setPlace("elsewhere")} className="size-5 accent-brand" /> I&apos;m staying elsewhere</label>
        {place === "room" && (
          <Field label="Preferred room">
            <select className="input" name="preferredRoomId" defaultValue={initial.preferredRoomId ?? data.defaults.preferredRoomId ?? ""}>
              <option value="">Choose…</option>
              {data.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}{r.dogFriendly ? " (dog friendly)" : ""}</option>)}
            </select>
          </Field>
        )}
        {place === "elsewhere" && (
          <div className="grid gap-3">
            <Field label="Where are you staying?" hint="For example “Mia's place” or “Hotel Indigo”."><input className="input" name="elsewhereLabel" maxLength={80} defaultValue={initial.elsewhereLabel} /></Field>
            <Field label="Address (optional)" hint="Only the hosts and people staying with you can see this."><input className="input" name="elsewhereAddress" defaultValue={initial.elsewhereAddress} /></Field>
          </div>
        )}
      </fieldset>

      <fieldset className="card space-y-3 p-4">
        <legend className="px-1 text-sm font-semibold text-walnut">Extras</legend>
        <Toggle name="pickupNeeded" label="I need a pickup" checked={pickup} onChange={setPickup} />
        {pickup && <Field label="Pickup details" hint="Station or airport, flight number, time."><input className="input" name="pickupDetails" defaultValue={initial.pickupDetails} /></Field>}
        <Toggle name="earlyCheckin" label="Early check-in" checked={early} onChange={setEarly} />
        <Toggle name="lateCheckout" label="Late checkout" checked={late} onChange={setLate} />
        <Field label="Dietary notes"><input className="input" name="dietaryNotes" defaultValue={initial.dietaryNotes || data.defaults.dietaryNotes || ""} /></Field>
        <Field label="Bringing a +1? Tell us about them"><input className="input" name="plusOneNotes" defaultValue={initial.plusOneNotes} /></Field>
        <Field label="Attach to an event (optional)">
          <select className="input" name="event" defaultValue={initial.event}>
            <option value="">No event</option>
            {data.events.map((e) => <option key={e.value} value={e.value}>{e.label} · {e.startAt.toISOString().slice(0, 10)}</option>)}
          </select>
        </Field>
      </fieldset>

      <fieldset className="card space-y-3 p-4">
        <legend className="px-1 text-sm font-semibold text-walnut">Who can see this stay?</legend>
        <label className="flex items-start gap-3 text-sm"><input type="radio" name="visibility" value="public" checked={vis === "public"} onChange={() => setVis("public")} className="mt-0.5 size-5 accent-brand" /><span><b>Everyone signed in</b><span className="block text-xs text-muted">Friends can see your first name and dates on the calendar, so they can plan to overlap.</span></span></label>
        <label className="flex items-start gap-3 text-sm"><input type="radio" name="visibility" value="private" checked={vis === "private"} onChange={() => setVis("private")} className="mt-0.5 size-5 accent-brand" /><span><b>Just the hosts</b><span className="block text-xs text-muted">Nobody else sees your name. Your dates still make the house look busier.</span></span></label>
      </fieldset>

      <Field label="Anything else for the hosts?"><textarea className="input" name="guestNotes" rows={3} maxLength={2000} defaultValue={initial.guestNotes} /></Field>
      <Submit pendingText="Sending…">{edit ? "Save changes" : "Send request"}</Submit>
    </ActionForm>
  );
}
