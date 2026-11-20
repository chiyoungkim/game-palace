import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { reportError } from "@/lib/errors";
import { logIntegration } from "./log";
import { linkSecret, SIGNATURE_HEADER, signRequestUnique, tallyBaseUrl } from "./sign";

export const PROVISION_PATH = "/api/integrations/game-palace/people";
export const TALLY_TIMEOUT_MS = 8000;
export type TallyStatus = "created" | "linked" | "exists" | "created_ghost";

export interface GrantResult {
  ok: boolean;
  status?: TallyStatus;
  /** plain-language outcome for the admin */
  message: string;
}

export const STATUS_MESSAGE: Record<TallyStatus, string> = {
  created: "Tally account created. They sign in to Tally with Google using this email.",
  linked: "Linked to their existing Tally account.",
  exists: "Already linked in Tally.",
  created_ghost: "Created as a ghost in Tally (no email, so they can't sign in there; their share is still tracked).",
};

const isStatus = (v: unknown): v is TallyStatus => v === "created" || v === "linked" || v === "exists" || v === "created_ghost";

/** Asks Tally to create or link the person. Network trouble and bad answers become a readable error, never a throw. */
export async function callTally(body: { gpUserId: string; name: string; email: string | null }): Promise<{ ok: true; status: TallyStatus; tallyPersonId: string } | { ok: false; error: string; report: boolean }> {
  const secret = linkSecret();
  if (!secret) return { ok: false, error: "The Tally link isn't configured (TALLY_LINK_SECRET is not set).", report: false };
  const raw = JSON.stringify(body);
  let res: Response;
  try {
    res = await fetch(`${tallyBaseUrl()}${PROVISION_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", [SIGNATURE_HEADER]: signRequestUnique({ secret, method: "POST", pathWithQuery: PROVISION_PATH, body: raw }) },
      body: raw,
      signal: AbortSignal.timeout(TALLY_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    await logIntegration("out", `POST ${PROVISION_PATH}`, timeout ? 408 : 0);
    return { ok: false, error: timeout ? "Tally didn't answer within 8 seconds. Try again in a moment." : "Couldn't reach Tally. Check TALLY_BASE_URL and that Tally is up.", report: true };
  }
  await logIntegration("out", `POST ${PROVISION_PATH}`, res.status);
  let data: { status?: unknown; tallyPersonId?: unknown; error?: unknown } = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 409) {
    const code = typeof data.error === "string" ? data.error : "conflict";
    const msg = code === "linked_elsewhere" ? "That email is already linked to a different Game Palace person in Tally. Fix it in Tally first."
      : code === "ambiguous_email" ? "This email matches two Tally accounts. Fix it in Tally first."
      : `Tally refused because of a conflict (${code.slice(0, 40)}). Fix it in Tally first.`;
    return { ok: false, error: msg, report: false };
  }
  if (res.status === 401) return { ok: false, error: "Tally rejected the signature. TALLY_LINK_SECRET must be the same value in both apps.", report: true };
  if (res.status === 404) return { ok: false, error: "Tally says the integration isn't enabled (or TALLY_BASE_URL is wrong).", report: true };
  if (!res.ok) return { ok: false, error: `Tally answered with an error (${res.status}).`, report: res.status >= 500 };
  if (!isStatus(data.status) || typeof data.tallyPersonId !== "string" || !data.tallyPersonId) return { ok: false, error: "Tally's answer wasn't what we expected.", report: true };
  return { ok: true, status: data.status, tallyPersonId: data.tallyPersonId };
}

/** Give one person Tally access: call Tally, then store the outcome on the person. */
export async function grantTallyAccess(userId: number): Promise<GrantResult> {
  const db = await getDb();
  const user = (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0];
  if (!user) return { ok: false, message: "Person not found." };
  if (!linkSecret()) return { ok: false, message: "The Tally link isn't configured (TALLY_LINK_SECRET is not set)." };
  const r = await callTally({ gpUserId: String(user.id), name: user.name, email: user.email ? user.email.toLowerCase() : null });
  if (!r.ok) {
    await db.update(schema.users).set({ tallyStatus: "error", tallyError: r.error.slice(0, 300) }).where(eq(schema.users.id, userId));
    if (r.report) await reportError({ source: "server", route: "integration:tally", message: `Tally: giving ${user.name} access failed: ${r.error}`, stack: null });
    return { ok: false, message: r.error };
  }
  await db.update(schema.users).set({ tallyAccess: true, tallyPersonId: r.tallyPersonId, tallyLinkedAt: new Date(), tallyStatus: r.status, tallyError: null }).where(eq(schema.users.id, userId));
  return { ok: true, status: r.status, message: STATUS_MESSAGE[r.status] };
}

/** Turning access off only clears GP's flag; nothing in Tally is touched. */
export async function revokeTallyAccessLocally(userId: number) {
  const db = await getDb();
  await db.update(schema.users).set({ tallyAccess: false }).where(eq(schema.users.id, userId));
}

