/**
 * How a stored notification is presented to an admin or a guest. Rows keep one `href`; the destination is mapped by
 * audience at render time, so an admin lands on the admin page (e.g. /stays/12) and a guest on their own (/my-stays/12).
 */
export type NotifFilter = "all" | "requests" | "members" | "alerts" | "polls" | "chores" | "other";
export const NOTIF_FILTERS: { id: NotifFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "requests", label: "Requests" },
  { id: "members", label: "Members" },
  { id: "alerts", label: "Errors & alerts" },
  { id: "polls", label: "Polls" },
  { id: "chores", label: "Chores" },
  { id: "other", label: "Other" },
];

interface Like { kind: string; href: string | null }

const REQUEST_KINDS = new Set(["request", "change", "event", "game", "decision", "comment", "suggest"]);
const MEMBER_KINDS = new Set(["new_member", "signup_limit"]);
const ALERT_KINDS = new Set(["error", "client-error", "calendar", "external", "alert"]);
const CHORE_KINDS = new Set(["chore", "cleaning", "laundry", "turnover", "pre_arrival_reset", "post_event", "restock"]);

export function categoryOf(n: Like): Exclude<NotifFilter, "all"> {
  const h = n.href ?? "";
  if (MEMBER_KINDS.has(n.kind) || h.startsWith("/people/")) return "members";
  if (ALERT_KINDS.has(n.kind) || h.startsWith("/settings")) return "alerts";
  if (n.kind === "poll" || /^\/(welcome\/)?polls(\/|$)/.test(h)) return "polls";
  if (CHORE_KINDS.has(n.kind) || /^\/(chores|cleaning|welcome\/chores)(\/|$)/.test(h)) return "chores";
  if (REQUEST_KINDS.has(n.kind) || h.startsWith("/requests")) return "requests";
  return "other";
}

export function isNotifFilter(v: unknown): v is NotifFilter {
  return typeof v === "string" && NOTIF_FILTERS.some((f) => f.id === v);
}

export function matchesFilter(n: Like, f: NotifFilter): boolean {
  return f === "all" || categoryOf(n) === f;
}

/** Guest-side link (as stored) to the admin equivalent. Admin-side links pass through unchanged. */
export function adminHref(href: string | null): string | null {
  if (!href) return null;
  let m = /^\/my-stays\/(\d+)/.exec(href);
  if (m) return `/stays/${m[1]}`;
  m = /^\/welcome\/polls\/(\d+)/.exec(href);
  if (m) return `/polls/${m[1]}`;
  if (href === "/welcome/polls") return "/polls";
  if (href === "/welcome/events" || href.startsWith("/welcome/events/")) return "/events";
  if (href === "/shelf") return "/library";
  if (href === "/guide") return "/house-guide";
  if (href === "/welcome/notifications") return "/notifications";
  return href;
}

/** Admin-side link to the guest equivalent (only used when an admin's own row is shown in the guest portal). */
export function guestHref(href: string | null): string | null {
  if (!href) return null;
  const m = /^\/stays\/(\d+)/.exec(href);
  if (m) return `/my-stays/${m[1]}`;
  if (href.startsWith("/requests")) return "/my-stays";
  if (href === "/notifications") return "/welcome/notifications";
  return href;
}
