import { asc } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { gate, jsonOk, logIntegration } from "@/lib/integration/inbound";

export const dynamic = "force-dynamic";

/** Tally -> GP: everyone with an account (id, name, email, disabled). Signature only. */
export async function GET(req: Request) {
  const label = "GET /api/integrations/tally/people";
  const blocked = await gate(req, label);
  if (blocked) return blocked;
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 100);
  const db = await getDb();
  const rows = await db.select({ id: schema.users.id, name: schema.users.name, email: schema.users.email, disabled: schema.users.disabled }).from(schema.users).orderBy(asc(schema.users.name), asc(schema.users.id));
  const people = rows
    .filter((u) => !q || u.name.toLowerCase().includes(q) || (u.email ?? "").toLowerCase().includes(q))
    .slice(0, 200)
    .map((u) => ({ gpUserId: String(u.id), name: u.name, email: u.email, disabled: u.disabled }));
  await logIntegration("in", label, 200);
  return jsonOk({ people });
}
