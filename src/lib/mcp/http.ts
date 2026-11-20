import { resourceMetadataUrl } from "./oauth";

/** The connector routes are called by Claude's servers (and browser tools) with bearer tokens, never cookies, so CORS is open. */
export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

export const preflight = () => new Response(null, { status: 204, headers: CORS });

export const jsonResponse = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS, ...extra } });

export const oauthErrorResponse = (error: string, description: string, status = 400) => jsonResponse({ error, error_description: description }, status);

export const unauthorized = (description = "A valid access token is required.") =>
  jsonResponse({ error: "invalid_token", error_description: description }, 401, { "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadataUrl()}"` });
