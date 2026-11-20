import Link from "next/link";
import { SettingsTabs } from "@/components/SettingsTabs";
import { checkTallyConfig } from "@/app/actions/tally";
import { ActionForm, Submit } from "@/components/client";
import { PageHeader, Section } from "@/components/ui";
import { requireAdminPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { selfCheck } from "@/lib/integration/config";
import { recentIntegrationCalls } from "@/lib/integration/log";
import { fmt } from "@/lib/time";

export const metadata = { title: "Integrations · Game Palace" };

export default async function IntegrationsPage() {
  await requireAdminPage();
  const s = await ensureSettings();
  const check = selfCheck();
  const calls = await recentIntegrationCalls(20);
  return (
    <div className="max-w-5xl">
      <PageHeader title="Integrations" subtitle={<>Connections to other apps. <Link className="link" href="/settings">Back to settings</Link></>} />
      <SettingsTabs current="integrations" />
      <Section title="Tally">
        <p className="text-sm text-muted">Tally splits costs after a trip or a game night. Give people Tally access from their page under People; Tally can then ask the Game Palace who was at a stay or event.</p>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2" data-testid="tally-config">
          <div><dt className="font-semibold">TALLY_LINK_SECRET</dt><dd data-testid="secret-state" className={check.secretSet ? "text-moss" : "text-danger"}>{check.secretSet ? "Configured" : "Not set (integration is off)"}</dd></div>
          <div><dt className="font-semibold">TALLY_BASE_URL</dt><dd className="break-all" data-testid="base-url">{check.baseUrl}</dd></div>
        </dl>
        {check.problems.length > 0 && check.secretSet && <ul className="mt-2 list-disc pl-5 text-sm text-danger">{check.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        <ActionForm action={checkTallyConfig} className="mt-3 flex flex-wrap items-center gap-2" data-testid="tally-check">
          <Submit pendingText="Checking...">Test connection</Submit>
          <span className="text-xs text-muted">Checks this app&apos;s settings only. The real test is giving one person Tally access.</span>
        </ActionForm>
        <p className="mt-3 text-xs text-muted">Set both apps to the same secret: here <code>TALLY_LINK_SECRET</code>, in Tally <code>GAME_PALACE_LINK_SECRET</code> (32+ random characters).</p>
      </Section>
      <Section title="Recent calls">
        {calls.length === 0 ? <p className="text-sm text-muted" data-testid="no-calls">No calls yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="integration-log">
              <thead><tr className="text-xs uppercase text-muted"><th className="py-1 pr-3">When</th><th className="pr-3">Direction</th><th className="pr-3">Endpoint</th><th>Status</th></tr></thead>
              <tbody className="divide-y divide-line">
                {calls.map((c) => (
                  <tr key={c.id} data-testid="integration-log-row">
                    <td className="whitespace-nowrap py-1.5 pr-3">{fmt(c.createdAt, s.timezone, "MMM d, h:mm:ss a")}</td>
                    <td className="pr-3">{c.direction === "in" ? "Tally → GP" : "GP → Tally"}</td>
                    <td className="break-all pr-3 font-mono text-xs">{c.endpoint}</td>
                    <td className={c.status >= 200 && c.status < 300 ? "text-moss" : "text-danger"}>{c.status === 0 ? "no answer" : c.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
