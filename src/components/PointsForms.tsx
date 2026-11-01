"use client";

import { useState } from "react";
import { adjustPoints, spendPoints } from "@/app/actions/gpp";
import { ActionForm, Submit } from "@/components/client";
import { Field } from "@/components/ui";

interface P { id: number; name: string; balance: number }
interface Reward { id: string; name: string; cost: number }

/** Spend (with optional reward pre-fill) and Adjust (± with a reason) dialogs for the Points tab. */
export function PointsForms({ people, rewards, today, allowNegative }: { people: P[]; rewards: Reward[]; today: string; allowNegative: boolean }) {
  const [open, setOpen] = useState<"spend" | "adjust" | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [who, setWho] = useState<string>(people[0] ? String(people[0].id) : "");
  if (people.length === 0) return null;
  const bal = people.find((p) => String(p.id) === who)?.balance ?? 0;
  return (
    <div className="mb-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(open === "spend" ? null : "spend")} aria-expanded={open === "spend"} data-testid="open-spend">Spend</button>
        <button type="button" className="btn btn-sm" onClick={() => setOpen(open === "adjust" ? null : "adjust")} aria-expanded={open === "adjust"} data-testid="open-adjust">Adjust</button>
      </div>
      {open === "spend" && (
        <ActionForm action={spendPoints} className="card mt-3 space-y-3 p-4" onSuccess={() => { setOpen(null); setAmount(""); setNote(""); }} aria-label="Spend points" data-testid="spend-form">
          <Field label="Who">
            <select name="userId" className="input" value={who} onChange={(e) => setWho(e.target.value)}>{people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.balance} GPP)</option>)}</select>
          </Field>
          {rewards.length > 0 && (
            <Field label="Reward">
              <select className="input" defaultValue="" onChange={(e) => { const r = rewards.find((x) => x.id === e.target.value); if (r) { setAmount(String(r.cost)); setNote(r.name); } }} data-testid="reward-select">
                <option value="">Pick a reward (optional)</option>
                {rewards.map((r) => <option key={r.id} value={r.id}>{r.name} · {r.cost} GPP</option>)}
              </select>
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amount (GPP)"><input name="amount" type="number" min={1} className="input" required value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
            <Field label="Date"><input name="date" type="date" className="input" defaultValue={today} /></Field>
          </div>
          <Field label="What did they get?"><input name="note" className="input" required value={note} onChange={(e) => setNote(e.target.value)} placeholder="Picked the next game night game" /></Field>
          {!allowNegative && Number(amount) > bal && <label className="flex items-center gap-2 text-sm text-danger"><input type="checkbox" name="allowNegative" className="size-4" /> Allow this to take the balance below zero</label>}
          <Submit>Spend</Submit>
        </ActionForm>
      )}
      {open === "adjust" && (
        <ActionForm action={adjustPoints} className="card mt-3 space-y-3 p-4" onSuccess={() => setOpen(null)} aria-label="Adjust points" data-testid="adjust-form">
          <Field label="Who"><select name="userId" className="input">{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amount (+ or −)"><input name="amount" type="number" className="input" required placeholder="-20 or 50" /></Field>
            <Field label="Date"><input name="date" type="date" className="input" defaultValue={today} /></Field>
          </div>
          <Field label="Reason"><input name="note" className="input" required placeholder="Helped move the couch" /></Field>
          <Submit>Save adjustment</Submit>
        </ActionForm>
      )}
    </div>
  );
}
