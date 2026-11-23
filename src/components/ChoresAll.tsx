"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { saveChore } from "@/app/actions/chores";
import { ActionForm, Submit } from "@/components/client";
import { Check, Field, Hidden } from "@/components/ui";
import { coveredRoomIds, linesToItems, MAX_ITEM_POINTS, type ChecklistItem } from "@/lib/chore-checklist";
import { choreTotal } from "@/lib/gpp";
import { describeSchedule, type ChoreLike, type ChoreRecurrence, type IntervalUnit, type ScheduleType } from "@/lib/chores";

const Ctx = createContext<{ openId: string | null; setOpenId: (id: string | null) => void }>({ openId: null, setOpenId: () => {} });

export interface ChoreFormValues {
  id?: number;
  title: string;
  description: string;
  area: string;
  roomId: number | null;
  category: string;
  assigneeUserId: number | null;
  scheduleType: ScheduleType;
  recurrence: ChoreRecurrence;
  weekdays: number[];
  intervalCount: number | null;
  intervalUnit: IntervalUnit;
  dayOfMonth: number | null;
  weekOfMonth: number | null;
  monthOfYear: number | null;
  startDate: string;
  dueDate: string;
  activeMonths: number[];
  estimatedMinutes: number | null;
  points: number | null;
  pointsPerItem: number | null;
  avoidWhenGuests: boolean;
  active: boolean;
  notes: string;
  checklist: ChecklistItem[];
  /** "Do after…": itemId null = the whole chore; target = "<choreId>" or "<choreId>:<itemId>" */
  deps: { itemId: string | null; target: string }[];
}

export const blankChore: ChoreFormValues = {
  title: "", description: "", area: "", roomId: null, category: "cleaning", assigneeUserId: null, scheduleType: "fixed", recurrence: "weekly",
  weekdays: [6], intervalCount: null, intervalUnit: "days", dayOfMonth: null, weekOfMonth: 1, monthOfYear: null, startDate: "", dueDate: "",
  activeMonths: [], estimatedMinutes: null, points: null, pointsPerItem: null, avoidWhenGuests: false, active: true, notes: "", checklist: [], deps: [],
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface ChoreCardItem {
  id: string;
  area: string;
  /** Server-rendered collapsed content */
  summary: ReactNode;
  deleteForm?: ReactNode;
  values: ChoreFormValues;
}

export interface FormOptions {
  /** GPP: per_item shows a value on every checklist row, per_chore shows the chore-level field instead */
  pointsMode?: "per_item" | "per_chore";
  defaultPoints?: number;
  areas: string[];
  rooms: { id: number; name: string; kind: "house" | "space"; floor: string | null }[];
  admins: { id: number; name: string }[];
  /** every chore and checklist item that can be picked as "do after…" */
  depTargets?: { value: string; label: string; choreId: number }[];
}

/** Search-and-pick list of chores/items; picking one calls onPick(target). */
function DepPicker({ options, selfId, onPick, testid }: { options: FormOptions; selfId?: number; onPick: (target: string) => void; testid: string }) {
  const [q, setQ] = useState("");
  const all = (options.depTargets ?? []).filter((t) => t.choreId !== selfId);
  const shown = all.filter((t) => t.label.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 50);
  return (
    <div className="space-y-1" data-testid={testid}>
      <input className="input min-h-11" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chores and items…" aria-label="Search chores and items" data-testid="dep-search" />
      <select className="input min-h-11" size={Math.min(6, Math.max(2, shown.length))} aria-label="Do after" data-testid="dep-select" onChange={(e) => { if (e.target.value) { onPick(e.target.value); setQ(""); e.target.value = ""; } }}>
        {shown.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
      </select>
    </div>
  );
}

/** The chosen "do after" targets for one chore or item, each removable, plus the picker. */
function DepList({ deps, itemId, options, selfId, onChange, label }: { deps: ChoreFormValues["deps"]; itemId: string | null; options: FormOptions; selfId?: number; onChange: (d: ChoreFormValues["deps"]) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const mine = deps.filter((d) => d.itemId === itemId);
  const nameOf = (t: string) => options.depTargets?.find((x) => x.value === t)?.label ?? t;
  if (!options.depTargets || options.depTargets.length === 0) return null;
  return (
    <div className="space-y-1 text-sm" data-testid="dep-list">
      {mine.map((d) => (
        <p key={d.target} className="flex items-center gap-2 text-walnut" data-testid="dep-chip">
          <span>Do after: <strong>{nameOf(d.target)}</strong></span>
          <button type="button" className="btn btn-sm" onClick={() => onChange(deps.filter((x) => x !== d))} aria-label={`Remove do after ${nameOf(d.target)}`}>✕</button>
        </p>
      ))}
      {open ? (
        <DepPicker options={options} selfId={selfId} testid="dep-picker" onPick={(t) => { if (!deps.some((d) => d.itemId === itemId && d.target === t)) onChange([...deps, { itemId, target: t }]); setOpen(false); }} />
      ) : (
        <button type="button" className="btn btn-sm" onClick={() => setOpen(true)} data-testid="dep-add">{label}</button>
      )}
    </div>
  );
}

/** Ordered checklist: add, paste many lines at once, reorder, delete, optional per-item space. "Apply to several spaces" when creating. */
function ChecklistEditor({ items, onChange, spaces, perItem, inherited, total, deps, onDeps, options, selfId }: { items: ChecklistItem[]; onChange: (i: ChecklistItem[]) => void; spaces: { id: number; name: string }[]; perItem: boolean; inherited: number; total: number; deps: ChoreFormValues["deps"]; onDeps: (d: ChoreFormValues["deps"]) => void; options: FormOptions; selfId?: number }) {
  const [draft, setDraft] = useState("");
  const [bulk, setBulk] = useState("");
  const setPoints = (id: string, raw: string) =>
    onChange(items.map((x) => {
      if (x.id !== id) return x;
      const { points: _drop, ...rest } = x;
      void _drop;
      if (raw === "") return rest;
      const n = Math.max(0, Math.min(MAX_ITEM_POINTS, Math.round(Number(raw))));
      return Number.isFinite(n) ? { ...rest, points: n } : rest;
    }));
  const nudge = (it: ChecklistItem, d: number) => setPoints(it.id, String(Math.max(0, Math.min(MAX_ITEM_POINTS, (it.points ?? inherited) + d))));
  const setAll = (raw: string) => onChange(items.map((x) => {
    const { points: _drop, ...rest } = x;
    void _drop;
    const n = Math.max(0, Math.min(MAX_ITEM_POINTS, Math.round(Number(raw))));
    return raw === "" || !Number.isFinite(n) ? rest : { ...rest, points: n };
  }));
  const add = (text: string) => {
    const more = linesToItems(text);
    if (more.length) onChange([...items, ...more]);
    setDraft("");
  };
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  return (
    <fieldset className="space-y-2 rounded-lg border border-line p-3" data-testid="checklist-editor">
      <legend className="label px-1">Checklist (optional)</legend>
      <input type="hidden" name="checklist" value={JSON.stringify(items)} />
      {items.length > 0 && (
        <ol className="space-y-1">
          {items.map((it, i) => (
            <li key={it.id} className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line/60 p-1.5 sm:border-0 sm:p-0" data-testid="checklist-row">
              <input className="input min-h-11 min-w-0 basis-full sm:basis-0 sm:flex-1" value={it.text} aria-label={`Item ${i + 1}`} onChange={(e) => onChange(items.map((x) => (x.id === it.id ? { ...x, text: e.target.value } : x)))} />
              {perItem && (
                <span className="flex items-center gap-1" data-testid="item-points">
                  <button type="button" className="btn btn-sm min-h-11 min-w-11" onClick={() => nudge(it, -5)} aria-label={`Item ${i + 1}: 5 less GPP`}>−5</button>
                  <input type="number" inputMode="numeric" min={0} max={MAX_ITEM_POINTS} className="input min-h-11 w-20 shrink-0 text-center" value={it.points ?? ""} placeholder={String(inherited)} aria-label={`GPP for item ${i + 1} (blank = ${inherited})`} data-testid="item-points-input" onChange={(e) => setPoints(it.id, e.target.value)} />
                  <button type="button" className="btn btn-sm min-h-11 min-w-11" onClick={() => nudge(it, 5)} aria-label={`Item ${i + 1}: 5 more GPP`}>+5</button>
                </span>
              )}
              {spaces.length > 0 && (
                <select className="input min-h-11 w-32 shrink-0 text-xs" aria-label="Item space" value={it.spaceId ?? ""} onChange={(e) => onChange(items.map((x) => (x.id === it.id ? { ...x, spaceId: e.target.value ? Number(e.target.value) : null } : x)))}>
                  <option value="">No space</option>
                  {spaces.map((sp) => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
                </select>
              )}
              <button type="button" className="btn btn-sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move item ${i + 1} up`}>↑</button>
              <button type="button" className="btn btn-sm" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label={`Move item ${i + 1} down`}>↓</button>
              <button type="button" className="btn btn-sm" onClick={() => { onChange(items.filter((x) => x.id !== it.id)); onDeps(deps.filter((d) => d.itemId !== it.id)); }} aria-label={`Delete item ${i + 1}`}>✕</button>
              <div className="basis-full"><DepList deps={deps} itemId={it.id} options={options} selfId={selfId} onChange={onDeps} label="Do after…" /></div>
            </li>
          ))}
        </ol>
      )}
      {perItem && items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-cream/60 p-2 text-sm" data-testid="checklist-total-bar">
          <span className="font-semibold text-walnut" data-testid="checklist-total">This chore is worth {total} GPP</span>
          <span className="ml-auto flex items-center gap-1.5">
            <label className="text-xs text-muted" htmlFor="bulk-points">Set all to…</label>
            <input id="bulk-points" type="number" inputMode="numeric" min={0} max={MAX_ITEM_POINTS} className="input min-h-11 w-20 text-center" value={bulk} placeholder={String(inherited)} onChange={(e) => setBulk(e.target.value)} data-testid="bulk-points" />
            <button type="button" className="btn btn-sm min-h-11" onClick={() => setAll(bulk)} data-testid="bulk-points-apply">{bulk === "" ? "Clear all" : "Apply"}</button>
          </span>
        </div>
      )}
      <div className="flex flex-col gap-1.5 sm:flex-row">
        <textarea className="input min-h-10 flex-1" rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add an item, or paste several lines at once" aria-label="New checklist items" data-testid="checklist-draft"
          onPaste={(e) => { const t = e.clipboardData.getData("text"); if (t.includes("\n")) { e.preventDefault(); add(t); } }} />
        <button type="button" className="btn btn-sm self-start" onClick={() => add(draft)} data-testid="checklist-add">Add</button>
      </div>
    </fieldset>
  );
}

/** Which rooms/spaces the chore covers: checkboxes grouped by floor. None ticked = not tied to a room. */
function Where({ v, options, picked, setPicked, mode, setMode, repeat, setRepeat }: { v: ChoreFormValues; options: FormOptions; picked: number[]; setPicked: (p: number[]) => void; mode: "one" | "each"; setMode: (m: "one" | "each") => void; repeat: boolean; setRepeat: (b: boolean) => void }) {
  const rooms = options.rooms;
  const groups = useMemo(() => {
    const m = new Map<string, typeof rooms>();
    for (const r of rooms) m.set(r.floor?.trim() || "", [...(m.get(r.floor?.trim() || "") ?? []), r]);
    return [...m.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
  }, [rooms]);
  const toggle = (id: number) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const several = picked.length > 1;
  return (
    <fieldset className="sm:col-span-2" data-testid="chore-where">
      <legend className="label">Where</legend>
      <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
        <button type="button" className="btn btn-sm" onClick={() => setPicked(rooms.map((r) => r.id))} data-testid="where-all">Select all</button>
        <button type="button" className="btn btn-sm" onClick={() => setPicked([])} data-testid="where-clear">Clear</button>
        <span className="text-muted">{picked.length === 0 ? "Not tied to a room" : `${picked.length} selected`}</span>
      </div>
      {picked.length === 0 && <p className="mb-1 text-xs text-muted">Not tied to a room: for things like replacing the HVAC filter or taking bins to the curb.{v.area ? ` (Legacy area: “${v.area}”.)` : ""}</p>}
      <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-line p-2">
        {groups.map(([floor, list]) => (
          <div key={floor || "none"}>
            {groups.length > 1 && <p className="text-xs font-semibold uppercase tracking-wide text-muted">{floor || "Other"}</p>}
            <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-3">
              {list.map((r) => (
                <label key={r.id} className="flex min-h-8 items-center gap-2 text-sm">
                  <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} className="size-4 accent-brand" /> {r.name}{r.kind === "house" ? <span className="text-xs text-muted">(guest room)</span> : null}
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
      <input type="hidden" name="roomId" value={picked.length === 1 ? picked[0] : ""} />
      <input type="hidden" name="area" value={picked.length > 0 ? "" : v.area} />
      {several && picked.map((id) => <input key={id} type="hidden" name="spaceIds" value={id} />)}
      {several && (
        <div className="mt-2 space-y-1 rounded-lg border border-line bg-cream/50 p-2 text-sm" data-testid="where-several">
          <input type="hidden" name="applyMode" value={v.id ? "one" : mode} />
          <label className="flex min-h-9 items-center gap-2"><input type="radio" checked={mode === "one" || !!v.id} onChange={() => setMode("one")} className="size-4 accent-brand" /> One chore with a checklist item per room</label>
          {!v.id && <label className="flex min-h-9 items-center gap-2"><input type="radio" checked={mode === "each"} onChange={() => setMode("each")} className="size-4 accent-brand" /> A separate chore for each room</label>}
          {(mode === "one" || !!v.id) && (
            <label className="ml-6 flex min-h-8 items-center gap-2 text-xs"><input type="checkbox" name="repeat" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} className="size-4 accent-brand" /> Repeat each task in every room</label>
          )}
        </div>
      )}
    </fieldset>
  );
}

function ChoreForm({ values, options, cardId }: { values: ChoreFormValues; options: FormOptions; cardId: string }) {
  const { setOpenId } = useContext(Ctx);
  const [v, setV] = useState(values);
  const [picked, setPicked] = useState<number[]>(() => coveredRoomIds(values.roomId, values.checklist));
  const [mode, setMode] = useState<"one" | "each">("one");
  const [repeat, setRepeat] = useState(false);
  const set = <K extends keyof ChoreFormValues>(k: K, val: ChoreFormValues[K]) => setV((p) => ({ ...p, [k]: val }));
  const toggle = (k: "weekdays" | "activeMonths", n: number) => setV((p) => ({ ...p, [k]: p[k].includes(n) ? p[k].filter((x) => x !== n) : [...p[k], n] }));
  const summary = useMemo(() => {
    const like: ChoreLike = {
      scheduleType: v.scheduleType, recurrence: v.scheduleType === "fixed" ? v.recurrence : null, weekdays: v.weekdays, intervalCount: v.intervalCount,
      intervalUnit: v.scheduleType === "after_completion" ? v.intervalUnit : null, dayOfMonth: v.dayOfMonth, weekOfMonth: v.weekOfMonth, monthOfYear: v.monthOfYear,
      startDate: v.startDate || null, dueDate: v.dueDate || null, activeMonths: v.activeMonths, active: true, snoozedUntil: null, createdAt: new Date(),
    };
    return describeSchedule(like);
  }, [v]);
  const r = v.recurrence;
  const perItem = (options.pointsMode ?? "per_item") === "per_item";
  const defaultPts = options.defaultPoints ?? 10;
  const inherited = v.pointsPerItem ?? defaultPts;
  const total = choreTotal({ pointsMode: options.pointsMode ?? "per_item", defaultPoints: defaultPts }, { points: v.points, pointsPerItem: v.pointsPerItem, checklistLength: v.checklist.length, checklist: v.checklist });
  return (
    <ActionForm action={saveChore} className="space-y-4" onSuccess={() => setOpenId(null)} aria-label={v.id ? `Edit ${values.title}` : "Add chore"} data-card={cardId}>
      {v.id && <Hidden name="id" value={v.id} />}
      <Field label="What needs doing?"><input name="title" className="input" required value={v.title} onChange={(e) => set("title", e.target.value)} placeholder="Change HVAC filter" /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Where v={v} options={options} picked={picked} setPicked={setPicked} mode={mode} setMode={setMode} repeat={repeat} setRepeat={setRepeat} />
        <Field label="Category">
          <select name="category" className="input" value={v.category} onChange={(e) => set("category", e.target.value)}>
            <option value="cleaning">Cleaning</option><option value="maintenance">Maintenance</option><option value="seasonal">Seasonal</option><option value="yard">Yard</option><option value="other">Other</option>
          </select>
        </Field>
        <Field label="Who">
          <select name="assigneeUserId" className="input" value={v.assigneeUserId ?? ""} onChange={(e) => set("assigneeUserId", e.target.value ? Number(e.target.value) : null)}>
            <option value="">Anyone</option>
            {options.admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label="Takes about (minutes)"><input type="number" min={1} name="estimatedMinutes" className="input" value={v.estimatedMinutes ?? ""} onChange={(e) => set("estimatedMinutes", e.target.value ? Number(e.target.value) : null)} /></Field>
        {(!perItem || v.checklist.length === 0) && (
          <Field label="GPP for the whole chore (optional)" hint={perItem ? "This chore has no checklist, so it counts as one item. Blank = the default." : "Used in per-chore mode. Blank = the default."}><input type="number" min={0} max={10000} name="points" className="input" value={v.points ?? ""} placeholder={String(v.pointsPerItem ?? defaultPts)} onChange={(e) => set("points", e.target.value ? Number(e.target.value) : null)} data-testid="chore-points" /></Field>
        )}
        {!(!perItem || v.checklist.length === 0) && <input type="hidden" name="points" value={v.points ?? ""} />}
        {!perItem && <input type="hidden" name="pointsPerItem" value={v.pointsPerItem ?? ""} />}
        {perItem && (
          <Field label="GPP per checklist item (optional)" hint="Items without their own value use this. Blank = the default."><input type="number" min={0} max={10000} name="pointsPerItem" className="input" value={v.pointsPerItem ?? ""} placeholder={String(defaultPts)} onChange={(e) => set("pointsPerItem", e.target.value ? Number(e.target.value) : null)} data-testid="chore-points-per-item" /></Field>
        )}
      </div>

      <fieldset className="space-y-3 rounded-lg border border-line bg-cream/50 p-3">
        <legend className="label px-1">When</legend>
        <div className="space-y-1">
          {([["fixed", "On a schedule (e.g. every Saturday)"], ["after_completion", "A set time after it was last done"], ["one_off", "Just once"]] as const).map(([val, label]) => (
            <label key={val} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
              <input type="radio" name="scheduleType" value={val} checked={v.scheduleType === val} onChange={() => set("scheduleType", val)} className="size-4 accent-brand" /> {label}
            </label>
          ))}
        </div>
        {v.scheduleType === "fixed" && (
          <div className="space-y-3">
            <Field label="Repeats">
              <select name="recurrence" className="input" value={r} onChange={(e) => set("recurrence", e.target.value as ChoreRecurrence)}>
                <option value="daily">Every day</option><option value="weekly">Every week on…</option><option value="every_n_weeks">Every few weeks</option>
                <option value="monthly_by_date">Monthly on a date</option><option value="monthly_by_weekday">Monthly on a weekday (e.g. 2nd Saturday)</option>
                <option value="every_n_months">Every few months</option><option value="yearly">Once a year</option>
              </select>
            </Field>
            {r === "weekly" && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days of the week">
                {DAYS.map((d, i) => (
                  <label key={d} className={`flex size-10 cursor-pointer items-center justify-center rounded-lg border text-sm ${v.weekdays.includes(i) ? "border-brand bg-brand text-white" : "border-line bg-white"}`}>
                    <input type="checkbox" name="weekdays" value={i} checked={v.weekdays.includes(i)} onChange={() => toggle("weekdays", i)} className="sr-only" />{d}
                  </label>
                ))}
              </div>
            )}
            {(r === "every_n_weeks" || r === "every_n_months") && (
              <div className="grid grid-cols-2 gap-3">
                <Field label={r === "every_n_weeks" ? "Every how many weeks?" : "Every how many months?"}><input type="number" min={1} name="intervalCount" className="input" required value={v.intervalCount ?? ""} onChange={(e) => set("intervalCount", e.target.value ? Number(e.target.value) : null)} /></Field>
                <Field label="Starting from"><input type="date" name="startDate" className="input" value={v.startDate} onChange={(e) => set("startDate", e.target.value)} /></Field>
              </div>
            )}
            {(r === "every_n_weeks" || r === "monthly_by_weekday") && (
              <Field label="On">
                <select name="weekdays" className="input" value={v.weekdays[0] ?? 6} onChange={(e) => set("weekdays", [Number(e.target.value)])}>
                  {DAY_FULL.map((d, i) => <option key={d} value={i}>{d}</option>)}
                </select>
              </Field>
            )}
            {r === "monthly_by_weekday" && (
              <Field label="Which one?">
                <select name="weekOfMonth" className="input" value={v.weekOfMonth ?? 1} onChange={(e) => set("weekOfMonth", Number(e.target.value))}>
                  <option value={1}>1st</option><option value={2}>2nd</option><option value={3}>3rd</option><option value={4}>4th</option><option value={5}>Last</option>
                </select>
              </Field>
            )}
            {(r === "monthly_by_date" || r === "yearly") && (
              <div className="grid grid-cols-2 gap-3">
                {r === "yearly" && (
                  <Field label="Month">
                    <select name="monthOfYear" className="input" value={v.monthOfYear ?? 1} onChange={(e) => set("monthOfYear", Number(e.target.value))}>
                      {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                    </select>
                  </Field>
                )}
                <Field label="Day of the month" hint={r === "monthly_by_date" ? "31 means the last day of shorter months." : undefined}><input type="number" min={1} max={31} name="dayOfMonth" className="input" required value={v.dayOfMonth ?? ""} onChange={(e) => set("dayOfMonth", e.target.value ? Number(e.target.value) : null)} /></Field>
              </div>
            )}
          </div>
        )}
        {v.scheduleType === "after_completion" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Every"><input type="number" min={1} name="intervalCount" className="input" required value={v.intervalCount ?? ""} onChange={(e) => set("intervalCount", e.target.value ? Number(e.target.value) : null)} /></Field>
            <Field label="Unit">
              <select name="intervalUnit" className="input" value={v.intervalUnit} onChange={(e) => set("intervalUnit", e.target.value as IntervalUnit)}>
                <option value="days">days</option><option value="weeks">weeks</option><option value="months">months</option>
              </select>
            </Field>
          </div>
        )}
        {v.scheduleType === "one_off" && <Field label="Due on"><input type="date" name="dueDate" className="input" required value={v.dueDate} onChange={(e) => set("dueDate", e.target.value)} /></Field>}
        {v.scheduleType !== "one_off" && (
          <details open={v.activeMonths.length > 0}>
            <summary className="cursor-pointer text-sm text-brand">Only some months of the year</summary>
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Active months">
              {MONTHS.map((m, i) => (
                <label key={m} className={`flex h-9 min-w-12 cursor-pointer items-center justify-center rounded-lg border px-2 text-sm ${v.activeMonths.includes(i + 1) ? "border-brand bg-brand text-white" : "border-line bg-white"}`}>
                  <input type="checkbox" name="activeMonths" value={i + 1} checked={v.activeMonths.includes(i + 1)} onChange={() => toggle("activeMonths", i + 1)} className="sr-only" />{m}
                </label>
              ))}
            </div>
          </details>
        )}
        <p className="text-sm font-medium text-walnut" data-testid="chore-schedule-summary">{summary}</p>
      </fieldset>

      {(options.depTargets?.length ?? 0) > 0 && (
        <fieldset className="space-y-2 rounded-lg border border-line p-3" data-testid="chore-deps">
          <legend className="label px-1">Do after… (optional)</legend>
          <p className="text-xs text-muted">While the other task is due and not done, this one shows a note to do that first. Nothing is blocked.</p>
          <DepList deps={v.deps} itemId={null} options={options} selfId={v.id} onChange={(d) => set("deps", d)} label="Do after…" />
        </fieldset>
      )}
      <ChecklistEditor items={v.checklist} onChange={(items) => set("checklist", items)} spaces={options.rooms} perItem={perItem} inherited={inherited} total={total} deps={v.deps} onDeps={(d) => set("deps", d)} options={options} selfId={v.id} />
      <input type="hidden" name="deps" value={JSON.stringify(v.deps)} />

      <Field label="Notes"><textarea name="notes" rows={2} className="input" value={v.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Filter size, where the supplies are…" /></Field>
      <input type="hidden" name="description" value={v.description} />
      <div className="flex flex-wrap gap-x-6">
        <Check name="avoidWhenGuests" label="Avoid when guests are staying" defaultChecked={v.avoidWhenGuests} />
        <Check name="active" label="Active" defaultChecked={v.active} />
      </div>
      <div className="flex gap-2">
        <Submit className="btn btn-primary btn-sm">{v.id ? "Save" : "Add chore"}</Submit>
        <button type="button" className="btn btn-sm" onClick={() => setOpenId(null)}>Cancel</button>
      </div>
    </ActionForm>
  );
}

/** Compact collapsed chore cards grouped by area; Edit expands in place (one at a time); "+ Add chore" opens a new card first. */
export function ChoresAll({ items, options }: { items: ChoreCardItem[]; options: FormOptions }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, ChoreCardItem[]>();
    for (const it of items) m.set(it.area, [...(m.get(it.area) ?? []), it]);
    return [...m.entries()].sort(([a], [b]) => (a === "Not tied to a room" ? -1 : b === "Not tied to a room" ? 1 : a.startsWith("Legacy area: ") !== b.startsWith("Legacy area: ") ? (a.startsWith("Legacy area: ") ? 1 : -1) : a.localeCompare(b)));
  }, [items]);
  return (
    <Ctx.Provider value={{ openId, setOpenId }}>
      <div className="mb-3">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpenId("new")} disabled={openId === "new"}>+ Add chore</button>
      </div>
      {openId === "new" && (
        <div className="card mb-4 p-3 sm:p-4" data-testid="chore-card-new">
          <h2 className="mb-3 text-base font-semibold text-walnut">New chore</h2>
          <ChoreForm key="new" values={blankChore} options={options} cardId="new" />
        </div>
      )}
      {items.length === 0 && openId !== "new" && <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-muted">No chores yet. Add the first one.</p>}
      <div className="space-y-5">
        {groups.map(([area, list]) => (
          <section key={area} aria-label={area}>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{area}</h2>
            <ul className="space-y-2">
              {list.map((it) => {
                const open = openId === it.id;
                return (
                  <li key={it.id} className="card p-3 sm:p-4" data-testid="chore-card" data-open={open}>
                    {open ? (
                      <>
                        <h3 className="mb-3 text-base font-semibold text-walnut">Edit {it.values.title}</h3>
                        <ChoreForm values={it.values} options={options} cardId={it.id} />
                        {it.deleteForm && <div className="mt-3 border-t border-line pt-3">{it.deleteForm}</div>}
                      </>
                    ) : (
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">{it.summary}</div>
                        <button type="button" className="btn btn-sm shrink-0" onClick={() => setOpenId(it.id)} aria-label={`Edit ${it.values.title}`}>Edit</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </Ctx.Provider>
  );
}
