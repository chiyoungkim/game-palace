import Link from "next/link";
import { requireUserPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { loadPollList } from "@/lib/polls-data";
import { Section } from "@/components/ui";
import { fmt } from "@/lib/time";

export const metadata = { title: "Polls · Game Palace" };

export default async function GuestPolls() {
  const user = await requireUserPage();
  const s = await ensureSettings();
  const all = await loadPollList({ id: user.id, role: user.role });
  const open = all.filter((p) => p.status === "open");
  const waiting = all.filter((p) => p.status === "proposed");
  const done = all.filter((p) => p.status === "closed" || p.status === "scheduled");
  const Row = ({ p }: { p: (typeof all)[number] }) => (
    <li className="py-3">
      <Link href={`/welcome/polls/${p.id}`} className="flex items-center gap-3" data-testid="poll-row">
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-walnut">{p.title}</span>
          <span className="block text-xs text-muted">{p.optionCount} choices · {p.voterCount} voted{p.deadline ? ` · vote by ${fmt(p.deadline, s.timezone, "MMM d")}` : ""}</span>
        </span>
        {p.status === "open" && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${p.iVoted ? "bg-moss/15 text-moss" : "bg-amber/20 text-amber"}`}>{p.iVoted ? "Voted" : "Vote"}</span>}
        {p.status === "scheduled" && <span className="text-xs text-moss">Scheduled</span>}
      </Link>
    </li>
  );
  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between gap-3">
        <div><h1 className="text-2xl font-semibold text-walnut">Polls</h1><p className="text-sm text-muted">Help pick the next date or game.</p></div>
        <Link className="btn btn-primary" href="/welcome/polls/propose">Suggest a poll</Link>
      </div>
      <Section title={`Open (${open.length})`}>{open.length === 0 ? <p className="text-sm text-muted" data-testid="no-open">Nothing to vote on right now.</p> : <ul className="divide-y divide-line" data-testid="open-polls">{open.map((p) => <Row key={p.id} p={p} />)}</ul>}</Section>
      {waiting.length > 0 && <Section title="Waiting for the hosts"><ul className="divide-y divide-line">{waiting.map((p) => <Row key={p.id} p={p} />)}</ul></Section>}
      {done.length > 0 && <Section title="Finished"><ul className="divide-y divide-line">{done.map((p) => <Row key={p.id} p={p} />)}</ul></Section>}
    </div>
  );
}
