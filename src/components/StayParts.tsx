"use client";

import { useState } from "react";
import { addComment, requestChange } from "@/app/actions/portal";
import { ActionForm, Submit } from "@/components/client";
import { Field } from "@/components/ui";

export interface ThreadItem {
  id: number;
  author: string;
  mine: boolean;
  fromHost: boolean;
  body: string;
  when: string;
}

export function CommentThread({ subjectType, subjectId, items, title = "Messages" }: { subjectType: "stay" | "change" | "game" | "event"; subjectId: number; items: ThreadItem[]; title?: string }) {
  return (
    <section aria-label={title} data-testid="thread" className="space-y-3">
      <h3 className="text-base font-semibold text-walnut">{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted">No messages yet. Ask the hosts anything about this request.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((c) => (
            <li key={c.id} className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm ${c.mine ? "ml-auto bg-brand/10" : "bg-[#f3eadb]"}`} data-testid="comment">
              <p className="text-xs text-muted">{c.mine ? "You" : c.author}{c.fromHost && !c.mine ? " (host)" : ""} · {c.when}</p>
              <p className="whitespace-pre-wrap">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
      <ActionForm action={addComment} resetOnSuccess className="flex gap-2">
        <input type="hidden" name="subjectType" value={subjectType} />
        <input type="hidden" name="subjectId" value={subjectId} />
        <input className="input" name="body" placeholder="Write a message…" maxLength={1000} required aria-label="Message" />
        <Submit className="btn btn-primary" pendingText="…">Send</Submit>
      </ActionForm>
    </section>
  );
}

export function ChangeForm({ stayId, arriveAt, departAt, rooms, canChooseRoom }: { stayId: number; arriveAt: string; departAt: string; rooms: { id: number; name: string }[]; canChooseRoom: boolean }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"change" | "cancel">("change");
  if (!open) return <button type="button" className="btn" onClick={() => setOpen(true)} data-testid="open-change">Request a change</button>;
  return (
    <ActionForm action={requestChange} className="card space-y-3 p-4" data-testid="change-form">
      <input type="hidden" name="stayId" value={stayId} />
      <div className="flex gap-2" role="group" aria-label="Kind of change">
        <button type="button" className={`btn flex-1 ${mode === "change" ? "btn-primary" : ""}`} onClick={() => setMode("change")}>Change dates or room</button>
        <button type="button" className={`btn flex-1 ${mode === "cancel" ? "btn-primary" : ""}`} onClick={() => setMode("cancel")}>Cancel my stay</button>
      </div>
      <input type="hidden" name="mode" value={mode} />
      {mode === "change" && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="New arrival"><input className="input" type="datetime-local" name="arriveAt" defaultValue={arriveAt} /></Field>
            <Field label="New departure"><input className="input" type="datetime-local" name="departAt" defaultValue={departAt} /></Field>
          </div>
          {canChooseRoom && (
            <Field label="Different room?">
              <select className="input" name="roomId" defaultValue="">
                <option value="">Keep my room</option>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </Field>
          )}
        </>
      )}
      <Field label="Note for the hosts"><textarea className="input" name="note" rows={2} maxLength={2000} /></Field>
      <div className="flex gap-2">
        <Submit pendingText="Sending…">Send to hosts</Submit>
        <button type="button" className="btn" onClick={() => setOpen(false)}>Close</button>
      </div>
    </ActionForm>
  );
}
