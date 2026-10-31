import { eq } from "drizzle-orm";
import { Google, decodeIdToken } from "arctic";
import { getDb, schema } from "@/db";
import { appUrl } from "./auth";
import type { AccountRecord, GoogleClaims, SignInDeps } from "./oauth";
import { adminEmailsFromEnv } from "./roles";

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
