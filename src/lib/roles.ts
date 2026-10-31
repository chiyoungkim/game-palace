export type Role = "admin" | "visitor";

export interface AccountLike {
  id: number;
  email: string | null;
  role: Role;
  disabled: boolean;
}

export function parseAdminEmails(raw: string | undefined | null): string[] {
  return (raw ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export const adminEmailsFromEnv = () => parseAdminEmails(process.env.ADMIN_EMAILS);

export function isAdminEmail(email: string | null | undefined, adminEmails: string[]): boolean {
  if (!email) return false;
  return adminEmails.includes(email.trim().toLowerCase());
}

/**
 * The account as the app must treat it right now: disabled accounts have no access,
 * and ADMIN_EMAILS accounts are always enabled admins (prevents lockout).
 */
export function effectiveAccount<T extends AccountLike>(row: T | null | undefined, adminEmails: string[]): T | null {
  if (!row) return null;
  if (isAdminEmail(row.email, adminEmails)) return { ...row, role: "admin", disabled: false };
  if (row.disabled) return null;
  return row;
}

export type UserChange = { role: Role } | { disabled: boolean } | { remove: true };

/** Guard for role/disable/delete changes: never remove the last admin or an ADMIN_EMAILS account. */
export function checkUserChange(
  users: AccountLike[],
  targetId: number,
  change: UserChange,
  adminEmails: string[],
): { ok: true } | { ok: false; error: string } {
  const target = users.find((u) => u.id === targetId);
  if (!target) return { ok: false, error: "Person not found." };
  const removesAccess =
    "remove" in change ||
    ("disabled" in change && change.disabled) ||
    ("role" in change && change.role !== "admin");
  if (!removesAccess) return { ok: true };

  if (isAdminEmail(target.email, adminEmails)) {
    return { ok: false, error: "This account is listed in ADMIN_EMAILS, so it is always an enabled admin." };
  }
  const targetIsActiveAdmin = target.role === "admin" && !target.disabled;
  if (targetIsActiveAdmin) {
    const activeAdmins = users.filter((u) => effectiveAccount(u, adminEmails)?.role === "admin").length;
    if (activeAdmins <= 1) return { ok: false, error: "That would leave the Game Palace without an admin." };
  }
  return { ok: true };
}
