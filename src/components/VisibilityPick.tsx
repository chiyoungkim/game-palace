"use client";

import { Eye, EyeOff } from "lucide-react";
import { VISIBILITIES, VISIBILITY_LABEL } from "@/lib/brain-shared";
import type { GuideVisibility } from "@/lib/guide";

const TONE: Record<GuideVisibility, string> = {
  admins_only: "bg-plum/10 text-plum border-plum/25",
  staying_guests: "bg-amber/15 text-[#8a5f00] border-amber/40",
  everyone_signed_in: "bg-moss/10 text-moss border-moss/30",
};

/** Who can read a note, in the same words as the house guide: a small eye badge that is also the selector. */
export function VisibilityPick({ value, onChange, disabled, id, className = "" }: { value: GuideVisibility; onChange: (v: GuideVisibility) => void; disabled?: boolean; id?: string; className?: string }) {
  const Icon = value === "admins_only" ? EyeOff : Eye;
  return (
    <label className={`relative inline-flex min-h-8 items-center rounded-full border text-xs font-semibold ${TONE[value]} ${disabled ? "opacity-60" : ""} ${className}`} title="Who can see this note">
      <Icon size={14} aria-hidden className="pointer-events-none absolute left-2" />
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-label="Who can see this note"
        data-testid="visibility-select"
        onChange={(e) => onChange(e.target.value as GuideVisibility)}
        className="min-h-8 cursor-pointer appearance-none rounded-full bg-transparent py-1 pl-7 pr-6 text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
      >
        {VISIBILITIES.map((v) => <option key={v} value={v}>{VISIBILITY_LABEL[v]}</option>)}
      </select>
      <span aria-hidden className="pointer-events-none absolute right-2 text-[9px]">▾</span>
    </label>
  );
}
