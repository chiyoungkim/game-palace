"use client";

import { useState } from "react";
import { proposeEvent } from "@/app/actions/portal";
import { ActionForm, Submit } from "@/components/client";
import { Field } from "@/components/ui";

export function ProposeEvent() {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="btn" onClick={() => setOpen(true)} data-testid="open-propose">Propose an event</button>;
  return (
    <ActionForm action={proposeEvent} resetOnSuccess className="card space-y-3 p-4" data-testid="propose-form">
      <h3 className="font-semibold text-walnut">Propose an event</h3>
      <Field label="What is it?"><input className="input" name="title" required maxLength={120} placeholder="Catan night" /></Field>
      <Field label="Kind">
        <select className="input" name="kind" defaultValue="game_night">
          <option value="game_night">Game night</option>
          <option value="dnd">D&amp;D</option>
          <option value="party">Party</option>
          <option value="activity">Activity</option>
          <option value="other">Other</option>
        </select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Starts"><input className="input" type="datetime-local" name="startAt" required /></Field>
        <Field label="Ends"><input className="input" type="datetime-local" name="endAt" required /></Field>
      </div>
      <Field label="About how many people?"><input className="input w-28" type="number" min={1} name="expectedHeadcount" /></Field>
      <Field label="Details"><textarea className="input" name="description" rows={3} maxLength={2000} /></Field>
      <div className="flex gap-2">
        <Submit pendingText="Sending…">Send to the hosts</Submit>
        <button type="button" className="btn" onClick={() => setOpen(false)}>Close</button>
      </div>
    </ActionForm>
  );
}
