"use client";

import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addSavedTab, removeSavedTab } from "@/app/actions/brain";

/** "+ Save filter as tab" (when a search or tag filter is active) and "Remove this tab" for the open saved tab. */
export function SavedTabControls({ activeSavedId, activeSavedName, canSave, q, tags }: { activeSavedId: number | null; activeSavedName: string | null; canSave: boolean; q: string; tags: string[] }) {
  const router = useRouter();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () => {
    setErr(null);
    start(async () => {
      const r = await addSavedTab({ name, query: q, tags });
      if (!r.ok) { setErr(r.error); return; }
      setNaming(false); setName("");
      router.push("/brain");
    });
  };
  return (
    <>
      {canSave && !naming && <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-plum/40 px-3 py-1.5 text-sm font-medium text-plum hover:bg-plum/5" onClick={() => setNaming(true)} data-testid="save-tab"><Plus size={14} aria-hidden /> Save as tab</button>}
      {naming && (
        <form className="flex shrink-0 items-center gap-1" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input autoFocus className="input !min-h-9 !w-40 !py-1" placeholder="Tab name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-label="Tab name" data-testid="tab-name" />
          <button className="btn btn-primary btn-sm" disabled={pending || !name.trim()} data-testid="tab-name-save">Save</button>
          <button type="button" className="btn btn-sm" onClick={() => { setNaming(false); setErr(null); }}>Cancel</button>
          {err && <span role="alert" className="text-xs text-danger">{err}</span>}
        </form>
      )}
      {activeSavedId != null && (
        <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-full border border-danger/30 px-3 py-1.5 text-sm font-medium text-danger hover:bg-danger/10" disabled={pending} onClick={() => { if (window.confirm(`Remove the “${activeSavedName}” tab? Your notes are not deleted.`)) start(async () => { await removeSavedTab(activeSavedId); router.push("/brain"); }); }} data-testid="remove-tab"><X size={14} aria-hidden /> Remove tab</button>
      )}
    </>
  );
}
