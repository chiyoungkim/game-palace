import type { GEvent } from "./gcal-map";

/** Thin Google Calendar client. Everything in the sync engine goes through this interface so tests can mock it. */

export class GoogleGone extends Error {
  constructor() {
    super("Google sync token expired (410)");
  }
}
export class GoogleAuthError extends Error {}

/** A non-success answer from Google, with the HTTP status and Google's `reason` ("duplicate", "notFound", "rateLimitExceeded"...) kept for the sync log. */
export class GoogleApiError extends Error {
  constructor(public status: number, public reason: string | null, public method: string, public path: string, public detail: string) {
    super(`Google Calendar ${method} ${path} failed (${status}${reason ? ` ${reason}` : ""}): ${detail}`);
  }
}
export const isGoogleStatus = (e: unknown, ...codes: number[]) => e instanceof GoogleApiError && codes.includes(e.status);

export interface ListPage {
  items: GEvent[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

export interface CalendarClient {
  createCalendar(summary: string, timeZone: string): Promise<{ id: string }>;
  listEvents(calendarId: string, opts: { syncToken?: string | null; pageToken?: string }): Promise<ListPage>;
  listInstances(calendarId: string, eventId: string, range: { timeMin: Date; timeMax: Date }): Promise<GEvent[]>;
  /** Create with the given id, or (when it already exists, even deleted) replace it. Never creates a duplicate. */
  upsertEvent(calendarId: string, body: GEvent): Promise<GEvent>;
  patchEvent(calendarId: string, eventId: string, patch: Partial<GEvent>): Promise<GEvent>;
  /** Missing events are not an error. */
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
  watch(calendarId: string, ch: { id: string; token: string; address: string }): Promise<{ resourceId: string; expiration: Date }>;
  stopChannel(id: string, resourceId: string): Promise<void>;
  shareCalendar(calendarId: string, email: string): Promise<void>;
  revoke(): Promise<void>;
}

export type ClientFactory = (refreshToken: string) => CalendarClient;

let factoryOverride: ClientFactory | null = null;
/** Tests inject a mock; pass null to restore the real client. */
export function setCalendarClientFactory(f: ClientFactory | null) {
  factoryOverride = f;
}
export const getCalendarClient: ClientFactory = (refreshToken) => (factoryOverride ?? realClient)(refreshToken);

const API = "https://www.googleapis.com/calendar/v3";

async function errInfo(res: Response): Promise<{ message: string; reason: string | null }> {
  try {
    const j = (await res.json()) as { error?: { message?: string; errors?: { reason?: string }[] } | string; error_description?: string };
    if (typeof j.error === "string") return { message: j.error_description ?? j.error, reason: j.error };
    return { message: j.error?.message ?? res.statusText, reason: j.error?.errors?.[0]?.reason ?? null };
  } catch {
    return { message: res.statusText, reason: null };
  }
}
const errText = async (res: Response) => (await errInfo(res)).message;
const RATE_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "backendError"]);

/** Exchange a refresh token for a short-lived access token. */
const netErr = (e: unknown) => new Error(`Couldn't reach Google (${e instanceof Error ? e.message : "network error"})`);

export async function refreshAccessToken(refreshToken: string): Promise<{ accessToken: string; expiresAt: number }> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "", refresh_token: refreshToken, grant_type: "refresh_token" }),
  }).catch((e) => { throw netErr(e); });
  if (!res.ok) {
    const msg = await errText(res);
    if (res.status === 400 || res.status === 401) throw new GoogleAuthError(`Google rejected the saved sign-in (${msg}). Reconnect Google Calendar.`);
    throw new Error(`Google token refresh failed (${res.status}): ${msg}`);
  }
  const j = (await res.json()) as { access_token: string; expires_in: number };
  return { accessToken: j.access_token, expiresAt: Date.now() + (j.expires_in - 60) * 1000 };
}

export interface HttpClientOptions {
  fetchImpl?: typeof fetch;
  /** tests pass a fixed token instead of the OAuth refresh */
  getToken?: () => Promise<string>;
  sleep?: (ms: number) => Promise<void>;
}

function realClient(refreshToken: string): CalendarClient {
  return createHttpClient(refreshToken);
}

/** The real Google Calendar client over HTTP. Exported so tests can drive it with a fake `fetch`. */
export function createHttpClient(refreshToken: string, opts: HttpClientOptions = {}): CalendarClient {
  const f = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let cached: { accessToken: string; expiresAt: number } | null = null;
  const token = opts.getToken ?? (async () => {
    if (!cached || cached.expiresAt < Date.now()) cached = await refreshAccessToken(refreshToken);
    return cached.accessToken;
  });
  async function call(method: string, url: string, body?: unknown, ok: number[] = []): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const res = await f(url, { method, headers: { authorization: `Bearer ${await token()}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }).catch((e) => { throw netErr(e); });
      if (res.ok || ok.includes(res.status)) return res;
      if (res.status === 410 && method === "GET") throw new GoogleGone();
      const info = await errInfo(res);
      // temporary trouble (rate limits, Google backend errors): wait and try again a couple of times before giving up
      const temporary = res.status === 429 || res.status >= 500 || (res.status === 403 && !!info.reason && RATE_REASONS.has(info.reason));
      if (temporary && attempt < 2) { await sleep(400 * 2 ** attempt); continue; }
      throw new GoogleApiError(res.status, info.reason, method, new URL(url).pathname.replace(/^\/calendar\/v3/, ""), info.message);
    }
  }
  const cal = (id: string) => `${API}/calendars/${encodeURIComponent(id)}`;
  return {
    async createCalendar(summary, timeZone) {
      return (await (await call("POST", `${API}/calendars`, { summary, timeZone })).json()) as { id: string };
    },
    async listEvents(calendarId, { syncToken, pageToken }) {
      const q = new URLSearchParams({ maxResults: "250", showDeleted: "true", singleEvents: "false" });
      if (syncToken) q.set("syncToken", syncToken);
      if (pageToken) q.set("pageToken", pageToken);
      return (await (await call("GET", `${cal(calendarId)}/events?${q}`)).json()) as ListPage;
    },
    async listInstances(calendarId, eventId, { timeMin, timeMax }) {
      const q = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), maxResults: "250" });
      return ((await (await call("GET", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}/instances?${q}`)).json()) as { items?: GEvent[] }).items ?? [];
    },
    /**
     * Insert with our own id. Google keeps ids of deleted events, so the insert can answer 409 (id exists, live or deleted):
     * then update it in place (PUT), and if Google says that id is gone (404/410) bring it back with a PATCH status "confirmed",
     * and as a last resort insert once more. Never creates a duplicate; never gives up just because the id was used before.
     */
    async upsertEvent(calendarId, body) {
      const url = `${cal(calendarId)}/events`;
      const one = `${url}/${encodeURIComponent(body.id)}`;
      const confirmed: GEvent = { ...body, status: "confirmed" };
      const res = await call("POST", url, confirmed, [409]);
      if (res.status !== 409) return (await res.json()) as GEvent;
      try {
        return (await (await call("PUT", one, confirmed)).json()) as GEvent;
      } catch (e) {
        if (!isGoogleStatus(e, 404, 410)) throw e;
      }
      try {
        const { id: _id, ...patch } = confirmed;
        void _id;
        return (await (await call("PATCH", one, patch)).json()) as GEvent;
      } catch (e) {
        if (!isGoogleStatus(e, 404, 410)) throw e;
      }
      return (await (await call("POST", url, confirmed)).json()) as GEvent;
    },
    async patchEvent(calendarId, eventId, patch) {
      return (await (await call("PATCH", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`, patch)).json()) as GEvent;
    },
    async deleteEvent(calendarId, eventId) {
      await call("DELETE", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`, undefined, [404, 410]);
    },
    async watch(calendarId, ch) {
      const j = (await (await call("POST", `${cal(calendarId)}/events/watch`, { id: ch.id, type: "web_hook", address: ch.address, token: ch.token })).json()) as { resourceId: string; expiration: string };
      return { resourceId: j.resourceId, expiration: new Date(Number(j.expiration)) };
    },
    async stopChannel(id, resourceId) {
      await call("POST", `${API}/channels/stop`, { id, resourceId }, [404]);
    },
    async shareCalendar(calendarId, email) {
      await call("POST", `${cal(calendarId)}/acl`, { role: "writer", scope: { type: "user", value: email } });
    },
    async revoke() {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`, { method: "POST" });
    },
  };
}
