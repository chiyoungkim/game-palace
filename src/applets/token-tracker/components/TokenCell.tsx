"use client";

import { MoreHorizontal } from "lucide-react";
import { memo, type KeyboardEvent, type MouseEvent } from "react";
import type { TokenGroup } from "../model/grouping";
import type { CardSize } from "../model/types";
import { CARD_PX, TokenFace, TokenOverlay } from "./TokenFace";

interface Props {
  group: TokenGroup;
  size: CardSize;
  selected: boolean;
  onToggleSelect: (ids: string[]) => void;
  onTap: (id: string) => void;
  onOpenStack: (ids: string[]) => void;
  onManage: (id: string) => void;
}

/**
 * One tile on the table: the card (a single token, or a stack with a count badge) and a thin control strip underneath.
 * Tapped tiles turn the card sideways inside a box with swapped width/height, so a tapped card never overlaps its neighbours.
 */
const sameGroup = (a: TokenGroup, b: TokenGroup) => a.key === b.key && a.tokens.length === b.tokens.length && a.tokens.every((t, i) => t === b.tokens[i]);

export const TokenCell = memo(function TokenCell({ group, size, selected, onToggleSelect, onTap, onOpenStack, onManage }: Props) {
  const { w, h } = CARD_PX[size];
  const t = group.face;
  const stack = group.tokens.length > 1;
  const ids = group.tokens.map((x) => x.id);
  const boxW = t.isTapped ? h : w;
  const boxH = t.isTapped ? w : h;
  const act = () => (stack ? onOpenStack(ids) : onTap(t.id));
  const click = (e: MouseEvent) => { if ((e.target as HTMLElement).closest("[data-no-tap]")) return; act(); };
  const key = (e: KeyboardEvent) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); act(); } };
  const label = `${t.name}${stack ? `, stack of ${group.tokens.length}` : ""}, ${t.isTapped ? "tapped" : "untapped"}. ${stack ? "Open stack" : t.isTapped ? "Untap" : "Tap"}`;
  return (
    <div className="flex shrink-0 flex-col" style={{ width: boxW }} data-testid="token-cell" data-stack={stack ? group.tokens.length : undefined} data-tapped={t.isTapped}>
      <div role="button" tabIndex={0} aria-label={label} onClick={click} onKeyDown={key} className="relative cursor-pointer select-none rounded-[10px] outline-offset-2 focus-visible:outline-2 focus-visible:outline-brand" style={{ width: boxW, height: boxH, touchAction: "manipulation" }}>
        {stack && <span aria-hidden className="absolute rounded-[10px] border-2 border-walnut/40 bg-card" style={{ width: w, height: h, left: "50%", top: "50%", transform: `translate(calc(-50% + 5px), calc(-50% - 5px)) rotate(${t.isTapped ? 90 : 0}deg)` }} />}
        <div className="absolute transition-[transform,opacity] duration-200" style={{ width: w, height: h, left: "50%", top: "50%", transform: `translate(-50%, -50%) rotate(${t.isTapped ? 90 : 0}deg)`, opacity: t.isTapped ? 0.6 : 1, filter: t.isTapped ? "saturate(0.6)" : undefined }}>
          <TokenFace token={t} size={size} count={stack ? group.tokens.length : undefined} hideText={t.isTapped} />
        </div>
        {t.isTapped && <TokenOverlay token={t} size={size} />}
      </div>
      <div className={`mt-1 flex items-center ${t.isTapped ? "justify-center gap-8" : "justify-between"}`}>
        <button type="button" role="checkbox" aria-checked={selected} aria-label={`Select ${t.name}${stack ? " stack" : ""}`} title={`Select ${t.name}${stack ? " stack" : ""}`} onClick={() => onToggleSelect(ids)} className="flex size-11 items-center justify-start" data-testid="select">
          <span className={`grid size-6 place-items-center rounded-md border-2 text-xs font-black ${selected ? "border-brand bg-brand text-white" : "border-walnut/50 bg-card"}`}>{selected ? "✓" : ""}</span>
        </button>
        <button type="button" onClick={() => onManage(t.id)} aria-label={`More for ${t.name}`} className="flex size-11 items-center justify-end rounded-full pr-1 hover:bg-black/5" data-testid="manage"><MoreHorizontal className="size-5" /></button>
      </div>
    </div>
  );
}, (prev, next) => sameGroup(prev.group, next.group) && prev.size === next.size && prev.selected === next.selected
  && prev.onToggleSelect === next.onToggleSelect && prev.onTap === next.onTap && prev.onOpenStack === next.onOpenStack && prev.onManage === next.onManage);
