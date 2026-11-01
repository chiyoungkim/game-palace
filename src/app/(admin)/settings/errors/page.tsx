import Link from "next/link";
import { SettingsTabs } from "@/components/SettingsTabs";
import { resolveAllErrorsAction, resolveErrorAction } from "@/app/actions/errors";
import { Hidden, PageHeader, Section } from "@/components/ui";
import { requireAdminPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { listErrors } from "@/lib/errors";
import { fmt } from "@/lib/time";

export const metadata = { title: "Errors · Game Palace" };

export default async function ErrorsPage() {
  await requireAdminPage();
  const s = await ensureSettings();
  const rows = await listErrors();
  const open = rows.filter((r) => !r.resolvedAt);
  const done = rows.filter((r) => r.resolvedAt);
  const when = (d: Date) => fmt(d, s.timezone, "MMM d, h:mm a");
  const Card = ({ r }: { r: (typeof rows)[number] }) => (
    <li className="card p-3" data-testid="error-row">
      <details>
        <summary className="flex cursor-pointer flex-wrap items-center gap-2">
          <span className="rounded bg-danger/10 px-1.5 text-xs font-semibold uppercase text-danger">{r.source}</span>
          <span className="min-w-0 flex-1 break-words font-medium">{r.message}</span>
          <span className="text-xs text-muted">×{r.count} · last {when(r.lastSeen)}</span>
        </summary>
        <dl className="mt-2 space-y-1 text-sm">
          <div><dt className="inline font-semibold">Where: </dt><dd className="inline">{r.route ?? "n/a"}</dd></div>
          <div><dt className="inline font-semibold">First seen: </dt><dd className="inline">{when(r.firstSeen)}</dd></div>
          {r.resolvedAt && <div><dt className="inline font-semibold">Resolved: </dt><dd className="inline">{when(r.resolvedAt)}</dd></div>}
        </dl>
        {r.stack && <pre className="mt-2 max-h-60 overflow-auto rounded bg-cream p-2 text-xs">{r.stack}</pre>}
      </details>
      {!r.resolvedAt && <form action={resolveErrorAction} className="mt-2"><Hidden name="id" value={r.id} /><button className="btn btn-sm">Resolve</button></form>}
    </li>
  );
  return (
    <div className="max-w-5xl">
      <PageHeader title="Errors" subtitle={<>Things that went wrong inside the app, grouped by cause. <Link className="link" href="/settings">Back to settings</Link></>} />
      <SettingsTabs current="errors" />
      <Section title={`Unresolved (${open.length})`} actions={open.length > 0 ? <form action={resolveAllErrorsAction}><button className="btn btn-sm" data-testid="resolve-all">Resolve all</button></form> : undefined}>
        {open.length === 0 ? <p className="text-sm text-muted" data-testid="no-errors">No unresolved errors. 🎉</p> : <ul className="space-y-2" data-testid="error-list">{open.map((r) => <Card key={r.id} r={r} />)}</ul>}
      </Section>
      {done.length > 0 && <Section title={`Resolved (${done.length})`}><ul className="space-y-2">{done.slice(0, 30).map((r) => <Card key={r.id} r={r} />)}</ul></Section>}
    </div>
  );
}
