"use client";

import { useActionState, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/lib/forms";

export function Submit({ children, className = "btn btn-primary", pendingText }: { children: ReactNode; className?: string; pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? (pendingText ?? "Working…") : children}
    </button>
  );
}

/** Form that calls a server action returning ActionState and shows its error / success message. */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess,
  onSuccess,
  ...rest
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  /** Called once after the action reports ok (client callers only). */
  onSuccess?: () => void;
} & Omit<ComponentProps<"form">, "action">) {
  const [state, formAction] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && resetOnSuccess) ref.current?.reset();
    if (state?.ok) onSuccess?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <form ref={ref} action={formAction} className={className} {...rest}>
      {children}
      {state?.error && (
        <p role="alert" className="mt-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {state.error}
        </p>
      )}
      {state?.ok && state.message && (
        <p role="status" className="mt-3 rounded-lg border border-moss/30 bg-moss/10 px-3 py-2 text-sm text-moss">
          {state.message}
        </p>
      )}
    </form>
  );
}

/** Submit button that asks for confirmation first. */
export function ConfirmButton({ children, message, className = "btn btn-danger btn-sm" }: { children: ReactNode; message: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={className}
      disabled={pending}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}

/** Fills game form fields from the BoardGameGeek lookup API route. */
export function BggLookup() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<
    { bggId: number; name: string; minPlayers?: number; maxPlayers?: number; playTimeMinutes?: number; imageUrl?: string; description?: string; complexity?: number; isExpansion?: boolean; baseBggIds?: number[]; bases?: { id: number; name: string }[]; year?: number; thumbnailUrl?: string; alsoKnownAs?: string }[]
  >([]);
  const [msg, setMsg] = useState("");
  async function search() {
    if (!q.trim()) return;
    setResults([]);
    setMsg("Searching BoardGameGeek… this can take a few seconds.");
    try {
      const res = await fetch(`/api/bgg?q=${encodeURIComponent(q)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Lookup failed");
      setResults(json.results);
      setMsg(json.results.length ? "" : "No matches.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Lookup failed");
    }
  }
  function fill(r: (typeof results)[number]) {
    const set = (name: string, v: string | number | undefined) => {
      const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);
      if (el && v != null) el.value = String(v);
    };
    set("name", r.name);
    set("minPlayers", r.minPlayers);
    set("maxPlayers", r.maxPlayers);
    set("playTimeMinutes", r.playTimeMinutes);
    set("imageUrl", r.imageUrl);
    set("description", r.description);
    set("complexity", r.complexity);
    set("bggId", r.bggId);
    const exp = document.querySelector<HTMLInputElement>('input[name="isExpansion"]');
    if (exp) exp.checked = !!r.isExpansion;
    window.dispatchEvent(new CustomEvent("gp:bgg-pick", { detail: { isExpansion: !!r.isExpansion, baseBggIds: r.baseBggIds ?? [], bases: r.bases ?? [] } }));
    setResults([]);
  }
  return (
    <div className="rounded-lg border border-dashed border-line p-3">
      <label className="label">Find on BoardGameGeek</label>
      <div className="flex gap-2">
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Game title" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }} />
        <button type="button" className="btn" onClick={() => void search()}>Search</button>
      </div>
      {msg && <p className="mt-2 text-xs text-muted">{msg}</p>}
      <p className="mt-1 text-xs text-muted">Tip: paste a BoardGameGeek link (or the number in it) for an exact match.</p>
      <ul className="mt-2 space-y-1" data-testid="bgg-results">
        {results.map((r) => (
          <li key={r.bggId}>
            <button type="button" className="btn flex w-full items-center justify-start gap-3 py-1.5 text-left" onClick={() => fill(r)} data-testid="bgg-result">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {r.thumbnailUrl ? <img src={r.thumbnailUrl} alt="" className="h-12 w-12 shrink-0 rounded object-cover" loading="lazy" /> : <span className="h-12 w-12 shrink-0 rounded bg-muted/15" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{r.name}{r.year ? <span className="font-normal text-muted"> ({r.year})</span> : null}</span>
                <span className="block text-xs text-muted">
                  {r.isExpansion ? <span className="mr-1 rounded bg-plum/15 px-1.5 font-semibold text-plum" data-testid="bgg-expansion-tag">Expansion</span> : <span className="mr-1 rounded bg-moss/15 px-1.5 font-semibold text-moss">Base game</span>}
                  {[r.minPlayers ? `${r.minPlayers}-${r.maxPlayers ?? r.minPlayers}p` : null, r.playTimeMinutes ? `${r.playTimeMinutes} min` : null].filter(Boolean).join(" · ")}
                  {r.alsoKnownAs ? <span className="block">Also known as: {r.alsoKnownAs}</span> : null}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
