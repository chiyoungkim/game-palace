import { jsonResponse, preflight } from "@/lib/mcp/http";
import { authorizationServerMetadata } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const GET = () => jsonResponse(authorizationServerMetadata(), 200, { "Cache-Control": "public, max-age=300" });
export const OPTIONS = preflight;
