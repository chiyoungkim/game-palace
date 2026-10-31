# Game Palace

A private "Airbnb for friends" for the Game Palace. Two admins, an invite-only friends list. This build covers
**Phase 1 + 2 (admin-only, plus a read-only visitor page)**: stays, rooms, guests, calendar timeline, cleaning tasks, supplies, events, host availability,
an ICS feed, the shared Palace calendar and the board game library.

Stack: Next.js (App Router) + TypeScript + Tailwind, Drizzle ORM, Postgres (Neon in production, embedded PGlite locally),
zod, Vitest.

## Run it locally on Windows (PowerShell)

Requires [Node.js](https://nodejs.org) 20.9 or newer (22 LTS recommended). No database install needed.

```powershell
cd game-palace
npm install
Copy-Item .env.example .env
notepad .env          # set SESSION_SECRET, ADMIN_EMAILS and DEV_LOGIN=1 (see below)
npm run db:migrate    # creates the local database in .\.pglite
npm run db:seed       # optional: example rooms, people, stays, games...
npm run dev           # http://localhost:3000
```

For local testing you don't need Google at all: with `DEV_LOGIN=1` in `.env`, the sign-in page shows a "Sign in as" picker for
the seeded people (the seeded admins are Chiyoung and Fiancée; try Alex Rivera for the visitor view). A yellow warning banner is
shown whenever dev login is active. It is **ignored on Vercel** - it cannot be switched on there - so leave `DEV_LOGIN` unset in production.

Generate a good `SESSION_SECRET` with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Other commands: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm start`.
`npm run db:seed -- --force` wipes all data and reseeds. After editing `src/db/schema.ts` run `npm run db:generate`
and commit the new SQL in `drizzle/`, then `npm run db:migrate`.
Stop the dev server before running migrate/seed (PGlite allows one process at a time).

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `SESSION_SECRET` | yes | Signs the session cookie (16+ chars, use a long random string) |
| `APP_URL` | yes | Public address, e.g. `https://game-palace.vercel.app` (no trailing slash). Google redirects back to `${APP_URL}/api/auth/google/callback` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | production | From your Google OAuth client (below) |
| `ADMIN_EMAILS` | yes | Comma-separated emails that are always admins. They are created on first sign-in if missing and can never be demoted or disabled (so you can't lock yourself out) |
| `DATABASE_URL` | production | Neon/Postgres connection string. Unset = local PGlite in `./.pglite` |
| `DEV_LOGIN` | local only | `1` = pick-a-user login for testing. Impossible on Vercel |
| `BLOB_READ_WRITE_TOKEN` | optional | Store uploaded game box photos in Vercel Blob (otherwise `./public/uploads`) |
| `BGG_API_TOKEN` | optional | Enables "Find on BGG" and "Fill details from BGG" (BoardGameGeek XML API2, Bearer token) |

## Who can sign in (roles)

Sign-in is invite-only with Google. A person can sign in only if their **verified Google email** matches someone on the
**People** page (add a person = invite them) and they are not disabled. Anyone else sees "You're not on the Game Palace guest
list yet". Nobody is ever auto-created, except emails listed in `ADMIN_EMAILS`.

- **Admin**: full access (stays, rooms, cleaning, supplies, events, library, people, settings).
- **Visitor**: lands on `/welcome`, a read-only page with the Palace calendar and the game shelf. They never see private stays,
  host notes, other people's contact details, or any admin page.

Roles and the disabled flag are checked in the database on every request, so promoting, demoting or disabling someone takes
effect immediately. The last admin (and any `ADMIN_EMAILS` account) can't be demoted or disabled.

## Set up Google sign-in (one time, no coding)

You need a Google account and about 10 minutes. Do this once, after you know your Vercel address (you can do the localhost
part first).

1. Go to <https://console.cloud.google.com> and sign in. At the top, click the project picker -> **New project**. Name it
   `Game Palace` -> **Create**, then make sure that project is selected.
2. Open the menu (three lines) -> **APIs & Services** -> **OAuth consent screen** (Google may call this **Google Auth platform**
   -> **Get started**).
   - **App name**: `Game Palace`. **User support email**: your email.
   - **Audience / User type**: choose **External**.
   - **Contact information**: your email. Agree to the policy and **Create**.
3. Still in the consent screen settings, under **Audience** click **Publish app** -> **Confirm** so the status says
   **In production**. (Apps left in "Testing" only allow ~100 hand-added test users and sign-in tokens expire after 7 days.
   Because the app only asks for the basic `openid`, `email` and `profile` permissions, publishing does **not** require Google's
   verification review.)
4. Go to **APIs & Services** -> **Credentials** (or **Clients**) -> **Create credentials** -> **OAuth client ID**.
   - **Application type**: **Web application**. **Name**: `Game Palace web`.
   - **Authorized redirect URIs** -> **Add URI**, add both (replace the second with your real Vercel address):
     - `http://localhost:3000/api/auth/google/callback`
     - `https://<your-vercel-domain>/api/auth/google/callback`
   - **Create**. Copy the **Client ID** and **Client secret**.
5. Put these into the environment (locally in `.env`, and in **Vercel -> Project -> Settings -> Environment Variables**):
   - `GOOGLE_CLIENT_ID` = the Client ID
   - `GOOGLE_CLIENT_SECRET` = the Client secret
   - `APP_URL` = `https://<your-vercel-domain>` on Vercel (`http://localhost:3000` locally)
   - `ADMIN_EMAILS` = your Gmail address (and your fiancée's, comma separated)
   - `SESSION_SECRET` = a long random string
   Redeploy after changing Vercel variables.
6. Open the site, click **Sign in with Google** with an `ADMIN_EMAILS` account. You'll be created as an admin automatically.
   Then add friends on **People** (name + their Google email) to invite them.

If you get `redirect_uri_mismatch`, the address in step 4 doesn't exactly match `APP_URL` + `/api/auth/google/callback`
(check `http` vs `https` and trailing slashes).

## Deploy to Vercel + Neon

1. Create a project at [neon.tech](https://neon.tech) and copy the **pooled connection string**.
2. Push this repo to GitHub and import it in Vercel (framework: Next.js, defaults are fine).
3. In Vercel -> Settings -> Environment Variables add `DATABASE_URL`, `SESSION_SECRET`, `APP_URL`, `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `ADMIN_EMAILS` (see the Google setup above; do **not** set `DEV_LOGIN`) and optionally `BLOB_READ_WRITE_TOKEN` - create a Blob store under Vercel -> Storage - and `BGG_API_TOKEN`).
4. Run the migrations against Neon from your PowerShell, once (and after each schema change):
   ```powershell
   $env:DATABASE_URL = "postgresql://...neon.tech/neondb?sslmode=require"
   npm run db:migrate
   npm run db:seed      # optional demo data
   Remove-Item Env:DATABASE_URL
   ```
5. Deploy. Visit `/login` and click **Sign in with Google** with one of your `ADMIN_EMAILS`.

Note: without `BLOB_READ_WRITE_TOKEN`, uploads go to the server's local disk, which does not persist on Vercel.
Use Blob (or pasted image URLs) in production.

## Calendar feed (Google Calendar)

Open **Settings** and copy the ICS feed URL (`/api/calendar/<secret token>`). In Google Calendar on the web:
**Other calendars -> + -> From URL**, paste it. It contains approved stays, confirmed events, away/not-hosting blocks and open
cleaning tasks. Google refreshes subscribed feeds only every several hours (sometimes up to a day), so new items are not instant.
Treat the URL like a password; "Regenerate URL" in Settings invalidates the old one.

## How it works (short)

- Times are stored as UTC `timestamptz` and shown/entered in the timezone from Settings (default America/New_York).
- `src/lib/rules` is pure and unit tested: `checkStay` (conflict/capacity/dog/allergy/availability warnings),
  `generateCleaningTasks` + `planCleaningSync` (turnover, laundry, pre-arrival reset, post-event, restock), `checkGameRequest`.
  Approving a stay with a `block` warning is refused; `warn` warnings need an explicit "Approve anyway".
- After any stay/event/supply change the cleaning sync removes auto-generated *todo* tasks that no longer apply and adds new ones.
  Done, skipped and manual tasks are never touched.
- `/palace-calendar` is the shared view for friends (never shows private stays); `/calendar` is the room timeline. Visitors get the same
  privacy-filtered data on `/welcome` (built by `src/lib/visitor.ts`, the only way house data reaches a visitor).
- Every admin page calls `requireAdminPage()` and every server action starts with `requireAdmin()` (`src/lib/authz.ts`);
  `tests/authz.test.ts` audits this and exercises the guards against a real database.

## Importing games (no BGG token needed)

**Game library -> Import**: upload the CSV from BoardGameGeek (your collection page -> Export), review the preview, untick anything
you don't want, import. Only games you own and non-expansions are listed by default (toggles available); duplicates (same BGG id or
same name) are skipped. Or paste a list of names, one per line. Once `BGG_API_TOKEN` is set, **Fill details from BGG** fills in
missing players / time / weight / description / image without overwriting anything you entered.

## Roadmap

1. (done) Admin-only stays, rooms, people, calendar, cleaning, supplies, events, availability, ICS, library, Google sign-in and roles, read-only visitor page.
2. Phase 3: visitor portal - open-dates view, request form, who's staying, my stays, change/cancel requests
   (`users`, `stayChangeRequests`, and the reusable `PalaceCalendar` are already modelled).
3. Phase 4: events - friends request a stay attached to an event, propose events, RSVPs (`eventAttendees`).
4. Phase 5: email notifications and two-way Google Calendar sync.
5. Phase 6: extras - house guide, stats, linking events to the Tally expense app by email.
