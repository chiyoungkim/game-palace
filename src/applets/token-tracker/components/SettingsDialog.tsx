"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { BUILTIN_COUNTERS, type CardSize } from "../model/types";
import { useFailedArtCount, artClient } from "../scryfall/client";
import type { Tracker } from "../store/tracker";
import { useConfirm, useToast } from "./feedback";
import { Modal } from "./Modal";
import { TokenForm } from "./TokenForm";

const SIZES: CardSize[] = ["small", "medium", "large"];

export function SettingsDialog({ store, onClose }: { store: StoreApi<Tracker>; onClose: () => void }) {
  const settings = useStore(store, (s) => s.settings);
  const templates = useStore(store, (s) => s.templates);
  const counterTypes = useStore(store, (s) => s.counterTypes);
  const failedArt = useFailedArtCount();
  const [editing, setEditing] = useState<string | null>(null);
  const [ct, setCt] = useState({ type: "", icon: "" });
  const [ctError, setCtError] = useState<string | null>(null);
  const toast = useToast();
  const confirm = useConfirm();
  const st = store.getState();
  const editTemplate = templates.find((t) => t.id === editing);

  return (
    <>
      <Modal title="Settings" onClose={onClose}>
        <div className="space-y-6">
          <section className="space-y-2">
            <h3 className="label">Stacking</h3>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-brand" checked={settings.autoStack} onChange={(e) => st.updateSettings({ autoStack: e.target.checked })} data-testid="set-autostack" />Group identical tokens into stacks</label>
            <label className="flex items-center gap-2 text-sm">Smallest stack
              <select className="input w-24" value={settings.minStackSize} onChange={(e) => st.updateSettings({ minStackSize: Number(e.target.value) })} disabled={!settings.autoStack} aria-label="Smallest stack">{[2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select>
            </label>
          </section>
          <section>
            <h3 className="label">Card size</h3>
            <div className="flex gap-2" role="radiogroup" aria-label="Card size">
              {SIZES.map((s) => <button key={s} type="button" role="radio" aria-checked={settings.cardSize === s} onClick={() => st.updateSettings({ cardSize: s })} className={`btn min-h-11 flex-1 capitalize ${settings.cardSize === s ? "btn-primary" : ""}`} data-testid={`size-${s}`}>{s}</button>)}
            </div>
          </section>
          <section>
            <h3 className="label">Saved tokens</h3>
            {templates.length === 0 && <p className="text-sm text-muted">None yet. Tick &ldquo;Save as preset&rdquo; when you make a custom token.</p>}
            <ul className="space-y-1.5">
              {templates.map((t) => (
                <li key={t.id} className="flex items-center gap-2 rounded-lg border border-line bg-card px-3 py-1" data-testid="template-row">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.name}{t.power !== null && <span className="ml-2 text-muted">{t.power}/{t.toughness}</span>}</span>
                  <button type="button" className="grid size-11 place-items-center rounded-full hover:bg-black/5" aria-label={`Edit ${t.name}`} onClick={() => setEditing(t.id)}><Pencil className="size-4" /></button>
                  <button type="button" className="grid size-11 place-items-center rounded-full text-danger hover:bg-danger/10" aria-label={`Delete ${t.name}`} onClick={async () => { if (await confirm({ title: `Delete "${t.name}"?`, confirm: "Delete", danger: true })) st.removeTemplate(t.id); }}><Trash2 className="size-4" /></button>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h3 className="label">Counter types</h3>
            <p className="mb-2 text-xs text-muted">Built in: {BUILTIN_COUNTERS.map((c) => c.type).join(", ")}.</p>
            <ul className="space-y-1.5">
              {counterTypes.map((c) => (
                <li key={c.type} className="flex items-center gap-2 rounded-lg border border-line bg-card px-3 py-1">
                  <span className="min-w-0 flex-1 truncate text-sm">{c.icon} {c.type}</span>
                  <button type="button" className="grid size-11 place-items-center rounded-full text-danger hover:bg-danger/10" aria-label={`Delete counter ${c.type}`} onClick={() => st.removeCounterType(c.type)}><Trash2 className="size-4" /></button>
                </li>
              ))}
            </ul>
            <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); const r = st.addCounterType({ type: ct.type, icon: ct.icon, color: "gray" }); if (r.ok) { setCt({ type: "", icon: "" }); setCtError(null); } else setCtError(r.error); }}>
              <input className="input w-16 text-center" placeholder="📍" aria-label="Counter icon" value={ct.icon} maxLength={4} onChange={(e) => setCt({ ...ct, icon: e.target.value })} />
              <input className="input min-w-0 flex-1" placeholder="New counter type" aria-label="Counter name" value={ct.type} maxLength={30} onChange={(e) => { setCt({ ...ct, type: e.target.value }); setCtError(null); }} data-testid="ct-name" />
              <button className="btn btn-primary min-h-11" type="submit" data-testid="ct-add">Add</button>
            </form>
            {ctError && <p role="alert" className="mt-1 text-sm text-danger">{ctError}</p>}
          </section>
          <section>
            <h3 className="label">Card art</h3>
            <p className="text-sm text-muted">Art comes from Scryfall, looked up by token name through Game Palace.</p>
            {failedArt > 0 && <button type="button" className="btn mt-2 min-h-11" onClick={() => { artClient().retryAllFailed(); toast.say("Trying again…"); }}>Art unavailable for {failedArt} — retry</button>}
          </section>
        </div>
      </Modal>
      {editTemplate && (
        <TokenForm title={`Edit ${editTemplate.name}`} initial={editTemplate} submitLabel="Save" onClose={() => setEditing(null)}
          onSubmit={(spec) => { const r = st.updateTemplate(editTemplate.id, spec); if (!r.ok) return r.error; setEditing(null); }} />
      )}
    </>
  );
}
