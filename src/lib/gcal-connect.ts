import { Google, decodeIdToken } from "arctic";
import { ensureSettings } from "./data";
import { getCalendarClient } from "./gcal-client";
import { SCOPE_APP_CREATED, calendarRedirectUri, saveConnection, syncLog } from "./gcal-sync";

export const GCAL_OAUTH_COOKIE = "gp_gcal_oauth";
/** Narrow scope first: the app can only create and manage its own calendar. openid+email just identify the account. */
export const CONNECT_SCOPES = ["openid", "email", SCOPE_APP_CREATED];

export const calendarGoogle = () => new Google(process.env.GOOGLE_CLIENT_ID ?? "", process.env.GOOGLE_CLIENT_SECRET ?? "", calendarRedirectUri());

/** Authorization URL for the separate "Connect Google Calendar" step (incremental authorization, offline access). */
export function connectUrl(state: string, verifier: string): URL {
  const url = calendarGoogle().createAuthorizationURL(state, verifier, CONNECT_SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  return url;
}

export interface ExchangeResult {
  refreshToken: string | null;
  scopes: string[];
  email: string | null;
}

export interface ConnectDeps {
  exchange(code: string, verifier: string): Promise<ExchangeResult>;
}

export const realConnectDeps: ConnectDeps = {
  async exchange(code, verifier) {
    const t = await calendarGoogle().validateAuthorizationCode(code, verifier);
    let email: string | null = null;
    try {
      email = ((decodeIdToken(t.idToken()) as { email?: string }).email ?? null);
    } catch {
      email = null;
    }
    return { refreshToken: t.hasRefreshToken() ? t.refreshToken() : null, scopes: t.hasScopes() ? t.scopes() : [], email };
  },
};

export type ConnectResult = { ok: true } | { ok: false; reason: "bad_state" | "exchange_failed" | "no_refresh" | "scope" };

export async function completeCalendarConnect(
  input: { userId: number; code: string | null; state: string | null; expectedState: string | null; verifier: string | null },
  deps: ConnectDeps = realConnectDeps,
): Promise<ConnectResult> {
  if (!input.code || !input.state || !input.expectedState || !input.verifier || input.state !== input.expectedState) return { ok: false, reason: "bad_state" };
  let ex: ExchangeResult;
  try {
    ex = await deps.exchange(input.code, input.verifier);
  } catch (e) {
    await syncLog("system", "connect-failed", null, e instanceof Error ? e.message : "exchange failed", false);
    return { ok: false, reason: "exchange_failed" };
  }
  if (!ex.refreshToken) return { ok: false, reason: "no_refresh" };
  if (!ex.scopes.includes(SCOPE_APP_CREATED)) return { ok: false, reason: "scope" };
  const tz = (await ensureSettings()).timezone;
  await saveConnection({ userId: input.userId, googleEmail: ex.email, refreshToken: ex.refreshToken, scope: ex.scopes.join(" ") }, getCalendarClient(ex.refreshToken), tz);
  return { ok: true };
}
