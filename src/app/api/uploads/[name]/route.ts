import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCurrentUser } from "@/lib/authz";
import { CONTENT_TYPES, UPLOAD_DIR } from "@/lib/uploads";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  if (!(await getCurrentUser())) return new Response("Forbidden", { status: 403 });
  const { name } = await ctx.params;
  if (!/^[\w-]+\.(png|jpg|webp|gif)$/.test(name)) return new Response("Not found", { status: 404 });
  try {
    const buf = await readFile(path.join(UPLOAD_DIR, name));
    return new Response(new Uint8Array(buf), {
      headers: { "Content-Type": CONTENT_TYPES[name.split(".")[1]], "Cache-Control": "private, max-age=86400" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
