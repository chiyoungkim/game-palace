import { getCurrentUser } from "@/lib/authz";
import { downloadBackup } from "@/lib/backup";
import { withErrorReporting } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** Admins only. Decrypts on the server and streams the gzipped JSON; the storage URL is never exposed. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") return new Response("Not found", { status: 404 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });
  const file = await withErrorReporting("backup", "GET /api/backups/:id/download", () => downloadBackup(id));
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(file.gz), { headers: { "content-type": "application/gzip", "content-disposition": `attachment; filename="${file.filename}"`, "cache-control": "no-store" } });
}
