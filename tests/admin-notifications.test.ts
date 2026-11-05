import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { adminHref, categoryOf, guestHref, matchesFilter, NOTIF_FILTERS } from "@/lib/notif-view";

let currentUid: number | null = null;
let pathHeader = "";
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "gp_session" && currentUid != null ? { name, value: (globalThis as { __tok?: Record<number, string> }).__tok![currentUid] } : undefined),
    set: () => {},
    delete: () => {},
  }),
  headers: async () => new Headers(pathHeader ? { "x-gp-path": pathHeader } : {}),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

const root = path.resolve(__dirname, "..");

describe("notification categories and per-audience links", () => {
  it("files rows under the seven filters", () => {
    expect(NOTIF_FILTERS.map((f) => f.label)).toEqual(["All", "Requests", "Members", "Errors & alerts", "Polls", "Chores", "Other"]);
    expect(categoryOf({ kind: "request", href: "/requests?id=stay-3" })).toBe("requests");
    expect(categoryOf({ kind: "comment", href: "/requests" })).toBe("requests");
    expect(categoryOf({ kind: "new_member", href: "/people/9" })).toBe("members");
    expect(categoryOf({ kind: "error", href: "/settings/errors" })).toBe("alerts");
    expect(categoryOf({ kind: "calendar", href: "/stays/4" })).toBe("alerts");
    expect(categoryOf({ kind: "poll", href: "/welcome/polls/2" })).toBe("polls");
    expect(categoryOf({ kind: "comment", href: "/polls/2" })).toBe("polls");
    expect(categoryOf({ kind: "turnover", href: null })).toBe("chores");
    expect(categoryOf({ kind: "digest", href: "/" })).toBe("other");
    expect(matchesFilter({ kind: "digest", href: "/" }, "all")).toBe(true);
    expect(matchesFilter({ kind: "digest", href: "/" }, "requests")).toBe(false);
  });
  it("maps stored links to the admin destination, never a guest page", () => {
    expect(adminHref("/requests?id=stay-3")).toBe("/requests?id=stay-3");
    expect(adminHref("/people/9")).toBe("/people/9");
    expect(adminHref("/settings/errors")).toBe("/settings/errors");
    expect(adminHref("/my-stays/12")).toBe("/stays/12");
    expect(adminHref("/welcome/polls/2")).toBe("/polls/2");
    expect(adminHref("/shelf")).toBe("/library");
    expect(adminHref("/guide")).toBe("/house-guide");
    expect(adminHref(null)).toBeNull();
  });
  it("maps admin links to the guest page for the guest portal", () => {
    expect(guestHref("/stays/12")).toBe("/my-stays/12");
    expect(guestHref("/my-stays/12")).toBe("/my-stays/12");
    expect(guestHref("/requests?id=stay-3")).toBe("/my-stays");
  });
});

describe("admin notifications page and bell", () => {
  it("lives under the admin layout; the guest page moved to /welcome/notifications", () => {
    const admin = readFileSync(path.join(root, "src/app/(admin)/notifications/page.tsx"), "utf8");
    expect(admin).toMatch(/await requireAdminPage\(\)/);
    expect(admin).toMatch(/adminHref/);
    expect(admin).not.toMatch(/guestHref/);
    const guest = readFileSync(path.join(root, "src/app/(visitor)/welcome/notifications/page.tsx"), "utf8");
    expect(guest).toMatch(/await requireUserPage\(\)/);
    const vnav = readFileSync(path.join(root, "src/components/VisitorNav.tsx"), "utf8");
    expect(vnav).not.toMatch(/href[:=]\s*"\/notifications"/);
    expect(vnav).toMatch(/\/welcome\/notifications/);
    const anav = readFileSync(path.join(root, "src/components/AdminNav.tsx"), "utf8");
    expect(anav).toMatch(/href: "\/notifications"/);
    expect(anav).toMatch(/AdminBell/);
  });

  const ids: Record<string, number> = {};
  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    delete process.env.ADMIN_EMAILS;
    const { getDb, schema } = await import("@/db");
    const db = await getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    const { signSession } = await import("@/lib/auth");
    const rows = await db.insert(schema.users).values([
      { name: "Ada Admin", email: "ada@example.com", role: "admin" },
      { name: "Vic Visitor", email: "vic@example.com", role: "visitor" },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    await db.insert(schema.settings).values({ icsToken: "tok" });
    const { setEmailTransport } = await import("@/lib/email");
    setEmailTransport(async () => {});
  });

  it("a guest who follows an old /notifications link is sent to their own page; an admin is not", async () => {
    const { requireAdminPage } = await import("@/lib/authz");
    currentUid = ids.Vic;
    pathHeader = "/notifications";
    await expect(requireAdminPage()).rejects.toThrow("NEXT_REDIRECT:/welcome/notifications");
    pathHeader = "/requests";
    await expect(requireAdminPage()).rejects.toThrow("NEXT_REDIRECT:/welcome");
    currentUid = ids.Ada;
    pathHeader = "/notifications";
    await expect(requireAdminPage()).resolves.toMatchObject({ id: ids.Ada });
  });

  it("mark-all-read only touches the caller's own rows and drops the badge count", async () => {
    const { notifyAdmins, notifyUser } = await import("@/lib/notify");
    const { unreadCount } = await import("@/lib/inbox");
    const { markAllNotificationsRead } = await import("@/app/actions/portal");
    await notifyAdmins({ kind: "request", category: "requests", title: "Vic requested a stay", href: "/requests?id=stay-1", dedupeKey: "t1" });
    await notifyAdmins({ kind: "new_member", category: "members", title: "New member: Zed", href: "/people/5", dedupeKey: "t2" });
    await notifyUser(ids.Vic, { kind: "decision", category: "decisions", title: "Your stay was approved", href: "/my-stays/1", dedupeKey: "t3" });
    expect(await unreadCount(ids.Ada)).toBe(2);
    currentUid = ids.Ada;
    await markAllNotificationsRead();
    expect(await unreadCount(ids.Ada)).toBe(0);
    expect(await unreadCount(ids.Vic)).toBe(1);
  });
});
