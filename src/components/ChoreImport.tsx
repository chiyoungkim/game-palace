"use client";

import { useState, useTransition } from "react";
import { commitChoreImport, previewChoreImport, type ImportPreview } from "@/app/actions/chores";

const SAMPLE = `## Upstairs bathroom
weekly: toilet, sink, mirror, shower, floor
monthly: wash shower curtain; clean grout
- every 2 weeks: wash bath mats
## Kitchen
weekly:
* Clean off counters and wipe them down
* Tidy up, put things where they belong
## Whole house
weekly (Tue): take out trash
every 90 days: replace HVAC filter
yearly (Oct): clean gutters`;

type RowEdit = { title?: string; skip?: boolean; avoidWhenGuests?: boolean; assigneeUserId?: number | null; dup?: "skip" | "merge" };

export function ChoreImport({ spaces, admins }: { spaces: { id: number; name: string }[]; admins: { id: number; name: string }[] }) {
  const [text, setText] = useState("");
  const [onePerTask, setOnePerTask] = useState(false);
  const [defaultFrequency, setDefaultFrequency] = useState("weekly");
  const [every, setEvery] = useState<number[]>(spaces.map((s) => s.id));
  const [assignee, setAssignee] = useState<number | null>(null);
  const [avoid, setAvoid] = useState(false);
  const [dupMode, setDupMode] = useState<"skip" | "merge">("skip");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [edits, setEdits] = useState<Record<string, RowEdit>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const opts = { onePerTask, everyRoomSpaceIds: every, defaultFrequency };
  const edit = (key: string, patch: RowEdit) => setEdits((e) => ({ ...e, [key]: { ...e[key], ...patch } }));

  const runPreview = () =>
    start(async () => {
      setMsg(null);
      const r = await previewChoreImport(text, opts);
      if (r?.error || !r?.data) return setMsg({ ok: false, text: r?.error ?? "Nothing to preview." });
      setPreview(r.data as ImportPreview);
      setEdits({});
    });
  const included = preview?.chores.filter((c) => !edits[c.key]?.skip) ?? [];
  const runImport = () =>
    start(async () => {
      const payload: Record<string, RowEdit> = {};
      for (const c of preview?.chores ?? []) payload[c.key] = { dup: dupMode, ...edits[c.key] };
      const r = await commitChoreImport(text, { opts, edits: payload, defaultAssigneeId: assignee, avoidWhenGuests: avoid });
      setMsg({ ok: !!r?.ok, text: r?.message ?? r?.error ?? "Done." });
      if (r?.ok) setPreview(null);
    });

  const groups = new Map<string, NonNullable<typeof preview>["chores"]>();
  for (const c of preview?.chores ?? []) groups.set(c.space.name + (c.space.isNew ? " (new)" : ""), [...(groups.get(c.space.name + (c.space.isNew ? " (new)" : "")) ?? []), c]);

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-3 sm:p-4">
        <label className="label" htmlFor="chore-text">Your list</label>
        <textarea id="chore-text" className="input min-h-56 font-mono text-sm" value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }} placeholder={SAMPLE} data-testid="import-text" />
        <p className="text-xs text-muted">
          A heading is a space (<code>## Kitchen</code>, <code>Kitchen:</code> or a plain line above bullets). <code>weekly: a, b, c</code> lists tasks on one line (commas separate them). Or put the frequency on its own line and one task per bullet, where commas stay part of the task.
          Frequencies: daily, weekly (Tue), every 2 weeks, monthly (1st / 2nd Sat), quarterly, every 6 months, yearly (Oct), after 30 days, fall, (Sep–Nov). CSV works too: space, task, frequency, day, assignee, minutes, notes.
          <button type="button" className="ml-1 text-brand underline" onClick={() => setText(SAMPLE)}>Use an example</button>
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Default frequency <span className="text-xs text-muted">(for bullets under a heading with no frequency)</span>
            <select className="input mt-1" value={defaultFrequency} onChange={(e) => setDefaultFrequency(e.target.value)} data-testid="default-frequency">
              {["daily", "weekly", "every 2 weeks", "monthly", "quarterly", "every 6 months", "yearly"].map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
          <label className="text-sm">Default assignee
            <select className="input mt-1" value={assignee ?? ""} onChange={(e) => setAssignee(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Anyone</option>
              {admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-x-6">
          <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={onePerTask} onChange={(e) => setOnePerTask(e.target.checked)} data-testid="one-per-task" /> One chore per task (no checklists)</label>
          <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={avoid} onChange={(e) => setAvoid(e.target.checked)} /> Avoid when guests are staying</label>
        </div>
        {spaces.length > 0 && /every room|each room|all rooms/i.test(text) && (
          <fieldset className="rounded-lg border border-line p-2 text-sm">
            <legend className="label px-1">&quot;Every room&quot; expands into</legend>
            <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-3">
              {spaces.map((s) => (
                <label key={s.id} className="flex min-h-8 items-center gap-2"><input type="checkbox" className="size-4 accent-brand" checked={every.includes(s.id)} onChange={() => setEvery((e) => (e.includes(s.id) ? e.filter((x) => x !== s.id) : [...e, s.id]))} /> {s.name}</label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary" onClick={runPreview} disabled={pending || !text.trim()} data-testid="import-preview">{pending ? "Working…" : "Preview"}</button>
          {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-moss" : "text-danger"}`} data-testid="import-msg">{msg.text}</p>}
        </div>
      </div>

      {preview && (
        <div className="space-y-4" data-testid="import-preview-table">
          {preview.warnings.length > 0 && (
            <div className="card border-amber/60 p-3 text-sm" role="status" data-testid="import-warnings">
              <p className="font-semibold text-walnut">{preview.warnings.length} line{preview.warnings.length === 1 ? "" : "s"} couldn&apos;t be used (nothing is dropped silently)</p>
              <ul className="mt-1 list-disc pl-5 text-xs">
                {preview.warnings.map((w, i) => <li key={i}>Line {w.line}: <code>{w.text}</code> — {w.reason}</li>)}
              </ul>
            </div>
          )}
          {preview.newSpaces.length > 0 && <p className="text-sm text-walnut" data-testid="new-spaces">Will create {preview.newSpaces.length} new space{preview.newSpaces.length === 1 ? "" : "s"}: {preview.newSpaces.join(", ")}</p>}
          {preview.chores.length === 0 && <p className="text-sm text-muted">Nothing to import.</p>}
          {[...groups.entries()].map(([space, list]) => (
            <section key={space} className="card p-3 sm:p-4" aria-label={space}>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{space}</h2>
              <ul className="divide-y divide-line">
                {list.map((c) => {
                  const e = edits[c.key] ?? {};
                  return (
                    <li key={c.key} className={`py-3 ${e.skip ? "opacity-50" : ""}`} data-testid="import-row">
                      <div className="flex items-start gap-2">
                        <input type="checkbox" className="mt-2 size-4 accent-brand" checked={!e.skip} onChange={(ev) => edit(c.key, { skip: !ev.target.checked })} aria-label={`Include ${c.title}`} />
                        <div className="min-w-0 flex-1 space-y-1">
                          <input className="input" value={e.title ?? c.title} onChange={(ev) => edit(c.key, { title: ev.target.value })} aria-label="Chore title" />
                          <p className="text-sm text-walnut">{c.scheduleText}
                            {c.frequencyAssumed && <span className="badge ml-2 bg-amber/25 text-walnut" data-testid="freq-assumed">frequency assumed</span>}
                            {c.space.isNew && <span className="badge ml-2 bg-sky/15 text-sky">new space</span>}
                            {c.duplicate && <span className="badge ml-2 bg-muted/15 text-muted" data-testid="dup-badge">already exists</span>}
                          </p>
                          {c.after?.ref && <p className="text-xs text-muted" data-testid="import-after">Do after: {c.after.text}</p>}
                          {c.checklist.length === 0 && c.points != null && <p className="text-xs text-muted" data-testid="import-points">{c.points} GPP</p>}
                          {c.checklist.length > 0 && <ul className="list-disc pl-5 text-xs text-muted">{c.checklist.map((i, k) => <li key={k}>{i.text}{i.after?.ref && <span className="ml-1 text-muted" data-testid="import-after">· after {i.after.text}</span>}{i.points != null && <span className="ml-1 text-muted" data-testid="import-points">· {i.points} GPP</span>}</li>)}</ul>}
                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            {c.duplicate && (
                              <label>Duplicate:{" "}
                                <select className="input inline w-auto py-1 text-xs" value={e.dup ?? dupMode} onChange={(ev) => edit(c.key, { dup: ev.target.value as "skip" | "merge" })} data-testid="dup-mode">
                                  <option value="skip">skip</option>
                                  <option value="merge">merge ({c.duplicate.missing.length} new item{c.duplicate.missing.length === 1 ? "" : "s"})</option>
                                </select>
                              </label>
                            )}
                            <label>Who:{" "}
                              <select className="input inline w-auto py-1 text-xs" value={e.assigneeUserId === undefined ? "" : (e.assigneeUserId ?? "")} onChange={(ev) => edit(c.key, { assigneeUserId: ev.target.value ? Number(ev.target.value) : null })}>
                                <option value="">default</option>
                                {admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                              </select>
                            </label>
                            <label className="flex items-center gap-1"><input type="checkbox" className="size-4 accent-brand" checked={e.avoidWhenGuests ?? avoid} onChange={(ev) => edit(c.key, { avoidWhenGuests: ev.target.checked })} /> avoid when guests</label>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {preview.chores.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-sm">Existing duplicates:{" "}
                <select className="input inline w-auto" value={dupMode} onChange={(e) => setDupMode(e.target.value as "skip" | "merge")}>
                  <option value="skip">skip</option>
                  <option value="merge">merge (add missing checklist items)</option>
                </select>
              </label>
              <button type="button" className="btn btn-primary" onClick={runImport} disabled={pending || included.length === 0} data-testid="import-commit">Import {included.length} chore{included.length === 1 ? "" : "s"}</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
