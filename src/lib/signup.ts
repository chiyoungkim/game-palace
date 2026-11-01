import { randomBytes, timingSafeEqual } from "node:crypto";

export const SIGNUP_MODES = ["invite_only", "join_link", "open"] as const;
export type SignupMode = (typeof SIGNUP_MODES)[number];
export const isSignupMode = (v: unknown): v is SignupMode => typeof v === "string" && (SIGNUP_MODES as readonly string[]).includes(v);

/** Self sign-ups allowed per rolling 24 hours before further ones are refused (and the admins are alerted). */
export const SIGNUP_DAILY_LIMIT = 30;

export const newJoinCode = () => randomBytes(18).toString("base64url");

export const SIGNUP_LABEL: Record<SignupMode, { title: string; help: string }> = {
  invite_only: { title: "Invite only", help: "Only people you've added on the People page can sign in. Anyone else is turned away. This is how it has always worked." },
  join_link: { title: "Anyone with the join link", help: "Share one link. Anyone who opens it and signs in with Google gets a guest account automatically. Regenerate the link to cut it off." },
  open: { title: "Anyone with a Google account", help: "Any verified Google account can sign in and gets a guest account automatically. People you've paused stay blocked." },
};

/** Does this policy let an unknown, verified email create a guest account? Never creates admins. */
export function signupAllowed(policy: { mode: SignupMode; joinCode: string | null }, offeredCode: string | null | undefined): boolean {
  if (policy.mode === "open") return true;
  if (policy.mode !== "join_link" || !policy.joinCode || !offeredCode) return false;
  const a = Buffer.from(policy.joinCode);
  const b = Buffer.from(offeredCode);
  return a.length === b.length && timingSafeEqual(a, b);
}
