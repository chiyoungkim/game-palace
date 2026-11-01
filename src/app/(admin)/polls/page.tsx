import Link from "next/link";
import { Empty, LinkButton, PageHeader, Section } from "@/components/ui";
import { requireAdminPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { loadPollList } from "@/lib/polls-data";
import { fmt } from "@/lib/time";

export const metadata = { title: "Polls · Game Palace" };

export default async function PollsPage() {
  const me = await requireAdminPage();
  const s = await ensureSettings();
  const all = await loadPollList({ id: me.id, role: "admin" });
  const groups: [string, typeof all][] = [["Waiting for approval", all.filter((p) => p.status === "proposed")], ["Open", all.filter((p) => p.status === "open")], ["Finished", all.filter((p) => ["closed", "scheduled", "cancelled"].includes(p.status))]];
  return (
    <>
      <PageHeader title="Polls" subtitle="Find a date everyone can make, or let people vote on games." actions={<LinkButton href="/polls/new" primary>+ New poll</LinkButton>} />
      {all.length === 0 && <Empty>No polls yet. Start one to find a date for the next game night.</Empty>}
      {groups.filter(([, l]) => l.length > 0).map(([title, list]) => (
        <Section key={title} title={`${title} (${list.length})`}>
          <ul className="divide-y divide-line" data-testid="poll-list">
            {list.map((p) => (
              <li key={p.id} className="py-2.5">
                <Link href={p.status === "proposed" ? "/requests" : `/polls/${p.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 hover:underline" data-testid="poll-row">
                  <span className="font-medium">{p.title}</span>
                  <span className="text-xs text-muted">{p.kind === "dates" ? "dates" : "options"} · {p.optionCount} choices · {p.voterCount} voted{p.deadline ? ` · by ${fmt(p.deadline, s.timezone, "MMM d")}` : ""}{p.status !== "open" ? ` · ${p.status}` : ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </>
  );
}
