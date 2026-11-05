"use client";

import { setStayGuests } from "@/app/actions/stays";
import { ActionForm, Submit } from "@/components/client";
import { GuestPicker, type PickMember } from "@/components/GuestPicker";

/** Admin: see and edit the final list of people on a stay (inbox card / stay page). */
export function StayGuestsEditor({ stayId, members, userIds, names, primaryId }: { stayId: number; members: PickMember[]; userIds: number[]; names: string[]; primaryId: number }) {
  return (
    <details className="mt-2 rounded-lg border border-line p-2" data-testid="stay-guests-editor">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand">Edit who is coming ({userIds.length + names.length})</summary>
      <ActionForm action={setStayGuests} className="mt-2 space-y-2">
        <input type="hidden" name="id" value={stayId} />
        <div className="grid"><GuestPicker members={members} initialUserIds={userIds} initialNames={names} primaryId={primaryId} label="Who is coming" /></div>
        <Submit className="btn btn-sm btn-primary">Save people</Submit>
      </ActionForm>
    </details>
  );
}
