import Link from "next/link";
import { SettingsTabs } from "@/components/SettingsTabs";
import { desc } from "drizzle-orm";
import { backupNow } from "@/app/actions/backups";
import { ActionForm, Submit } from "@/components/client";
import { PageHeader, Section, StorageStatus } from "@/components/ui";
import { storageStatus } from "@/lib/blob-token";
import { probeBlobAccess } from "@/lib/blob-store";
import { getDb, schema } from "@/db";
import { requireAdminPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { fmt } from "@/lib/time";

export const metadata = { title: "Backups · Game Palace" };

export default async function BackupsPage() {
  await requireAdminPage();
  const s = await ensureSettings();
  const db = await getDb();
  const rows = await db.select().from(schema.backups).orderBy(desc(schema.backups.createdAt)).limit(100);
  const keyOk = !!process.env.BACKUP_ENCRYPTION_KEY;
  const latestOk = rows.find((r) => r.status === "ok");
  return (
    <div className="max-w-5xl">
      <PageHeader title="Backups" subtitle={<>Encrypted copies of everything in the database, made every day. <Link className="link" href="/settings">Back to settings</Link></>} />
      <SettingsTabs current="backups" />
      <StorageStatus {...storageStatus(process.env, await probeBlobAccess())} />
      {!keyOk && (
        <div className="mb-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger" role="alert" data-testid="no-key">
          BACKUP_ENCRYPTION_KEY isn&apos;t set, so no backups are being made. See the README (&quot;Backups&quot;) for the one-line command that makes a key.
        </div>
      )}
      <Section title="Back up now" actions={latestOk ? <span className="text-xs text-muted" data-testid="last-backup">Last good backup: {fmt(latestOk.createdAt, s.timezone, "MMM d, h:mm a")}</span> : undefined}>
        <ActionForm action={backupNow} className="flex items-center gap-3" data-testid="backup-form">
          <Submit pendingText="Backing up...">Back up now</Submit>
        </ActionForm>
      </Section>
      <Section title={`Backups (${rows.length})`}>
        {rows.length === 0 ? <p className="text-sm text-muted">No backups yet. The first one runs with tomorrow&apos;s daily job, or press the button above.</p> : (
          <ul className="divide-y divide-line" data-testid="backup-list">
            {rows.map((b) => {
              const total = Object.values(b.rowCounts).reduce((a, n) => a + n, 0);
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm" data-testid="backup-row" data-status={b.status}>
                  <span className="font-medium">{fmt(b.createdAt, s.timezone, "MMM d, yyyy h:mm a")}</span>
                  <span className={`rounded px-1.5 text-xs font-semibold uppercase ${b.status === "ok" ? "bg-moss/15 text-moss" : "bg-danger/10 text-danger"}`}>{b.status}</span>
                  <span className="text-xs text-muted">{b.trigger}{b.status === "ok" ? ` · ${total} rows · ${Math.max(1, Math.round(b.size / 1024))} KB · ${b.schemaVersion}` : ""}</span>
                  {b.error && <span className="basis-full text-xs text-danger">{b.error}</span>}
                  {b.status === "ok" && <a className="btn btn-sm ml-auto" href={`/api/backups/${b.id}/download`}>Download</a>}
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">We keep the last 14 days, 8 Sundays and 12 first-of-the-month backups; older ones are removed automatically.</p>
      </Section>
      <Section title="How to restore">
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>Press <b>Download</b> on the backup you want. You get a <code>.json.gz</code> file (already decrypted for you).</li>
          <li>In Neon, create a <b>new empty database or branch</b>. Never restore on top of live data.</li>
          <li>On your computer, in the project folder, put the new connection string in <code>DATABASE_URL</code> in your <code>.env</code> file.</li>
          <li>Run <code>npm run db:restore -- path\to\file.json.gz</code> (PowerShell). It sets up the tables, copies everything in and fixes the counters.</li>
          <li>Point the Vercel project&apos;s <code>DATABASE_URL</code> at the restored database and redeploy.</li>
        </ol>
        <p className="mt-2 text-xs text-muted">To restore the original encrypted file from storage instead, use <code>--decrypt</code> and have <code>BACKUP_ENCRYPTION_KEY</code> set. Without that key encrypted backups cannot be read, so keep a copy of it in your password manager.</p>
      </Section>
    </div>
  );
}
