"use client";

import { useState } from "react";
import { ActionForm, Submit } from "@/components/client";
import { Field } from "@/components/ui";
import { weeklySlots } from "@/lib/polls";
import { shiftDayKey } from "@/lib/time";
import type { ActionState } from "@/lib/forms";

type Slot = { start: string; end: string };
const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const KINDS: [string, string][] = [["game_night", "Game night"], ["dnd", "D&D"], ["party", "Party"], ["activity", "Activity"], ["other", "Other"]];

export function PollForm({ action, mode, people = [], tz, today }: { action: (p: ActionState, fd: FormData) => Promise<ActionState>; mode: "admin" | "visitor"; people?: { id: number; name: string }[]; tz: string; today: string }) {
  const [kind, setKind] = useState<"dates" | "options">("dates");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [audience, setAudience] = useState<"everyone_signed_in" | "selected">("everyone_signed_in");
  const [wd, setWd] = useState(6);
  const [time, setTime] = useState("19:00");
  const [count, setCount] = useState(4);
  const [hours, setHours] = useState(3);
  const addSlot = () => setSlots((s) => [...s, { start: `${today}T19:00`, end: `${today}T22:00` }]);
  const addSeveral = () => setSlots((s) => [...s, ...weeklySlots(shiftDayKey(today, 1), wd, time, count, hours, tz)]);
  const update = (i: number, patch: Partial<Slot>) => setSlots((s) => s.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  return (
    <ActionForm action={action} resetOnSuccess={mode === "visitor"} className="space-y-4" data-testid="poll-form">
      <Field label="What are we deciding?"><input name="title" className="input" required maxLength={120} placeholder="D&D campaign start" /></Field>
      <Field label="Details (optional)"><textarea name="description" rows={2} className="input" maxLength={1000} /></Field>
      <div className="flex gap-2" role="group" aria-label="Poll type">
        <button type="button" className={`btn flex-1 ${kind === "dates" ? "btn-primary" : ""}`} onClick={() => setKind("dates")} data-testid="kind-dates">Pick a date</button>
        <button type="button" className={`btn flex-1 ${kind === "options" ? "btn-primary" : ""}`} onClick={() => setKind("options")} data-testid="kind-options">Pick from options</button>
      </div>
      <input type="hidden" name="kind" value={kind} />
      {kind === "dates" ? (
        <fieldset className="space-y-3 rounded-lg border border-line p-3">
          <legend className="px-1 text-sm font-semibold text-walnut">Dates to vote on</legend>
          <div className="space-y-2" data-testid="slot-list">
            {slots.length === 0 && <p className="text-sm text-muted">Add the dates and times people can choose from.</p>}
            {slots.map((s, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2" data-testid="slot">
                <label className="text-xs text-muted">Starts<input type="datetime-local" name="slotStart" className="input" value={s.start} onChange={(e) => update(i, { start: e.target.value })} required /></label>
                <label className="text-xs text-muted">Ends<input type="datetime-local" name="slotEnd" className="input" value={s.end} onChange={(e) => update(i, { end: e.target.value })} required /></label>
                <button type="button" aria-label="Remove date" className="btn btn-sm" onClick={() => setSlots((x) => x.filter((_, n) => n !== i))}>×</button>
              </div>
            ))}
          </div>
          <button type="button" className="btn btn-sm" onClick={addSlot} data-testid="add-slot">+ Add a date</button>
          <div className="rounded-lg bg-cream/60 p-2" data-testid="several">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Add several at once</p>
            <div className="flex flex-wrap items-end gap-2 text-sm">
              <label className="text-xs text-muted">Every<select className="input" value={wd} onChange={(e) => setWd(Number(e.target.value))} aria-label="Weekday">{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
              <label className="text-xs text-muted">at<input type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time" /></label>
              <label className="text-xs text-muted">for (hours)<input type="number" min={1} max={12} className="input !w-20" value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="Length in hours" /></label>
              <label className="text-xs text-muted">how many<input type="number" min={1} max={12} className="input !w-20" value={count} onChange={(e) => setCount(Number(e.target.value))} aria-label="How many" /></label>
              <button type="button" className="btn btn-sm" onClick={addSeveral} data-testid="add-several">Add</button>
            </div>
          </div>
        </fieldset>
      ) : (
        <Field label="Options" hint="One per line, like game titles or campaign ideas."><textarea name="labels" rows={5} className="input" placeholder={"Wingspan\nCatan\nPandemic Legacy"} /></Field>
      )}
      <Field label="Type of event (if it becomes one)"><select name="eventKind" className="input" defaultValue="game_night">{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
      {mode === "admin" && (
        <>
          <Field label="Where (optional)"><input name="locationNote" className="input" maxLength={200} placeholder="Living room" /></Field>
          <Field label="Vote by (optional)" hint="People who haven't voted get a reminder the day before."><input type="datetime-local" name="deadline" className="input" /></Field>
          <fieldset className="space-y-2 rounded-lg border border-line p-3">
            <legend className="px-1 text-sm font-semibold text-walnut">Who can vote</legend>
            <label className="flex min-h-10 items-center gap-2 text-sm"><input type="radio" name="audience" value="everyone_signed_in" checked={audience === "everyone_signed_in"} onChange={() => setAudience("everyone_signed_in")} className="accent-brand" /> Everyone who can sign in</label>
            <label className="flex min-h-10 items-center gap-2 text-sm"><input type="radio" name="audience" value="selected" checked={audience === "selected"} onChange={() => setAudience("selected")} className="accent-brand" data-testid="audience-selected" /> Only these people</label>
            {audience === "selected" && (
              <ul className="grid gap-1 sm:grid-cols-2" data-testid="invitees">
                {people.map((p) => (
                  <li key={p.id}><label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" name="invitee" value={p.id} className="size-4 accent-brand" /> {p.name}</label></li>
                ))}
              </ul>
            )}
          </fieldset>
        </>
      )}
      <Submit>{mode === "admin" ? "Open the poll" : "Suggest this poll"}</Submit>
    </ActionForm>
  );
}
