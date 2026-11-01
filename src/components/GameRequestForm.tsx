"use client";

import { useState } from "react";
import { requestGame } from "@/app/actions/portal";
import { ActionForm, Submit } from "@/components/client";
import { Field } from "@/components/ui";

export function GameRequestForm({ gameId, stays, reserved }: { gameId: number; stays: { id: number; label: string }[]; reserved: string[] }) {
  const [kind, setKind] = useState<"suggest" | "reserve">("suggest");
  return (
    <ActionForm action={requestGame} resetOnSuccess className="mt-3 space-y-3" data-testid="game-request-form">
      <input type="hidden" name="gameId" value={gameId} />
      <input type="hidden" name="kind" value={kind} />
      <div className="flex gap-2" role="group" aria-label="Request type">
        <button type="button" className={`btn flex-1 ${kind === "suggest" ? "btn-primary" : ""}`} onClick={() => setKind("suggest")}>Suggest as an activity</button>
        <button type="button" className={`btn flex-1 ${kind === "reserve" ? "btn-primary" : ""}`} onClick={() => setKind("reserve")}>Reserve it</button>
      </div>
      {kind === "reserve" && (
        <>
          <Field label="For which day?"><input className="input" type="date" name="forDate" required /></Field>
          {reserved.length > 0 && <p className="text-xs text-muted" data-testid="reserved-dates">Already reserved: {reserved.join(", ")}</p>}
        </>
      )}
      {stays.length > 0 && (
        <Field label="Which of your stays? (optional)">
          <select className="input" name="stayId" defaultValue="">
            <option value="">Not tied to a stay</option>
            {stays.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </Field>
      )}
      <Field label="Note (optional)"><input className="input" name="note" maxLength={500} /></Field>
      <Submit pendingText="Sending…">{kind === "reserve" ? "Request reservation" : "Send suggestion"}</Submit>
    </ActionForm>
  );
}
