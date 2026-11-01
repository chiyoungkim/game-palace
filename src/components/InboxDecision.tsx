"use client";

import { useActionState } from "react";
import type { ActionState } from "@/lib/forms";

interface Props {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  id: number;
  rooms?: { id: number; name: string; external: boolean }[];
  defaultRoomId?: number | null;
  elsewhere?: string | null;
  hasWarnings: boolean;
  approveValue: "approved" | "confirmed";
  approveLabel?: string;
  declineLabel?: string;
}

/** Approve / decline with an optional room and message. A warned approval needs the "Approve anyway" tick. */
export function InboxDecision({ action, id, rooms, defaultRoomId, elsewhere, hasWarnings, approveValue, approveLabel = "Approve", declineLabel = "Decline" }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="mt-3 space-y-2 border-t border-line pt-3" data-testid="decision-form">
      <input type="hidden" name="id" value={id} />
      {rooms && (
        <label className="block text-sm">
          <span className="label">Room</span>
          <select name="roomId" className="input" defaultValue={defaultRoomId ?? ""} data-testid="room-select">
            <option value="">{elsewhere ? `Create “${elsewhere}” as an external place` : "Choose a room…"}</option>
            <optgroup label="House rooms">
              {rooms.filter((r) => !r.external).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </optgroup>
            {rooms.some((r) => r.external) && (
              <optgroup label="Elsewhere">
                {rooms.filter((r) => r.external).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </optgroup>
            )}
          </select>
        </label>
      )}
      <input className="input" name="message" placeholder="Message to the guest (optional)" maxLength={1000} aria-label="Message to the guest" />
      {hasWarnings && (
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" name="override" className="size-4 accent-brand" /> Approve anyway despite the warnings
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <button name="decision" value={approveValue} className="btn btn-primary" disabled={pending} data-testid="approve">{approveLabel}</button>
        <button name="decision" value={approveValue === "confirmed" ? "declined" : "declined"} className="btn btn-danger" disabled={pending} data-testid="decline">{declineLabel}</button>
      </div>
      {state?.error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{state.error}</p>}
      {state?.ok && state.message && <p role="status" className="rounded-lg border border-moss/30 bg-moss/10 px-3 py-2 text-sm text-moss">{state.message}</p>}
    </form>
  );
}
