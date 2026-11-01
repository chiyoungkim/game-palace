/**
 * Next.js calls onRequestError for every uncaught server error (renders, route handlers, server actions).
 * We record only the message, a scrubbed stack and the route PATH, never headers, cookies or bodies.
 */
export async function onRequestError(
  err: unknown,
  request: { path: string; method: string },
  context: { routeType?: string; routePath?: string },
) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { reportError, errorMessage, errorStack, isIgnorable } = await import("@/lib/errors");
    const message = errorMessage(err);
    if (isIgnorable(message, (err as { digest?: string })?.digest)) return;
    await reportError({ source: "server", message, stack: errorStack(err), route: `${request.method} ${context.routePath ?? request.path}` });
  } catch {
    /* never let reporting break a request */
  }
}
