import Link from "next/link";
import { notFound } from "next/navigation";
import { cancelPollAction, closePollAction, schedulePollAction } from "@/app/actions/polls";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { PollComments, PollHeader, PollOptions, optionTitle } from "@/components/PollParts";
import { Hidden, PageHeader, Section } from "@/components/ui";
import { requireAdminPage } from "@/lib/authz";
import { SplitButton } from "@/components/SplitButton";
import { pollLink } from "@/lib/integration/split-data";
import { loadPoll } from "@/lib/polls-data";

export const metadata = { title: "Poll · Game Palace" };

export default async function PollPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireAdminPage();
  const id = Number((await params).id);
  const poll = Number.isInteger(id) ? await loadPoll({ id: me.id, role: "admin" }, id) : null;
  if (!poll) notFound();
  const bestId = poll.options.find((o) => o.best)?.id;
  const finished = poll.status === "scheduled" || poll.status === "cancelled";
  return (
    <>
      <PageHeader title={poll.title} subtitle={<>Started by {poll.createdBy ?? "someone"} · {poll.voters} voted. <Link className="link" href="/polls">All polls</Link></>} />
      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <PollHeader poll={poll} />
          <PollOptions poll={poll} />
          {poll.resultEventId && <p className="flex flex-wrap items-center gap-3 text-sm"><Link className="link" href={`/events/${poll.resultEventId}`}>Open the event this created →</Link>{poll.status === "scheduled" && <SplitButton href={await pollLink(me, poll)} />}</p>}
          <PollComments poll={poll} />
        </div>
        <div className="space-y-4">
          {!finished && (
            <Section title={poll.kind === "dates" ? "Close and schedule" : "Close the poll"}>
              {poll.kind === "dates" ? (
                <ActionForm action={schedulePollAction} className="space-y-2" data-testid="schedule-form">
                  <Hidden name="id" value={poll.id} />
                  <label className="block text-sm font-medium">Winning date
                    <select name="optionId" className="input mt-1" defaultValue={bestId ?? ""} required data-testid="winner-select">
                      <option value="" disabled>Choose a date…</option>
                      {poll.options.map((o) => <option key={o.id} value={o.id}>{optionTitle(o, poll.tz)} ({o.result.yes} yes, {o.result.ifNeedBe} maybe)</option>)}
                    </select>
                  </label>
                  <p className="text-xs text-muted">Creates a public event, marks &quot;yes&quot; voters as going and &quot;if need be&quot; as maybe, and tells everyone who voted.</p>
                  <Submit>Schedule this date</Submit>
                </ActionForm>
              ) : null}
              <ActionForm action={closePollAction} className={`space-y-2 ${poll.kind === "dates" ? "mt-4 border-t border-line pt-4" : ""}`} data-testid="close-form">
                <Hidden name="id" value={poll.id} />
                {poll.kind === "options" && (
                  <label className="block text-sm font-medium">Winner
                    <select name="winnerOptionId" className="input mt-1" defaultValue={bestId ?? ""}>
                      <option value="">No single winner</option>
                      {poll.options.map((o) => <option key={o.id} value={o.id}>{o.label} ({o.result.score} pts)</option>)}
                    </select>
                  </label>
                )}
                <label className="block text-sm font-medium">Result note (optional)<input name="resultText" className="input mt-1" maxLength={300} placeholder={poll.kind === "dates" ? "Not a good fit this time" : "We'll start with Wingspan"} /></label>
                <Submit className="btn">{poll.status === "open" ? "Close without scheduling" : "Save result"}</Submit>
              </ActionForm>
              <form action={cancelPollAction} className="mt-3"><Hidden name="id" value={poll.id} /><ConfirmButton message="Cancel this poll? People who voted are told.">Cancel poll</ConfirmButton></form>
            </Section>
          )}
          <Section title="Who hasn't voted">
            {poll.nonVoters.length === 0 ? <p className="text-sm text-muted">Everyone in the audience has voted.</p> : <p className="text-sm" data-testid="non-voters">{poll.nonVoters.join(", ")}</p>}
          </Section>
          {poll.audience === "selected" && <Section title="Invited"><p className="text-sm">{poll.invitees.map((i) => i.name).join(", ")}</p></Section>}
        </div>
      </div>
    </>
  );
}
