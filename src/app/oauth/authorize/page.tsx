import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/authz";
import { activeAdmin, checkAuthorizeRequest } from "@/lib/mcp/oauth";
import { decideAuthorization } from "./actions";

export const metadata = { title: "Connect Claude · Game Palace" };
export const dynamic = "force-dynamic";

const KEYS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "resource"] as const;

function Shell({ children, testid }: { children: React.ReactNode; testid: string }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-walnut px-4 py-8">
      <div className="card w-full max-w-md p-6" data-testid={testid}>
        <div className="mb-4 text-center text-4xl" aria-hidden>🎲</div>
        {children}
      </div>
    </main>
  );
}

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const params: Record<string, string> = {};
  for (const k of KEYS) {
    const v = sp[k];
    if (typeof v === "string") params[k] = v;
  }
  const me = await getCurrentUser();
  if (!me) redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${new URLSearchParams(params).toString()}`)}`);

  const check = await checkAuthorizeRequest(params);
  if (!check.ok) {
    return (
      <Shell testid="oauth-error">
        <h1 className="text-center text-xl font-semibold text-walnut">We can&apos;t connect this app</h1>
        <p className="mt-3 text-center text-sm text-muted">{check.description}</p>
        <p className="mt-4 text-center text-sm"><Link className="link" href="/">Back to the Game Palace</Link></p>
      </Shell>
    );
  }
  const admin = await activeAdmin(me.id);
  if (!admin) {
    return (
      <Shell testid="oauth-refused">
        <h1 className="text-center text-xl font-semibold text-walnut">Only hosts can connect Claude</h1>
        <p className="mt-3 text-center text-sm text-muted">The Claude connector can read and change house details, so it is limited to Game Palace admins. You are signed in as {me.name}, which is a guest account. Nothing was shared with {check.client.clientName}.</p>
        <p className="mt-4 text-center text-sm"><a className="link" href="/welcome">Back to the Game Palace</a></p>
      </Shell>
    );
  }
  let host = "";
  try { host = new URL(check.redirectUri).host; } catch { host = ""; }
  return (
    <Shell testid="oauth-consent">
      <h1 className="text-center text-xl font-semibold text-walnut" data-testid="consent-title">Allow {check.client.clientName} to read and update the Game Palace as {admin.name}?</h1>
      <div className="mt-4 grid gap-3 text-sm">
        <div>
          <p className="font-semibold text-walnut">It can</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
            <li>Read stays, rooms, availability, people, requests, chores, groceries, recipes, meals, games, events, polls and points</li>
            <li>Add stays (as approved or requested), tick or complete chores, snooze chores</li>
            <li>Add grocery items, recipes and meal plans, events, polls and games</li>
          </ul>
        </div>
        <div>
          <p className="font-semibold text-walnut">It cannot</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
            <li>Approve or decline requests, or delete anything</li>
            <li>Spend or adjust points, or change people, roles or settings</li>
            <li>Make or read backups, or act on a guest&apos;s behalf</li>
          </ul>
        </div>
        <p className="text-xs text-muted">You can disconnect any time in Settings → Claude connector. {host && <>After you choose, you&apos;ll be sent back to <b>{host}</b>.</>}</p>
      </div>
      <form action={decideAuthorization} className="mt-5 flex gap-2">
        {KEYS.map((k) => params[k] != null && <input key={k} type="hidden" name={k} value={params[k]} />)}
        <button name="decision" value="deny" className="btn flex-1" data-testid="consent-deny">Cancel</button>
        <button name="decision" value="allow" className="btn btn-primary flex-1" data-testid="consent-allow">Allow</button>
      </form>
    </Shell>
  );
}
