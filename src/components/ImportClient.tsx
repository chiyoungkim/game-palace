"use client";

import { useActionState, useState } from "react";
import { importBggRows, importGameNames, previewBggCsv, type PreviewRow } from "@/app/actions/import";
import { Submit } from "@/components/client";

function Msg({ state }: { state: { error?: string; ok?: boolean; message?: string } | null }) {
  if (state?.error) return <p role="alert" className="mt-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{state.error}</p>;
  if (state?.ok && state.message) return <p role="status" className="mt-3 rounded-lg border border-moss/30 bg-moss/10 px-3 py-2 text-sm text-moss">{state.message}</p>;
  return null;
}

function CsvImport() {
  const [preview, previewAction] = useActionState(previewBggCsv, null);
  const [done, importAction] = useActionState(importBggRows, null);
  const rows = ((preview?.data as { rows?: PreviewRow[] } | undefined)?.rows ?? []) as PreviewRow[];
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const isOn = (i: number, r: PreviewRow) => checked[i] ?? !r.duplicate;
  const [link, setLink] = useState<Record<number, boolean>>({});
  const linkOn = (i: number, r: PreviewRow) => !!r.parent && (link[i] ?? r.parent.exact);
  return (
    <div className="space-y-4">
      <form action={previewAction} className="space-y-3">
        <div>
          <label className="label" htmlFor="csv">BoardGameGeek collection CSV</label>
          <input id="csv" type="file" name="file" accept=".csv,text/csv" className="input" required />
          <p className="mt-1 text-xs text-muted">On BoardGameGeek open your collection, choose “Export collection” (CSV). No API token needed.</p>
        </div>
        <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" name="includeUnowned" className="size-4 accent-brand" /> Include games I don&apos;t own (wishlist, previously owned…)</label>
        <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" name="includeExpansions" defaultChecked className="size-4 accent-brand" /> Include expansions (stacked behind their base game)</label>
        <Submit pendingText="Reading…">Preview</Submit>
        <Msg state={preview?.error ? preview : null} />
      </form>

      {rows.length > 0 && (
        <form action={importAction} className="space-y-3" data-testid="csv-preview">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">
            Preview · {rows.length} game{rows.length === 1 ? "" : "s"} · {rows.filter((r) => r.duplicate).length} already in the library
          </h3>
          <div className="max-h-96 overflow-auto rounded-lg border border-line">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-[#f3eadb] text-left text-xs uppercase text-muted">
                <tr><th className="p-2">Add</th><th className="p-2">Name</th><th className="p-2">Players</th><th className="p-2">Time</th><th className="p-2">Weight</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r, i) => (
                  <tr key={i} className={r.duplicate ? "opacity-60" : ""}>
                    <td className="p-2">
                      <input type="checkbox" className="size-4 accent-brand" aria-label={`Import ${r.name}`} checked={isOn(i, r)} onChange={(e) => setChecked((c) => ({ ...c, [i]: e.target.checked }))} />
                      {isOn(i, r) && (
                        <input type="hidden" name="row" value={JSON.stringify({ bggId: r.bggId, name: r.name, minPlayers: r.minPlayers, maxPlayers: r.maxPlayers, playTimeMinutes: r.playTimeMinutes, complexity: r.complexity, expansion: r.expansion, parentBggId: linkOn(i, r) ? r.parent?.bggId ?? null : null, parentName: linkOn(i, r) ? r.parent?.name ?? null : null })} />
                      )}
                    </td>
                    <td className="p-2 font-medium">{r.name}{r.duplicate && <span className="badge ml-2 bg-muted/20 text-muted">duplicate</span>}{r.expansion && <span className="badge ml-2 bg-plum/15 text-plum">expansion</span>}
                      {r.parent && (
                        <label className="mt-1 flex items-center gap-1.5 text-xs font-normal text-muted" data-testid="parent-suggestion">
                          <input type="checkbox" className="size-4 accent-brand" checked={linkOn(i, r)} onChange={(e) => setLink((c) => ({ ...c, [i]: e.target.checked }))} />
                          Stack behind <b>{r.parent.name}</b> {r.parent.exact ? "(exact, from BGG)" : "(name match: please confirm)"}
                        </label>
                      )}
                    </td>
                    <td className="p-2">{r.minPlayers ? `${r.minPlayers}${r.maxPlayers && r.maxPlayers !== r.minPlayers ? `-${r.maxPlayers}` : ""}` : "—"}</td>
                    <td className="p-2">{r.playTimeMinutes ? `${r.playTimeMinutes} min` : "—"}</td>
                    <td className="p-2">{r.complexity ? `${(Math.round(r.complexity * 10) / 10).toFixed(1)}/5` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Submit pendingText="Importing…">Import ticked games</Submit>
          <Msg state={done} />
        </form>
      )}
    </div>
  );
}

function NamesImport() {
  const [state, action] = useActionState(importGameNames, null);
  return (
    <form action={action} className="space-y-3">
      <div>
        <label className="label" htmlFor="names">Game names, one per line</label>
        <textarea id="names" name="names" rows={8} className="input" placeholder={"Wingspan\nCatan\nCodenames"} />
      </div>
      <Submit>Add games</Submit>
      <Msg state={state} />
    </form>
  );
}

export function ImportClient() {
  const [tab, setTab] = useState<"csv" | "names">("csv");
  return (
    <div className="card p-4 sm:p-6">
      <div className="mb-4 flex gap-2" role="tablist">
        <button role="tab" aria-selected={tab === "csv"} className={`btn btn-sm ${tab === "csv" ? "btn-primary" : ""}`} onClick={() => setTab("csv")}>BGG collection CSV</button>
        <button role="tab" aria-selected={tab === "names"} className={`btn btn-sm ${tab === "names" ? "btn-primary" : ""}`} onClick={() => setTab("names")}>Paste a list of names</button>
      </div>
      {tab === "csv" ? <CsvImport /> : <NamesImport />}
    </div>
  );
}
