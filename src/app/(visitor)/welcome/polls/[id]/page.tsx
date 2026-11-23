import Link from "next/link";
import { notFound } from "next/navigation";
import { PollComments, PollHeader, PollOptions } from "@/components/PollParts";
import { requireUserPage } from "@/lib/authz";
import { SplitButton } from "@/components/SplitButton";
import { pollLink } from "@/lib/integration/split-data";
import { loadPoll } from "@/lib/polls-data";

export const metadata = { title: "Poll · Game Palace" };

export default async function GuestPoll({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUserPage();
  const id = Number((await params).id);
  const poll = Number.isInteger(id) ? await loadPoll({ id: user.id, role: user.role }, id) : null;
  if (!poll) notFound();
  return (
    <div className="space-y-4">
      <div>
        <Link href="/welcome/polls" className="link text-sm">← Polls</Link>
        <h1 className="text-2xl font-semibold text-walnut">{poll.title}</h1>
      </div>
      <PollHeader poll={poll} />
      {poll.status === "proposed" ? <p className="rounded-lg bg-cream px-3 py-2 text-sm">The hosts will open this for voting soon.</p> : <PollOptions poll={poll} />}
      {poll.status === "open" && !poll.canVote && <p className="text-sm text-muted">Voting has closed for this poll.</p>}
      {poll.resultEventId && <p className="text-sm"><Link className="link" href="/welcome/events">See it on the events list →</Link></p>}
      {poll.status === "scheduled" && <SplitButton href={await pollLink(user, poll)} />}
      <PollComments poll={poll} />
    </div>
  );
}
