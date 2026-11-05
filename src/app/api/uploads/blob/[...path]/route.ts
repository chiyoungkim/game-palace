import { getCurrentUser } from "@/lib/authz";
import { blobRead } from "@/lib/blob-store";
import { resolveBlobToken } from "@/lib/blob-token";

export const dynamic = "force-dynamic";

const NAME = /^games\/[\w.-]+\.(png|jpg|jpeg|webp|gif)$/i;
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

/**
 * Game photos kept in a PRIVATE Blob store. Any signed-in person may view them; the file is fetched server-side with the store token.
 * Only the `games/` photo folder is reachable (never the encrypted backups that share the store).
 */
export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  if (!(await getCurrentUser())) return new Response("Unauthorized", { status: 401 });
  const pathname = (await ctx.params).path.join("/");
  if (!NAME.test(pathname)) return new Response("Not found", { status: 404 });
  if (!resolveBlobToken()) return new Response("Not found", { status: 404 });
  let file;
  try {
    file = await blobRead(pathname);
  } catch {
    return new Response("Could not load the image", { status: 502 });
  }
  if (!file) return new Response("Not found", { status: 404 });
  // never trust the stored content type for what the browser renders
  const type = IMAGE_TYPES[pathname.split(".").pop()!.toLowerCase()];
  return new Response(file.stream, { headers: { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=31536000, immutable" } });
}
