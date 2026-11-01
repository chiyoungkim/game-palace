"use client";

import { useActionState } from "react";
import { applyExpansionLinks, linkExpansionsFromBgg } from "@/app/actions/expansions";
import { Submit } from "@/components/client";

export interface Suggestion {
  gameId: number;
  gameName: string;
  parentId: number;
  parentName: string;
  reason: string;
}

export function ExpansionLinker({ suggestions, hasToken }: { suggestions: Suggestion[]; hasToken: boolean }) {
  const [state, action] = useActionState(applyExpansionLinks, null);
  const [bgg, bggAction] = useActionState(async () => linkExpansionsFromBgg(), null);
  return (
    <div className="space-y-6">
      <section className="card p-4">
        <h2 className="text-lg font-semibold text-walnut">From BoardGameGeek</h2>
        <p className="mt-1 text-sm text-muted">Exact links using BGG&apos;s own expansion data. Needs <code>BGG_API_TOKEN</code> and games with a BGG id.</p>
        <form action={bggAction} className="mt-3">
          <Submit className="btn" pendingText="Asking BGG…">{hasToken ? "Link using BGG" : "Link using BGG (token not set)"}</Submit>
          {bgg?.error && <p role="alert" className="mt-2 text-sm text-danger">{bgg.error}</p>}
          {bgg?.ok && <p role="status" className="mt-2 text-sm text-moss">{bgg.message}</p>}
        </form>
      </section>
      <section className="card p-4">
        <h2 className="text-lg font-semibold text-walnut">From names</h2>
        <p className="mt-1 text-sm text-muted">“Wingspan: European Expansion”, “Base – Expansion” and “Base Expansion” patterns. Untick anything that isn&apos;t right.</p>
        {suggestions.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No suggestions. Everything that looks like an expansion is already linked.</p>
        ) : (
          <form action={action} className="mt-3 space-y-3" data-testid="suggestions">
            <ul className="divide-y divide-line rounded-lg border border-line">
              {suggestions.map((s) => (
                <li key={s.gameId} className="flex items-start gap-3 p-3">
                  <input type="checkbox" name="link" value={`${s.gameId}:${s.parentId}`} defaultChecked className="mt-1 size-5 accent-brand" aria-label={`Link ${s.gameName} to ${s.parentName}`} />
                  <div className="text-sm">
                    <p className="font-medium">{s.gameName}</p>
                    <p className="text-muted">expansion of <b>{s.parentName}</b> · {s.reason}</p>
                  </div>
                </li>
              ))}
            </ul>
            <Submit pendingText="Linking…">Link ticked</Submit>
            {state?.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
            {state?.ok && <p role="status" className="text-sm text-moss">{state.message}</p>}
          </form>
        )}
      </section>
    </div>
  );
}
