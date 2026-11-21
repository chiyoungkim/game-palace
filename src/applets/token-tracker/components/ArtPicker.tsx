"use client";

import { RefreshCw, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { artClient, cleanTokenName, type ArtCard } from "../scryfall/client";
import { Modal } from "./Modal";

type Phase = "loading" | "ready" | "failed";

/** Pick card art for a token (Scryfall token search through the server) or clear it to go back to automatic art. */
export function ArtPicker({ name, current, onPick, onClose }: { name: string; current?: string; onPick: (url: string | undefined) => void; onClose: () => void }) {
  const [query, setQuery] = useState(cleanTokenName(name));
  const [cards, setCards] = useState<ArtCard[]>([]);
  const [phase, setPhase] = useState<Phase>("loading");
  const latest = useRef(0);

  const load = (q: string) => {
    const mine = ++latest.current;
    artClient().search(q, "token").then(
      (c) => { if (mine === latest.current) { setCards(c.filter((x) => x.art)); setPhase("ready"); } },
      () => { if (mine === latest.current) setPhase("failed"); },
    );
  };
  const run = (q: string) => { setPhase("loading"); load(q); };
  useEffect(() => { load(cleanTokenName(name)); return () => { latest.current++; }; }, [name]); // eslint-disable-line react-hooks/exhaustive-deps -- load only reads a ref and state setters

  return (
    <Modal title={`Art for ${name}`} onClose={onClose} wide>
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (query.trim()) run(query); }}>
        <input className="input min-w-0 flex-1" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search token art" aria-label="Search token art" maxLength={60} />
        <button className="btn btn-primary" type="submit"><Search className="size-4" />Search</button>
      </form>
      {phase === "loading" && <p className="py-8 text-center text-sm text-muted">Searching…</p>}
      {phase === "failed" && <div className="py-6 text-center"><p className="text-sm text-danger">Art unavailable right now.</p><button type="button" className="btn mt-2" onClick={() => run(query)}><RefreshCw className="size-4" />Retry</button></div>}
      {phase === "ready" && cards.length === 0 && <p className="py-8 text-center text-sm text-muted">No art found for that name. Try a different word.</p>}
      {phase === "ready" && cards.length > 0 && (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {cards.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onPick(c.art ?? undefined)} className={`block w-full overflow-hidden rounded-lg border-2 text-left ${c.art === current ? "border-brand" : "border-line"}`} data-testid="art-option">
                {/* eslint-disable-next-line @next/next/no-img-element -- remote card art */}
                <img src={c.art ?? ""} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" />
                <span className="block truncate px-2 py-1 text-xs font-medium">{c.name}</span>
                <span className="block truncate px-2 pb-1 text-[11px] text-muted">{c.setName}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex justify-end"><button type="button" className="btn" onClick={() => onPick(undefined)}>Use automatic art</button></div>
    </Modal>
  );
}
