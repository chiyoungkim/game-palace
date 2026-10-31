import { NextResponse, type NextRequest } from "next/server";
import { bggSearch } from "@/lib/bgg";
import { getCurrentUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (user?.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const token = process.env.BGG_API_TOKEN;
  if (!token) return NextResponse.json({ error: "BGG lookup is not configured." }, { status: 404 });
  const q = req.nextUrl.searchParams.get("q")?.trim();
  if (!q) return NextResponse.json({ results: [] });
  try {
    return NextResponse.json({ results: await bggSearch(q, token) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lookup failed" }, { status: 502 });
  }
}
