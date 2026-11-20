import Link from "next/link";
import { desc } from "drizzle-orm";
import { SettingsTabs } from "@/components/SettingsTabs";
import { CopyText } from "@/components/CopyText";
import { revokeConnectionAction } from "@/app/actions/connector";
import { Hidden, PageHeader, Section } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdminPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { listConnections, resourceUrl } from "@/lib/mcp/oauth";
import { fmt } from "@/lib/time";

export const metadata = { title: "Claude connector · Game Palace" };

export default async function ConnectorPage() {
  await requireAdminPage();
  const s = await ensureSettings();
  const db = await getDb();
  const [connections, log, clients] = await Promise.all([
    listConnections(),
    db.select().from(schema.mcpAuditLog).orderBy(desc(schema.mcpAuditLog.createdAt)).limit(50),
    db.select().from(schema.oauthClients),
  ]);
  const clientName = new Map(clients.map((c) => [c.clientId, c.clientName]));
  const url = resourceUrl();
  const when = (d: Date) => fmt(d, s.timezone, "MMM d, h:mm a");
  return (
    <div className="max-w-5xl">
      <PageHeader title="Claude connector" subtitle={<>Let Claude read and update the Game Palace for you. <Link className="link" href="/settings">Back to settings</Link></>} />
      <SettingsTabs current="connector" />
      <Section title="Connector URL">
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 break-all rounded bg-cream px-2 py-1 text-sm" data-testid="connector-url">{url}</code>
          <CopyText text={url} label="Copy" />
        </div>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
          <li>In Claude, open Settings, then Connectors, and choose <b>Add custom connector</b>.</li>
          <li>Paste the URL above and save.</li>
          <li>Press <b>Connect</b>. You&apos;ll sign in to the Game Palace (if needed) and see a screen asking you to allow Claude.</li>
          <li>Only admins can connect. Claude acts as you, and stops working the moment your admin access is removed.</li>
        </ol>
        <p className="mt-3 text-xs text-muted">Claude can read the house and add or change things like stays, chores, groceries, recipes, events, polls and games. It cannot approve or decline requests, delete anything, spend points, or change people, roles or settings.</p>
      </Section>
      <Section title={`Connected apps (${connections.length})`}>
        {connections.length === 0 ? <p className="text-sm text-muted" data-testid="no-connections">Nothing is connected yet.</p> : (
          <ul className="divide-y divide-line" data-testid="connections">
            {connections.map((c) => (
              <li key={c.familyId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm" data-testid="connection-row">
                <span className="font-medium">{c.clientName}</span>
                <span className="text-xs text-muted">as {c.userName} · connected {when(c.connectedAt)} · {c.lastUsedAt ? `last used ${when(c.lastUsedAt)}` : "not used yet"}</span>
                <form action={revokeConnectionAction} className="ml-auto"><Hidden name="familyId" value={c.familyId} /><button className="btn btn-sm" data-testid="revoke">Revoke</button></form>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Recent activity">
        {log.length === 0 ? <p className="text-sm text-muted">No activity yet.</p> : (
          <ul className="divide-y divide-line" data-testid="mcp-log">
            {log.map((r) => (
              <li key={r.id} className="py-2 text-sm" data-testid="mcp-log-row">
                <span className="font-mono text-xs">{r.tool}</span>{" "}
                <span className={`rounded px-1.5 text-xs font-semibold uppercase ${r.write ? "bg-brand/10 text-brand" : "bg-cream text-muted"}`}>{r.write ? "change" : "read"}</span>{" "}
                {r.result === "error" && <span className="rounded bg-danger/10 px-1.5 text-xs font-semibold uppercase text-danger">error</span>}
                <span className="ml-1 text-xs text-muted">{when(r.createdAt)} · {(r.clientId && clientName.get(r.clientId)) || "app"}</span>
                <div className="break-all text-xs text-muted">{r.argsSummary}{r.detail ? ` — ${r.detail}` : ""}</div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
