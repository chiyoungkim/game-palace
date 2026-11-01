"use client";

import { useMemo, useState } from "react";
import { saveEvent } from "@/app/actions/events";
import { ActionForm, Submit } from "@/components/client";
import { Field, Hidden } from "@/components/ui";
import { describeRecurrence, type Recurrence } from "@/lib/recurrence";

export interface EventFormValues {
  id?: number;
  title: string;
  kind: string;
  startAt: string;
  endAt: string;
  expectedHeadcount: number | null;
  visibility: string;
  description: string;
  recurrence: Recurrence;
  recurrenceEndsOn: string;
  recurrenceCount: number | null;
  gameIds: number[];
}

export const emptyEvent: EventFormValues = {
  title: "", kind: "game_night", startAt: "", endAt: "", expectedHeadcount: null, visibility: "public", description: "",
  recurrence: "none", recurrenceEndsOn: "", recurrenceCount: null, gameIds: [],
};

/** Wall-clock "yyyy-MM-ddTHH:mm" -> a Date in the viewer's zone is wrong for other zones, so the summary uses a fixed UTC reading with tz "UTC". */
function localToDate(v: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return null;
  return new Date(`${v.slice(0, 16)}:00Z`);
}

export function EventForm({ initial, games, cancelHref }: { initial: EventFormValues; games: { id: number; name: string }[]; cancelHref?: string }) {
  const [v, setV] = useState(initial);
  const [endsMode, setEndsMode] = useState<"never" | "on" | "count">(initial.recurrenceEndsOn ? "on" : initial.recurrenceCount ? "count" : "never");
  const set = <K extends keyof EventFormValues>(k: K, val: EventFormValues[K]) => setV((p) => ({ ...p, [k]: val }));
  const summary = useMemo(() => {
    const a = localToDate(v.startAt);
    const b = localToDate(v.endAt);
    if (!a || !b || v.recurrence === "none") return null;
    return describeRecurrence(
      { startAt: a, endAt: b, recurrence: v.recurrence, recurrenceEndsOn: endsMode === "on" && v.recurrenceEndsOn ? v.recurrenceEndsOn : null, recurrenceCount: endsMode === "count" ? v.recurrenceCount : null },
      "UTC",
    );
  }, [v.startAt, v.endAt, v.recurrence, v.recurrenceEndsOn, v.recurrenceCount, endsMode]);
  const recurring = v.recurrence !== "none";
  return (
    <ActionForm action={saveEvent} className="space-y-3">
      {initial.id && <Hidden name="id" value={initial.id} />}
      <Field label="Title"><input name="title" className="input" required value={v.title} onChange={(e) => set("title", e.target.value)} placeholder="Wingspan afternoon" /></Field>
      <Field label="Kind">
        <select name="kind" className="input" value={v.kind} onChange={(e) => set("kind", e.target.value)}>
          <option value="game_night">Game night</option>
          <option value="dnd">D&amp;D</option>
          <option value="party">Party</option>
          <option value="activity">Activity</option>
          <option value="other">Other</option>
        </select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={recurring ? "First occurrence starts" : "Starts"}><input type="datetime-local" name="startAt" className="input" required value={v.startAt} onChange={(e) => set("startAt", e.target.value)} /></Field>
        <Field label="Ends"><input type="datetime-local" name="endAt" className="input" required value={v.endAt} onChange={(e) => set("endAt", e.target.value)} /></Field>
        <Field label="Expected headcount"><input type="number" min={0} name="expectedHeadcount" className="input" value={v.expectedHeadcount ?? ""} onChange={(e) => set("expectedHeadcount", e.target.value === "" ? null : Number(e.target.value))} /></Field>
        <Field label="Visibility">
          <select name="visibility" className="input" value={v.visibility} onChange={(e) => set("visibility", e.target.value)}>
            <option value="public">Public</option>
            <option value="private">Private</option>
            <option value="admins_only">Admins only</option>
          </select>
        </Field>
      </div>
      <Field label="Repeats">
        <select name="recurrence" className="input" value={v.recurrence} onChange={(e) => set("recurrence", e.target.value as Recurrence)}>
          <option value="none">Does not repeat</option>
          <option value="weekly">Every week</option>
          <option value="every_2_weeks">Every 2 weeks</option>
          <option value="monthly_by_weekday">Monthly on the same weekday (e.g. 2nd Saturday)</option>
          <option value="monthly_by_date">Monthly on the same date</option>
        </select>
      </Field>
      {recurring && (
        <div className="space-y-2 rounded-lg border border-line bg-cream/50 p-3">
          <Field label="Ends">
            <select name="endsMode" className="input" value={endsMode} onChange={(e) => setEndsMode(e.target.value as "never" | "on" | "count")}>
              <option value="never">Never</option>
              <option value="on">On a date</option>
              <option value="count">After a number of occurrences</option>
            </select>
          </Field>
          {endsMode === "on" && <Field label="Last day"><input type="date" name="recurrenceEndsOn" className="input" value={v.recurrenceEndsOn} onChange={(e) => set("recurrenceEndsOn", e.target.value)} /></Field>}
          {endsMode === "count" && <Field label="Number of occurrences"><input type="number" min={1} max={520} name="recurrenceCount" className="input" value={v.recurrenceCount ?? ""} onChange={(e) => set("recurrenceCount", e.target.value === "" ? null : Number(e.target.value))} /></Field>}
          {summary && <p className="text-sm font-medium text-walnut" data-testid="recurrence-summary">{summary}</p>}
          {recurring && initial.id && <p className="text-xs text-muted">Changing the start, end or repeat pattern resets any single-occurrence edits or cancellations.</p>}
        </div>
      )}
      <Field label="Description"><textarea name="description" rows={2} className="input" value={v.description} onChange={(e) => set("description", e.target.value)} /></Field>
      {games.length > 0 && (
        <fieldset>
          <legend className="label">Games planned</legend>
          <div className="grid max-h-40 grid-cols-2 gap-x-3 overflow-y-auto rounded-lg border border-line p-2">
            {games.map((g) => (
              <label key={g.id} className="flex min-h-8 items-center gap-2 text-sm">
                <input type="checkbox" name="gameIds" value={g.id} defaultChecked={initial.gameIds.includes(g.id)} className="size-4 accent-brand" /> {g.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex gap-2">
        <Submit>{initial.id ? "Save event" : "Add event (confirmed)"}</Submit>
        {cancelHref && <a href={cancelHref} className="btn">Cancel edit</a>}
      </div>
    </ActionForm>
  );
}
