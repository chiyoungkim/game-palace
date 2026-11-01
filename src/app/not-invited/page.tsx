import Link from "next/link";
import { getDb, schema } from "@/db";

export const metadata = { title: "Not on the guest list · Game Palace" };

export const dynamic = "force-dynamic";

export default async function NotInvited({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const sp = await searchParams;
  const disabled = sp.reason === "disabled";
  const mode = (await (await getDb()).select({ m: schema.settings.signupMode }).from(schema.settings).limit(1))[0]?.m ?? "invite_only";
  return (
    <main className="flex min-h-dvh items-center justify-center bg-walnut px-4">
      <div className="card w-full max-w-md p-7 text-center">
        <div className="text-4xl" aria-hidden>🚪</div>
        <h1 className="mt-2 text-2xl font-semibold text-walnut">
          {disabled ? "This account is paused" : "You're not on the Game Palace guest list yet"}
        </h1>
        <p className="mt-3 text-sm text-muted">
          {disabled
            ? "Your access has been switched off for now. Ask Chiyoung if you think that's a mistake."
            : mode === "join_link"
              ? "You need the join link to get in. Ask Chiyoung to send it to you, open it, then sign in with Google."
              : "The Game Palace is invite-only. Ask Chiyoung to add the email address of your Google account, then try again."}
        </p>
        <Link href="/login" className="btn btn-primary mt-5">Back to sign in</Link>
      </div>
    </main>
  );
}
