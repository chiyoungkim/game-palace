import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CORS, jsonResponse, preflight, unauthorized } from "@/lib/mcp/http";
import { authenticateBearer, bearerFrom } from "@/lib/mcp/oauth";
import { createMcpServer } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const principal = await authenticateBearer(bearerFrom(req.headers.get("authorization")));
  if (!principal) return unauthorized();
  const server = await createMcpServer({ tokenId: principal.tokenId, clientId: principal.clientId, userId: principal.user.id, userName: principal.user.name });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    const res = await transport.handleRequest(req);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  } finally {
    // The response body is fully buffered in JSON mode, so the server can be released now.
    void server.close().catch(() => {});
  }
}

const notAllowed = () => jsonResponse({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. This connector is stateless: POST JSON-RPC requests." }, id: null }, 405, { Allow: "POST, OPTIONS" });
export const GET = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = preflight;
