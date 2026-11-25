import { getCurrentUser, getPreview, type SessionUser } from "@/lib/authz";
import { aiEnabled } from "@/lib/ai/config";
import { reportError, errorStack } from "@/lib/errors";
import type { Send, StreamEvent } from "./chat";

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Everyone signed in may use the assistant, except while an admin is previewing someone (previews are read-only). */
export async function actor(req: Request, opts: { needsJson?: boolean } = {}): Promise<{ user: SessionUser } | { res: Response }> {
  const user = await getCurrentUser();
  if (!user) return { res: json({ error: "Please sign in." }, 401) };
  if (await getPreview()) return { res: json({ error: "Previewing is read-only." }, 403) };
  // a JSON body can't be sent cross-site without a CORS preflight, which this route never grants
  if (opts.needsJson && !(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return { res: json({ error: "Send JSON." }, 415) };
  return { user };
}

export const assistantOn = () => aiEnabled();

/** One JSON object per line, flushed as it happens. Errors become an error event instead of a broken stream. */
export function ndjson(run: (send: Send) => Promise<void>, route: string): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (e: StreamEvent) => {
        if (!open) return;
        try { controller.enqueue(enc.encode(JSON.stringify(e) + "\n")); } catch { open = false; /* the browser went away: keep working so the turn is saved */ }
      };
      try {
        await run(send);
      } catch (e) {
        await reportError({ source: "server", route, message: e instanceof Error ? e.message : String(e), stack: errorStack(e) });
        send({ t: "error", message: "Something went wrong. Please try again." });
        send({ t: "done" });
      } finally {
        try { controller.close(); } catch { /* already closed */ }
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no", "X-Content-Type-Options": "nosniff" } });
}
