import { jsonResponse, preflight } from "@/lib/mcp/http";
import { protectedResourceMetadata } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const GET = () => jsonResponse(protectedResourceMetadata(), 200, { "Cache-Control": "public, max-age=300" });
export const OPTIONS = preflight;
