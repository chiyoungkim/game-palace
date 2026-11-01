import { and, count, eq, gte } from "drizzle-orm";
import { Google, decodeIdToken } from "arctic";
import { getDb, schema } from "@/db";
import { appUrl } from "./auth";
import type { AccountRecord, GoogleClaims, SignInDeps } from "./oauth";
import { notifyAdmins } from "./notify";
import { adminEmailsFromEnv } from "./roles";
import { isSignupMode } from "./signup";

export const redirectUri = () => `${appUrl()}/api/auth/google/callback`;

export function googleClient(): Google {
  return new Google(process.env.GOOGLE_CLIENT_ID ?? "", process.env.GOOGLE_CLIENT_SECRET ?? "", redirectUri());
}

const toRecord = (r: typeof schema.users.$inferSelect): AccountRecord => ({
  id: r.id,
  name: r.name,
  email: r.email ?? "",
  role: r.role,
  disabled: r.disabled,
});

/** Production wiring of the sign-in dependencies: Google token exchange + the users table. */
export function realSignInDeps(): SignInDeps {
  return {
    adminEmails: adminEmailsFromEnv(),
    async exchangeCode(code, verifier) {
      // The ID token comes straight from Google's token endpoint over TLS, so decoding (not re-verifying) is sufficient.
      const tokens = await googleClient().validateAuthorizationCode(code, verifier);
      return decodeIdToken(tokens.idToken()) as GoogleClaims;
    },
    async findUserByEmail(email) {
      const db = await getDb();
      const row = (await db.select().from(schema.users).where(eq(schema.users.email, email)))[0];
      return row ? toRecord(row) : null;
    },
    async createAdmin({ email, name, avatarUrl }) {
      const db = await getDb();
      const [row] = await db
        .insert(schema.users)
        .values({ email, name, avatarUrl, role: "admin", lastLoginAt: new Date() })
        .returning();
      return toRecord(row);
    },
    async signupPolicy() {
      const db = await getDb();
      const row = (await db.select({ mode: schema.settings.signupMode, code: schema.settings.joinCode }).from(schema.settings).limit(1))[0];
      return { mode: isSignupMode(row?.mode) ? row.mode : "invite_only", joinCode: row?.code ?? null };
    },
    async createVisitor({ email, name, avatarUrl }) {
      const db = await getDb();
      const [inserted] = await db
        .insert(schema.users)
        .values({ email, name, avatarUrl, role: "visitor", disabled: false, gppEnabled: false, joinedVia: "signup", lastLoginAt: new Date() })
        .onConflictDoNothing()
        .returning();
      if (!inserted) {
        // two tabs finishing at once: the other one created them, so just use that row (and never touch its role)
        const row = (await db.select().from(schema.users).where(eq(schema.users.email, email)))[0];
        return toRecord(row);
      }
      await notifyAdmins({
        kind: "new_member",
        category: "members",
        title: `New member: ${name} (${email})`,
        body: "They signed themselves up. You can pause the account on the People page.",
        href: `/people/${inserted.id}`,
        dedupeKey: `new_member:${inserted.id}`,
      }).catch(() => {});
      return toRecord(inserted);
    },
    async recentSignupCount() {
      const db = await getDb();
      const [r] = await db
        .select({ n: count() })
        .from(schema.users)
        .where(and(eq(schema.users.joinedVia, "signup"), gte(schema.users.createdAt, new Date(Date.now() - 24 * 3600 * 1000))));
      return Number(r?.n ?? 0);
    },
    async onSignupLimit() {
      const day = new Date().toISOString().slice(0, 10);
      await notifyAdmins({
        kind: "signup_limit",
        category: "alerts",
        title: "Sign-ups paused for today",
        body: "30 people signed themselves up in 24 hours, so further sign-ups are being refused until the count drops. If this looks like abuse, switch Who can sign in back to Invite only (Settings).",
        href: "/settings",
        dedupeKey: `signup_limit:${day}`,
      }).catch(() => {});
    },
    async recordLogin(id, { avatarUrl, forceAdmin }) {
      const db = await getDb();
      const [row] = await db
        .update(schema.users)
        .set({ lastLoginAt: new Date(), avatarUrl, ...(forceAdmin ? { role: "admin" as const, disabled: false } : {}) })
        .where(eq(schema.users.id, id))
        .returning();
      return toRecord(row);
    },
  };
}
