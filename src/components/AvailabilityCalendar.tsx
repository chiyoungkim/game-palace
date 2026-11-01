"use client";

import Link from "next/link";
import { useState } from "react";

type Status = "open" | "limited" | "full" | "hosts_away" | "not_hosting";

const LABEL: Record<Status, string> = { open: "Open", limited: "Limited", full: "Full", hosts_away: "Hosts away", not_hosting: "Not hosting" };
const TONE: Record<Status, string> = {
  open: "bg-moss/15 text-moss border-moss/40",
  limited: "bg-amber/20 text-[#7a5200] border-amber/50",
  full: "bg-danger/15 text-danger border-danger/40",
  hosts_away: "bg-muted/20 text-muted border-muted/40",
  not_hosting: "bg-plum/15 text-plum border-plum/40",
};
const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

const shiftDay = (key: string, n: number) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/**
 * Month grid of house availability. Tap a start day, then an end day: you get a "Request these dates" link.
 * Data is already privacy-filtered by the server (`staying` holds first names of public stays only).
 */
export function AvailabilityCalendar({ monthLabel, prevHref, nextHref, days, staying, today }: { monthLabel: string; prevHref: string; nextHref: string; days: Record<string, Status>; staying: Record<string, string[]>; today: string }) {
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  const keys = Object.keys(days).sort();
  const lead = keys.length ? new Date(`${keys[0]}T00:00:00Z`).getUTCDay() : 0;
  const lo = a && b ? (a < b ? a : b) : a;
  const hi = a && b ? (a < b ? b : a) : a;
  const inRange = (k: string) => lo != null && hi != null && k >= lo && k <= hi;
  const pick = (k: string) => {
    if (k < today) return;
    if (!a || (a && b)) {
      setA(k);
      setB(null);
    } else setB(k);
  };
  const range = lo && hi ? { arrive: lo, depart: shiftDay(hi, 1) } : null;
  const nights = lo && hi ? Math.round((Date.parse(hi) - Date.parse(lo)) / 86400_000) + 1 : 0;
  const blocked = lo && hi ? keys.filter((k) => inRange(k) && (days[k] === "full" || days[k] === "not_hosting")).length : 0;
  const detail = hi ?? lo;
  return (
    <div data-testid="availability">
      <div className="mb-3 flex items-center justify-between">
        <Link className="btn btn-sm" href={prevHref} aria-label="Previous month">←</Link>
        <h2 className="text-lg font-semibold text-walnut" data-testid="month-label">{monthLabel}</h2>
        <Link className="btn btn-sm" href={nextHref} aria-label="Next month">→</Link>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted">{WEEKDAYS.map((w, i) => <div key={i}>{w}</div>)}</div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {Array.from({ length: lead }).map((_, i) => <div key={`l${i}`} />)}
        {keys.map((k) => {
          const st = days[k];
          const past = k < today;
          const sel = inRange(k);
          return (
            <button
              key={k}
              type="button"
              disabled={past}
              onClick={() => pick(k)}
              data-day={k}
              data-status={st}
              aria-label={`${k}: ${LABEL[st]}`}
              aria-pressed={sel}
              className={`flex aspect-square min-h-11 flex-col items-center justify-center rounded-lg border text-sm font-medium ${past ? "opacity-40" : ""} ${TONE[st]} ${sel ? "ring-2 ring-brand ring-offset-1" : ""}`}
            >
              <span>{Number(k.slice(8))}</span>
              {(staying[k]?.length ?? 0) > 0 && <span aria-hidden className="text-[10px] leading-none">●{staying[k].length > 1 ? staying[k].length : ""}</span>}
            </button>
          );
        })}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="Legend">
        {(Object.keys(LABEL) as Status[]).map((s) => <li key={s} className="flex items-center gap-1"><span className={`inline-block size-3 rounded border ${TONE[s]}`} />{LABEL[s]}</li>)}
        <li>● someone is visiting</li>
      </ul>
      {detail && (
        <div className="card mt-4 p-3 text-sm" aria-live="polite" data-testid="day-detail">
          <p className="font-semibold text-walnut">{detail} · {LABEL[days[detail]]}</p>
          <p className="text-muted">{(staying[detail] ?? []).length ? `Visiting: ${staying[detail].join(", ")}` : "Nobody listed as visiting."}</p>
        </div>
      )}
      <div className="mt-3">
        {range ? (
          <div className="card flex flex-wrap items-center justify-between gap-2 p-3">
            <span className="text-sm">{lo} → {hi} · {nights} night{nights === 1 ? "" : "s"}{blocked > 0 && <span className="ml-1 text-danger">({blocked} day{blocked === 1 ? "" : "s"} not available)</span>}</span>
            <Link className="btn btn-primary" data-testid="request-range" href={`/request?arrive=${range.arrive}&depart=${range.depart}`}>Request these dates</Link>
          </div>
        ) : (
          <p className="text-sm text-muted">{a ? "Now tap the last night of your stay." : "Tap a first night, then a last night, to start a request."}</p>
        )}
      </div>
    </div>
  );
}
