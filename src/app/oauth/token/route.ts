import { jsonResponse, oauthErrorResponse, preflight } from "@/lib/mcp/http";
import { exchangeAuthorizationCode, exchangeRefreshToken, OAuthError } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const OPTIONS = preflight;

export async function POST(req: Request) {
  let form: Record<string, string> = {};
  try {
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      const j = (await req.json()) as Record<string, unknown>;
      form = Object.fromEntries(Object.entries(j).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    } else {
      form = Object.fromEntries(new URLSearchParams(await req.text()));
    }
  } catch {
    return oauthErrorResponse("invalid_request", "Could not read the request body.");
  }
  try {
    if (form.grant_type === "authorization_code") return jsonResponse(await exchangeAuthorizationCode(form));
    if (form.grant_type === "refresh_token") return jsonResponse(await exchangeRefreshToken(form));
    return oauthErrorResponse("unsupported_grant_type", "Use authorization_code or refresh_token.");
  } catch (e) {
    if (e instanceof OAuthError) return oauthErrorResponse(e.code, e.message, e.status);
    throw e;
  }
}
