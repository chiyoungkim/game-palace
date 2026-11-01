"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { getBggRefreshStatus, refreshFromBgg, type RunView } from "@/app/actions/bgg-refresh";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function BggRefreshPanel({ initial, syncCount, canRun }: { initial: RunView | null; syncCount: number; canRun: boolean }) {
  const [run, setRun] = useState<RunView | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = run?.status === "running";

  useEffect(() => {
    if (!running) return;
    let alive = true;
    const tick = async () => {
      try {
        const r = await getBggRefreshStatus();
        if (!alive) return;
        setRun(r);
        if (r?.status === "running") timer.current = setTimeout(tick, 1500);
      } catch {
        if (alive) timer.current = setTimeout(tick, 3000);
      }
    };
    timer.current = setTimeout(tick, 1200);
    return () => {
      alive = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [running]);

  const begin = () =>
    start(async () => {
      setError(null);
      const res = await refreshFromBgg();
      if (res?.error) return setError(res.error);
      setRun(await getBggRefreshStatus());
    });

  if (!canRun && !run) return null;
  const diffs = run?.summary?.games ?? [];
  return (
    <section className="card mb-4 p-3 sm:p-4" aria-label="Refresh from BoardGameGeek" data-testid="bgg-refresh">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-walnut">BoardGameGeek refresh</h2>
          <p className="text-xs text-muted">
            Updates {syncCount} synced game{syncCount === 1 ? "" : "s"} from BoardGameGeek. Fields you edited by hand (🔒) are never overwritten.
          </p>
        </div>
        {canRun && (
          <button type="button" className="btn" onClick={begin} disabled={pending || running} data-testid="bgg-refresh-btn">
            {running ? "Refreshing…" : "Refresh from BGG"}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      {running && run && (
        <div className="mt-3" role="status" aria-live="polite">
          <progress className="h-2 w-full accent-brand" max={Math.max(1, run.totalGames)} value={run.processedGames} aria-label="Refresh progress" />
          <p className="mt-1 text-xs text-muted" data-testid="bgg-progress">{run.text}</p>
        </div>
      )}
      {run && !running && (
        <div className="mt-3 text-sm" data-testid="bgg-last-run">
          <p className={run.status === "done" ? "text-moss" : run.status === "running" ? "" : "text-danger"} role="status">
            <strong>{run.text}</strong>
            <span className="ml-2 text-xs text-muted">
              {run.trigger === "weekly" ? "weekly run" : "manual run"} · {run.finishedAt ? when(run.finishedAt) : when(run.startedAt)}
            </span>
          </p>
          {diffs.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs font-semibold text-walnut">What changed ({diffs.length} game{diffs.length === 1 ? "" : "s"})</summary>
              <ul className="mt-2 space-y-2 text-xs" data-testid="bgg-diffs">
                {diffs.map((g) => (
                  <li key={g.id}>
                    <a className="link font-semibold" href={`/library?game=${g.id}`}>{g.name}</a>
                    <ul className="ml-4 list-disc">
                      {g.changes.map((c) => (
                        <li key={c.field}>
                          {c.label}: <span className="text-muted line-through">{c.from}</span> → <span>{c.to}</span>
                        </li>
                      ))}
                      {g.skippedLocked.map((c) => (
                        <li key={c.field} className="text-muted">🔒 {c.label}: kept your value</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
              {run.summary?.truncated && <p className="mt-1 text-xs text-muted">The list is capped; more games changed than shown.</p>}
            </details>
          )}
        </div>
      )}
    </section>
  );
}
