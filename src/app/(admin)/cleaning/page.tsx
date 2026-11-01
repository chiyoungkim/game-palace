import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/authz";

/** Cleaning now lives in Chores → Guest cleaning. Kept as a redirect so old links and bookmarks work. */
export default async function CleaningPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  await requireAdminPage();
  const sp = await searchParams;
  redirect(sp.show === "all" ? "/chores?tab=cleaning&show=all" : "/chores?tab=cleaning");
}
