"use client";

import { Check, Hourglass, RefreshCw, Skull } from "lucide-react";
import { cleanTokenName, useArt } from "../scryfall/client";
import { currentPower, currentToughness, isCreature, isDying, isModified } from "../model/stats";
import { BUILTIN_COUNTERS, type CardSize, type Color, type Token } from "../model/types";

export const CARD_PX: Record<CardSize, { w: number; h: number }> = { small: { w: 96, h: 134 }, medium: { w: 120, h: 168 }, large: { w: 148, h: 207 } };

const BG: Record<Color, string> = { W: "#f6efd9", U: "#cfe3f2", B: "#d4cbc4", R: "#f4cdbd", G: "#cfe4c8", C: "#e6e0d6" };
export function frameStyle(colors: Color[]): React.CSSProperties {
  if (colors.length === 0) return { background: BG.C };
  if (colors.length === 1) return { background: BG[colors[0]] };
  return { background: `linear-gradient(135deg, ${colors.map((c) => BG[c]).join(", ")})` };
}
/** Stronger colours for the art placeholder (the frame uses paler ones). */
const ART_BG: Record<Color, string> = { W: "#efe4b8", U: "#6fa8d6", B: "#6f6660", R: "#dd6a4c", G: "#69a85a", C: "#b9b2a6" };
const GOLD = "linear-gradient(135deg, #e8c14a, #b8861b)";
export function placeholderStyle(token: Pick<Token, "name" | "colors">): React.CSSProperties {
  const n = cleanTokenName(token.name).toLowerCase();
  if (n === "treasure") return { background: GOLD };
  if (n === "food") return { background: "linear-gradient(135deg, #b98b5a, #7d5a34)" };
  const c = token.colors;
  if (c.length === 0) return { background: ART_BG.C };
  if (c.length === 1) return { background: ART_BG[c[0]] };
  return { background: `linear-gradient(135deg, ${c.map((x) => ART_BG[x]).join(", ")})` };
}
export function glyphFor(name: string): string {
  const n = cleanTokenName(name).toLowerCase();
  if (n === "treasure") return "💰";
  if (n === "food") return "🍖";
  return (cleanTokenName(name).match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();
}
const counterIcon = (t: string, icon?: string) => icon || BUILTIN_COUNTERS.find((c) => c.type === t)?.icon || "📍";

/**
 * The upright card. Name on top, art in the middle, current power/toughness bottom right (base P/T only when it has changed),
 * counters bottom left. Tapping is shown by turning the card sideways and dimming it, plus a TAPPED tag so it reads at a glance.
 */
export function TokenFace({ token, size, count, art: artOverride, hideText }: { token: Token; size: CardSize; count?: number; art?: string; hideText?: boolean }) {
  const art = useArt(token.name, artOverride ?? token.imageUrl);
  const dying = isDying(token);
  const creature = isCreature(token);
  const modified = isModified(token);
  const extra = token.counters.slice(0, 3);
  return (
    <div className={`relative flex size-full flex-col overflow-hidden rounded-[10px] border-2 text-ink shadow-md ${dying ? "border-danger" : token.hasSummoningSickness && !token.isTapped ? "border-dashed border-amber" : "border-walnut/70"}`} style={frameStyle(token.colors)}>
      <div className={`px-1.5 pt-1 ${size === "small" ? "text-[10px]" : "text-xs"} font-bold leading-tight`} style={{ minHeight: "2.4em" }}>
        <span className={`line-clamp-2 break-words ${hideText ? "invisible" : ""}`} title={token.name}>{token.name}</span>
      </div>
      <div className="relative mx-1 min-h-0 flex-1 overflow-hidden rounded bg-black/10">
        {art.url ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote card art, sized by the card
          <img src={art.url} alt="" loading="lazy" draggable={false} className="size-full object-cover" />
        ) : (
          <div className="relative grid size-full place-items-center" style={placeholderStyle(token)} data-testid="art-placeholder">
            <span aria-hidden className={`font-display font-black text-white/85 drop-shadow ${size === "small" ? "text-4xl" : "text-5xl"}`}>{glyphFor(token.name)}</span>
            {art.status === "failed" && (
              <button type="button" data-no-tap onClick={(e) => { e.stopPropagation(); art.retry(); }} className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-black/45 px-1 py-0.5 text-[10px] leading-tight text-white" data-testid="art-retry">
                <RefreshCw className="size-3 shrink-0" aria-hidden /><span>Art unavailable — retry</span>
              </button>
            )}
          </div>
        )}
        {token.attachments.length > 0 && <span className="absolute bottom-1 left-1 rounded bg-walnut/85 px-1 text-[10px] font-bold text-white" title={token.attachments.map((a) => a.name).join(", ")}>+{token.attachments.length} attached</span>}
        {token.isTapped && <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 bg-walnut/80 py-0.5 text-center text-[10px] font-bold uppercase tracking-wider text-white" data-testid="tapped-tag">Tapped</span>}
        {token.hasSummoningSickness && !token.isTapped && <Hourglass className="absolute right-1 top-1 size-4 text-walnut drop-shadow" aria-label="Summoning sick" />}
        {dying && <Skull className="absolute right-1 top-1 size-5 text-danger drop-shadow" aria-label="Will die" />}
      </div>
      <div className="flex items-end justify-between gap-1 px-1.5 pb-1 pt-1">
        <div className="flex min-w-0 flex-wrap gap-0.5">
          {extra.map((c) => <span key={c.type} className="rounded bg-white/70 px-1 text-[10px] font-bold" title={`${c.count} ${c.type}`}>{counterIcon(c.type, c.icon)}{c.count}</span>)}
          {token.counters.length > extra.length && <span className="rounded bg-white/70 px-1 text-[10px] font-bold">+{token.counters.length - extra.length}</span>}
          {token.hasHaste && <span className="rounded bg-white/70 px-1 text-[10px] font-bold" title="Haste">⚡</span>}
        </div>
        {creature && (
          <div className={`flex shrink-0 flex-col items-end leading-none ${hideText ? "invisible" : ""}`}>
            {modified && <span className="text-[9px] text-muted line-through" title="Base power and toughness">{token.power}/{token.toughness}</span>}
            <span className={`rounded-md px-1.5 py-0.5 ${size === "small" ? "text-sm" : "text-base"} font-black ${dying ? "bg-danger text-white" : modified ? (token.net > 0 ? "bg-moss text-white" : "bg-danger text-white") : "bg-walnut text-white"}`} data-testid={hideText ? undefined : "pt"}>{currentPower(token)}/{currentToughness(token)}</span>
          </div>
        )}
      </div>
      {count !== undefined && count > 1 && <span className="absolute right-1 top-1 grid min-w-7 place-items-center rounded-full bg-brand px-1.5 py-0.5 text-xs font-black text-white shadow" data-testid="stack-count">×{count}</span>}
    </div>
  );
}

export const CheckMark = () => <Check className="size-4" aria-hidden />;

/** Name and power/toughness drawn upright over a turned (tapped) card so they stay readable. Same box as the tapped tile. */
export function TokenOverlay({ token, size }: { token: Token; size: CardSize }) {
  const creature = isCreature(token);
  const dying = isDying(token);
  const modified = isModified(token);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-10">
      <span className={`absolute left-1 top-1 max-w-[70%] truncate rounded-md bg-white/85 px-1.5 py-0.5 font-bold text-ink shadow ${size === "small" ? "text-[10px]" : "text-xs"}`}>{token.name}</span>
      {creature && <span className={`absolute bottom-1 right-1 rounded-md px-1.5 py-0.5 ${size === "small" ? "text-sm" : "text-base"} font-black text-white ${dying ? "bg-danger" : modified ? (token.net > 0 ? "bg-moss" : "bg-danger") : "bg-walnut"}`} data-testid="pt">{currentPower(token)}/{currentToughness(token)}</span>}
    </div>
  );
}
