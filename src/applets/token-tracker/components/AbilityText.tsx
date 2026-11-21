import { Fragment } from "react";

const SYMBOL = /\{([^}]{1,4})\}/g;
const TONE: Record<string, string> = { W: "bg-[#f8f1d4] text-[#5b4a1e]", U: "bg-[#b9d7ee] text-[#123a5e]", B: "bg-[#c9bfb8] text-[#1c1512]", R: "bg-[#f2b8a2] text-[#6b1d0b]", G: "bg-[#b7d8b0] text-[#16401a]" };

/** Oracle text with {T}, {W}, {2} etc. drawn as small round symbols (no external icon font). */
export function AbilityText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(SYMBOL)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const sym = m[1].toUpperCase();
    parts.push(<span key={m.index} className={`mx-0.5 inline-grid size-[1.25em] place-items-center rounded-full text-[0.7em] font-bold leading-none ${TONE[sym] ?? "bg-[#d8cfc0] text-ink"}`} title={`{${sym}}`}>{sym}</span>);
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts.map((p, i) => <Fragment key={i}>{p}</Fragment>)}</>;
}
