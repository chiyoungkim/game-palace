import type { GEvent } from "./gcal-map";

/** Thin Google Calendar client. Everything in the sync engine goes through this interface so tests can mock it. */

export class GoogleGone extends Error {
  constructor() {
    super("Google sync token expired (410)");
  }
}
export class GoogleAuthError extends Error {}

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

async function errText(res: Response): Promise<string> {
  try {
    const j = (await res.json()) as { error?: { message?: string } | string; error_description?: string };
    return (typeof j.error === "string" ? j.error_description ?? j.error : j.error?.message) ?? res.statusText;
  } catch {
    return res.statusText;
  }
}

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

function realClient(refreshToken: string): CalendarClient {
  let cached: { accessToken: string; expiresAt: number } | null = null;
  const token = async () => {
    if (!cached || cached.expiresAt < Date.now()) cached = await refreshAccessToken(refreshToken);
    return cached.accessToken;
  };
  async function call(method: string, url: string, body?: unknown, ok: number[] = []): Promise<Response> {
    const res = await fetch(url, { method, headers: { authorization: `Bearer ${await token()}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }).catch((e) => { throw netErr(e); });
    if (res.ok || ok.includes(res.status)) return res;
    if (res.status === 410 && method === "GET") throw new GoogleGone();
    throw new Error(`Google Calendar ${method} ${new URL(url).pathname.replace(/^\/calendar\/v3/, "")} failed (${res.status}): ${await errText(res)}`);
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
    async upsertEvent(calendarId, body) {
      const res = await call("POST", `${cal(calendarId)}/events`, body, [409]);
      if (res.status !== 409) return (await res.json()) as GEvent;
      return (await (await call("PUT", `${cal(calendarId)}/events/${encodeURIComponent(body.id)}`, body)).json()) as GEvent;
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
