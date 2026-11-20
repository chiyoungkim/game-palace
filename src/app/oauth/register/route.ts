import { jsonResponse, oauthErrorResponse, preflight } from "@/lib/mcp/http";
import { OAuthError, registerClient } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const OPTIONS = preflight;

/** Dynamic client registration (RFC 7591) for public clients. Registering grants nothing: only a signed-in admin's consent does. */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return oauthErrorResponse("invalid_client_metadata", "Send a JSON body.");
  }
  try {
    return jsonResponse(await registerClient(body), 201);
  } catch (e) {
    if (e instanceof OAuthError) return oauthErrorResponse(e.code, e.message, e.status);
    throw e;
  }
}
