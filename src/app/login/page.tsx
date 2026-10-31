import { asc } from "drizzle-orm";
import { devLogin } from "@/app/actions/auth";
import { getDb, schema } from "@/db";
import { devLoginEnabled, googleConfigured } from "@/lib/auth";
import { DevBanner } from "@/components/DevBanner";

export const metadata = { title: "Sign in · Game Palace" };
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  config: "Google sign-in isn't set up on this server yet (missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).",
  unverified: "Google says that email address isn't verified, so we can't sign you in with it.",
  state: "That sign-in attempt expired or didn't match. Please try again.",
  denied: "Sign-in was cancelled.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const dev = devLoginEnabled();
  const users = dev ? await (await getDb()).select().from(schema.users).orderBy(asc(schema.users.role), asc(schema.users.name)) : [];
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-walnut px-4 py-8">
      <div className="card w-full max-w-sm p-6">
        <div className="mb-5 text-center">
          <div className="text-4xl" aria-hidden>🎲</div>
          <h1 className="mt-2 text-2xl font-semibold text-walnut">The Game Palace</h1>
          <p className="mt-1 text-sm text-muted">Invite-only. Sign in with the Google account your invite was sent to.</p>
        </div>
        {sp.error && (
          <p role="alert" className="mb-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
            {ERRORS[sp.error] ?? "Something went wrong signing in."}
          </p>
        )}
        {googleConfigured() ? (
          <a href="/api/auth/google" className="btn btn-primary w-full" data-testid="google-signin">
            Sign in with Google
          </a>
        ) : (
          !dev && <p className="text-center text-sm text-muted">Google sign-in is not configured on this server.</p>
        )}
      </div>
      {dev && (
        <div className="card w-full max-w-sm border-amber p-5" data-testid="dev-login">
          <DevBanner />
          <form action={devLogin} className="mt-3 space-y-3">
            <label className="label" htmlFor="userId">Sign in as</label>
            <select id="userId" name="userId" className="input" defaultValue="">
              <option value="" disabled>Choose a user…</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name} — {u.role}{u.disabled ? " (disabled)" : ""}</option>
              ))}
            </select>
            <button className="btn w-full">Dev sign in</button>
          </form>
        </div>
      )}
    </main>
  );
}
