import { addPollComment, voteOnPoll } from "@/app/actions/portal";
import { ActionForm, Submit } from "@/components/client";
import { Hidden } from "@/components/ui";
import { fmtRange } from "@/lib/format";
import type { PollOptionView, PollView } from "@/lib/polls-data";
import { fmt } from "@/lib/time";

const BTN: { a: "yes" | "if_need_be" | "no"; label: string; on: string }[] = [
  { a: "yes", label: "Yes", on: "bg-moss text-white border-moss" },
  { a: "if_need_be", label: "If need be", on: "bg-amber text-white border-amber" },
  { a: "no", label: "No", on: "bg-danger text-white border-danger" },
];

export const optionTitle = (o: Pick<PollOptionView, "label" | "startAt" | "endAt">, tz: string) =>
  o.startAt && o.endAt ? fmtRange(o.startAt, o.endAt, tz) : (o.label ?? "Option");

/** Vote grid: one card per option, three big buttons each, live tallies and voter names. Same component for admins and visitors. */
export function PollOptions({ poll }: { poll: PollView }) {
  const finished = poll.status !== "open";
  return (
    <ul className="space-y-3" data-testid="poll-options">
      {poll.options.map((o) => (
        <li key={o.id} className={`card p-3 ${o.best ? "ring-2 ring-moss" : ""}`} data-testid="poll-option" data-best={o.best}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-walnut">{optionTitle(o, poll.tz)}</p>
            {o.best && <span className="rounded-full bg-moss px-2 py-0.5 text-xs font-semibold text-white" data-testid="best-badge">Best so far</span>}
            <p className="ml-auto text-xs text-muted" data-testid="tally">✓ {o.result.yes} · ~ {o.result.ifNeedBe} · ✗ {o.result.no} · {o.result.score} pts</p>
          </div>
          {poll.canVote && (
            <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label={`Your answer for ${optionTitle(o, poll.tz)}`}>
              {BTN.map((b) => (
                <form key={b.a} action={voteOnPoll}>
                  <Hidden name="pollId" value={poll.id} />
                  <Hidden name="optionId" value={o.id} />
                  <input type="hidden" name="answer" value={o.myAnswer === b.a ? "clear" : b.a} />
                  <button className={`min-h-11 w-full rounded-lg border px-1 text-sm font-medium ${o.myAnswer === b.a ? b.on : "border-line bg-white text-walnut"}`} aria-pressed={o.myAnswer === b.a} data-answer={b.a}>{b.label}</button>
                </form>
              ))}
            </div>
          )}
          {!poll.canVote && o.myAnswer && <p className="mt-2 text-sm text-muted">You answered: <b>{o.myAnswer === "yes" ? "Yes" : o.myAnswer === "no" ? "No" : "If need be"}</b></p>}
          {(o.yes.length + o.ifNeedBe.length + o.no.length > 0) && (
            <details className="mt-2 text-sm" open={finished}>
              <summary className="cursor-pointer text-xs text-muted">Who voted</summary>
              <ul className="mt-1 space-y-0.5" data-testid="voters">
                {o.yes.length > 0 && <li><b className="text-moss">Yes:</b> {o.yes.join(", ")}</li>}
                {o.ifNeedBe.length > 0 && <li><b className="text-amber">If need be:</b> {o.ifNeedBe.join(", ")}</li>}
                {o.no.length > 0 && <li><b className="text-danger">No:</b> {o.no.join(", ")}</li>}
              </ul>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

export function PollComments({ poll }: { poll: PollView }) {
  if (poll.status === "proposed" || poll.status === "cancelled") return null;
  return (
    <section aria-label="Discussion" className="space-y-3" data-testid="thread">
      <h3 className="text-base font-semibold text-walnut">Discussion</h3>
      {poll.thread.length === 0 ? <p className="text-sm text-muted">No messages yet.</p> : (
        <ul className="space-y-2">
          {poll.thread.map((c) => (
            <li key={c.id} className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm ${c.mine ? "ml-auto bg-brand/10" : "bg-[#f3eadb]"}`} data-testid="comment">
              <p className="text-xs text-muted">{c.mine ? "You" : c.author}{c.fromHost && !c.mine ? " (host)" : ""} · {fmt(c.createdAt, poll.tz, "MMM d, h:mm a")}</p>
              <p className="whitespace-pre-wrap">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
      <ActionForm action={addPollComment} resetOnSuccess className="flex gap-2">
        <Hidden name="pollId" value={poll.id} />
        <input className="input" name="body" placeholder="Write a message…" maxLength={1000} required aria-label="Message" />
        <Submit className="btn btn-primary" pendingText="…">Send</Submit>
      </ActionForm>
    </section>
  );
}

export function PollHeader({ poll }: { poll: PollView }) {
  const label: Record<string, string> = { open: "Open", closed: "Closed", scheduled: "Scheduled", cancelled: "Cancelled", proposed: "Waiting for the hosts" };
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${poll.status === "open" ? "bg-moss/15 text-moss" : "bg-cream text-muted"}`} data-testid="poll-status">{label[poll.status] ?? poll.status}</span>
        {poll.audience === "selected" && <span className="text-xs text-muted">🔒 invite only</span>}
        {poll.deadline && poll.status === "open" && <span className="text-xs text-muted">Vote by {fmt(poll.deadline, poll.tz, "EEE MMM d, h:mm a")}</span>}
      </div>
      {poll.description && <p className="whitespace-pre-wrap text-sm">{poll.description}</p>}
      {poll.locationNote && <p className="text-sm text-muted">📍 {poll.locationNote}</p>}
      {poll.resultText && <p className="rounded-lg bg-moss/10 px-3 py-2 text-sm font-medium text-moss" data-testid="poll-result">{poll.resultText}</p>}
    </div>
  );
}
