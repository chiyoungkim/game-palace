import { linkSecret, verifyRequest } from "./sign";
import { logIntegration } from "./log";

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 120;
let hits: number[] = [];

/** Modest per-instance limit on signed inbound calls. */
export const resetInboundLimit = () => { hits = []; };

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
export const jsonOk = (body: unknown) => json(body, 200);
export const notFound = () => json({ error: "not_found" }, 404);

/**
 * Gate for every inbound integration route: 404 when not configured, 429 when hammered, bare 401 unless the
 * signature (+window, +replay) checks out. Returns a Response to send, or null to continue.
 */
export async function gate(req: Request, label: string): Promise<Response | null> {
  const secret = linkSecret();
  if (!secret) return notFound();
  const v = await verifyRequest(req, { secret });
  if (!v.ok) {
    await logIntegration("in", label, 401);
    return new Response(null, { status: 401 });
  }
  // only correctly signed calls count towards the limit, so unsigned noise cannot lock Tally out
  const now = Date.now();
  hits = hits.filter((t) => now - t < WINDOW_MS);
  if (hits.length >= MAX_PER_WINDOW) {
    await logIntegration("in", label, 429);
    return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
  }
  hits.push(now);
  return null;
}

export { logIntegration };
