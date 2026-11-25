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
| `RESEND_API_KEY` / `EMAIL_FROM` | optional | Turns on email notifications through [Resend](https://resend.com), e.g. `EMAIL_FROM="Game Palace <palace@yourdomain.com>"`. Without both, the app only uses the in-app notification bell and never errors |
| `APP_ENCRYPTION_KEY` | for Google Calendar sync | 32-byte key (64 hex characters or base64) that encrypts the saved Google refresh token. See "Two-way Google Calendar sync" |
| `BACKUP_ENCRYPTION_KEY` | production | 32-byte key (64 hex characters or base64) that encrypts the daily backups. Without it no backups are made and you get an alert. See "Backups" |
| `CRON_SECRET` | production | Random string. Vercel sends it as `Authorization: Bearer ...` to `/api/cron/daily`; the route refuses anything else. Without it the daily job simply never runs |
| `TALLY_LINK_SECRET` | optional | Shared secret (32+ random characters) for the Tally link. Put the same value in Tally as `GAME_PALACE_LINK_SECRET`. Unset = the Tally integration is off and its endpoints answer 404 |
| `TALLY_BASE_URL` | optional | Where Tally lives. Default `https://tally.chiyoung.kim` |
| `ANTHROPIC_API_KEY` | optional | Turns on "Ask the house" (/ask) and auto-tag suggestions in Brain. Unset = both are hidden from guests; admins see "Add ANTHROPIC_API_KEY in Vercel to turn this on" |
| `AI_MODEL` | optional | Model used by the assistant. Default `claude-haiku-5-5` |
| `AI_MONTHLY_BUDGET_USD` | optional | Hard monthly spend cap in US dollars. Default `10`. When it is reached the assistant says it is out of juice until next month |
| `AI_PRICE_INPUT` / `AI_PRICE_OUTPUT` / `AI_PRICE_CACHE_WRITE` / `AI_PRICE_CACHE_READ` | optional | Dollars per million tokens used to work out spend. Defaults `0.10` / `0.50` / `0.125` / `0.01`. A single call with more than 100,000 prompt tokens is charged 5x. Check these against Anthropic's current price list for your model |
| `AI_FAKE_MODEL` | dev only | `1` = a scripted fake model for tests and demos. Works only when `NODE_ENV` is not `production` and never on Vercel |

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

## Email notifications (Resend + Namecheap DNS)

Email is optional. Everything also appears in the in-app bell (`/notifications`), so you can skip this and add it later.

1. Create a free account at [resend.com](https://resend.com) and open **Domains -> Add Domain**. Use a subdomain you own, e.g. `mail.yourdomain.com`
   (keeps your normal email untouched).
2. Resend shows a few DNS records (usually two TXT records for SPF/DKIM and an MX record for bounces, plus an optional DMARC TXT).
   In **Namecheap -> Domain List -> Manage -> Advanced DNS -> Add New Record**, add each one exactly as shown: *Type*, *Host*
   (Namecheap wants only the part before your domain, e.g. `resend._domainkey.mail` or `send.mail`), and *Value*. Leave TTL on Automatic.
   Don't paste the full domain into Host, and keep any value that starts with `v=` or `p=` exactly as given (no extra quotes).
3. Back in Resend click **Verify**. It can take a few minutes (rarely a few hours) for DNS to spread.
4. **API Keys -> Create API Key** (permission: *Sending access*). Copy it once.
5. In Vercel -> Settings -> Environment Variables add `RESEND_API_KEY` (the key) and `EMAIL_FROM` (`Game Palace <palace@mail.yourdomain.com>`;
   the address must be on the verified domain). Redeploy.
6. In the app: **Settings -> Guest requests** lets you choose which emails admins get; guests choose theirs under **Profile**.

Emails are plain text with one link back to the app (built from `APP_URL`). A failed send never breaks a request: the in-app notice is still created.

## Error alerts

Nothing to sign up for. Errors from the server, the browser and the daily jobs are recorded (messages are scrubbed of emails and tokens; request bodies and cookies are never stored) and grouped by cause under **Settings > Errors**. You get a bell notification (and an email if Resend is set up) the first time something breaks, again if it comes back after you marked it resolved, and at most once an hour otherwise. The daily digest says how many errors happened in the last 24 hours, and the dashboard shows a red line while any are unresolved.

## Backups

Every day (inside the existing daily cron, so no extra cron entry) the app exports every table to JSON, gzips it, encrypts it with AES-256-GCM and uploads it to Vercel Blob under a random path. It keeps the last 14 days, 8 Sundays and 12 first-of-the-month backups and removes the rest. See them, download one (decrypted for you) or press **Back up now** at **Settings > Backups**.

**One-time setup**

1. Make a key. In PowerShell (or any terminal with Node):
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
2. Vercel > your project > Settings > Environment Variables: add `BACKUP_ENCRYPTION_KEY` with that value (Production), then redeploy.
3. **Save a copy of the key in your password manager.** Without it the backups cannot be read, by you or anyone else. If the key is missing the app makes no backup and sends you an alert.
4. Vercel Blob must be connected to the project (it already is for game photos).

**Restore into a new Neon database or branch** (never over live data)

1. In Neon create a new, empty branch or database and copy its connection string.
2. In the project folder put it in `.env` as `DATABASE_URL=...`.
3. Download the backup from Settings > Backups (that file is already decrypted), then run:
   `npm run db:restore -- C:\path\to\game-palace-backup-2026-11-01.json.gz`
   If you have the raw encrypted file instead, set `BACKUP_ENCRYPTION_KEY` and add `--decrypt`.
4. The script migrates the empty database to the backup's schema version, inserts every table in the right order and fixes the id counters. It refuses a database that already has rows unless you add `--force`.
5. Point Vercel's `DATABASE_URL` at the new database and redeploy.

`npm run db:export` writes a plain (unencrypted) JSON dump of the local or configured database, for your own use.

## Polls

Admins create polls at **Polls** (dates or free options, optional deadline, everyone or chosen people). Friends vote Yes / If need be / No on **Polls** in their portal, or suggest a poll that lands in your Requests inbox. **Close and schedule** turns the winning date into an event and RSVPs the people who said yes. Open polls past their deadline close in the daily job, and people who have not voted get one reminder.

## Two-way Google Calendar sync

Admins can connect a dedicated calendar called **Game Palace** in Google Calendar. The app creates that calendar itself and only has access to calendars it created, not the rest of your Google Calendar (permission `calendar.app.created`).

- App to Google: approved stays ("Alex · Library Loft"), confirmed events (each date on its own), away / not hosting blocks, and optionally chores as all-day items. Window: 30 days back to 180 days ahead.
- Google to app: moving or deleting an event or an away block in Google changes it in the app. Stays are controlled by the app: edit or delete one in Google and it is put back, and admins get a notice. Deleting a chore day in Google means "skip this time". New events you add to the Game Palace calendar in Google are imported as admins-only events; a title starting "Away" or a plane becomes an away block, "Not hosting" a not-hosting block. A repeating event keeps its repeat rule when it maps to weekly / every 2 weeks / monthly; otherwise it is brought in as dated copies for the next 180 days. Either way the Google series is replaced by one event per date, owned by the app.
- If both sides changed the same thing, the later edit wins and **Settings > Google Calendar** logs it.
- Your ICS feed keeps working as before.

**One-time setup (about 10 minutes, after Google sign-in already works)**

1. Google Cloud Console, same project as sign-in: **APIs & Services > Library > Google Calendar API > Enable**.
2. **OAuth consent screen (Google Auth platform) > Data access > Add or remove scopes**: add `https://www.googleapis.com/auth/calendar.app.created` and save.
3. **Credentials > your OAuth client > Authorized redirect URIs**: add `https://<your-vercel-domain>/api/google-calendar/callback` (and `http://localhost:3000/api/google-calendar/callback` for local testing).
4. Make an encryption key (PowerShell): `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. In Vercel add it as `APP_ENCRYPTION_KEY` (Production) and redeploy. Keep a copy in your password manager; without it the saved Google sign-in cannot be read and you would just reconnect. (`BACKUP_ENCRYPTION_KEY` is a different key; generate that one the same way if you have not already.)
5. Vercel Blob must be connected for backups (it already is). Vercel Cron is unchanged: the existing daily job also syncs the calendar and renews the notification channel.
6. In the app: **Settings > Google Calendar > Connect Google Calendar**. This scope is "sensitive" and the app is not verified by Google, so you will see an **unverified app** screen the first time. That is expected for a private app: click **Advanced**, then **Go to Game Palace (unsafe)**, and keep the calendar permission ticked. Only admins can do this; each connection is a single shared calendar.
7. To let the other admin see and edit it, use **Share with another admin** on the same page. If Google refuses to let the app share, the page tells you the manual steps (Google Calendar > the calendar's settings > Share with specific people).

**What triggers a sync:** right after you change something in the app (best effort, in the background); Google's push notifications (only on the https address); when an admin opens the dashboard or calendar and the last sync is over 5 minutes old; **Sync now**; and the daily job, which also retries anything that failed. Failures show on the page, in **Settings > Errors**, and in your alerts.

**If the page says "N calendar events could not be pushed"**, open the sync log: each failed item shows Google's status and reason (for example `409 duplicate`, `403 rateLimitExceeded`). Duplicate-id answers are now handled automatically (the existing event is updated, or brought back if it was deleted in Google), so a repeating message with events already in Google should stop after the next sync. Press **Sync now** once after updating.

**Disconnect** (on the same page) revokes the app's access at Google and deletes the saved token. The calendar stays in Google; delete it there if you do not want it.

## Daily reminders (Vercel Cron)

`vercel.json` schedules `/api/cron/daily` once a day at 12:00 UTC (the Hobby plan allows one run per day). It sends each guest (and partner)
an arrival reminder the day before they arrive, with a link to the house guide, and gives admins one digest: pending requests, today's
arrivals and departures, and chores due. It is idempotent: running it twice in a day sends nothing twice.
Set `CRON_SECRET` in Vercel and it just works; to try it by hand:

```powershell
curl.exe -H "Authorization: Bearer YOUR_CRON_SECRET" https://your-app.vercel.app/api/cron/daily
```

## Guest portal (Phase 3)

Friends sign in with Google and land on **Home**: their next stay with a countdown, anything waiting on the hosts, who is in town this week,
and upcoming events with one-tap RSVPs. From the bottom tabs on a phone they can see availability (Open / Limited / Full / Hosts away /
Not hosting), request a stay (with a partner, a dog, a preferred room or "staying elsewhere", an event, extras), change or cancel an approved
stay, message the hosts on any request, read the **House guide**, browse and reserve games, propose events, and subscribe to a personal
calendar link from **Profile**. Hosts handle all of it in one **Requests** inbox (badge in the nav) with live rule warnings; edit the
house guide at **House guide**, and tune limits in **Settings -> Guest requests**.

Privacy: private stays count toward capacity but never show a name; addresses and door codes only reach people the rules allow
(`canSeeRoomDetails`, `canSeeGuideSection`); visitors only ever read house data through `src/lib/portal-data.ts` / `src/lib/visitor.ts`.

## Private notes, Kitchen and game expansions (Phase 3b)

- **Private notes (admins only):** on a person's page, "Private notes (only admins see this)" holds free-form notes and favorites (snacks, drinks, food). They show for admins on the stay page, the requests inbox and the dashboard ("Alex likes: LaCroix (lime), Takis"). Visitors never see them, not even on their own profile, and they are never in notifications, emails or calendar feeds. The older `notes` field on a person is treated the same way.
- **Kitchen (admins only):** Meal plan, Recipes and Groceries. Type recipe ingredients one per line ("2 lb chicken thighs"). The week view suggests a headcount per day (you two plus approved guests). "Generate list" builds the shopping list from the plan, guest favorites, low kitchen supplies and your staples; regenerating keeps your own items and anything already checked.
- **Expansions:** link an expansion to its base game ("This is an expansion of..." on the game form, or "Find expansions" on the Game library page). Expansions stack behind the base on the shelf. The BGG CSV import now brings expansions in by default. Migration 0006 is additive only.

## Chores: "Do after…"

In **Chores > All chores**, a chore or one checklist item can be set to "Do after…" another chore or item (search by name). On **This week**, while the earlier task is due or overdue and not done, the later one shows an amber note linking to it, and the earlier one shows "Do before: …"; when both are due the same day the earlier one is listed first. Nothing is blocked: ticking the later item anyway just shows a quiet "hasn't been done yet" line. The note disappears by itself once the earlier task is done, snoozed or skipped. A loop (A after B after A) is refused when you save. In bulk import a task can end with `(after: Clip claws)`; names are matched ignoring case, and anything that doesn't match is still imported, with a warning in the preview.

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

## Use the Game Palace from Claude (MCP connector)

The app includes an MCP server, so an admin can ask Claude things like "who is staying next weekend?" or "add milk and eggs to the grocery list" and have it happen.

**Add it in Claude**
1. Sign in to the Game Palace as an admin and open **Settings, Claude connector**. Copy the connector URL (it is `APP_URL` plus `/api/mcp`, so make sure `APP_URL` is your real https address).
2. In Claude, open Settings, Connectors, **Add custom connector**, paste the URL and save.
3. Press **Connect**. You sign in to the Game Palace if needed and see "Allow Claude to read and update the Game Palace as you?". Choose **Allow**.

**What it can do**: read stays, availability, rooms, people, pending requests, this week's chores (with checklist items), groceries, recipes, the meal plan, games, events, polls and points. It can add or change: stays (approved or as a request), tick or complete chores, snooze chores, grocery items, regenerate the grocery list, recipes, meal plans, events, polls and games (BoardGameGeek lookup when `BGG_API_TOKEN` is set). Every change re-checks the same house rules as the app and returns any warnings.

**What it cannot do**: approve or decline requests, delete anything, spend or adjust points, change people, roles or settings, turn sign-up on or off, use Preview as, or touch backups. Do those in the app.

**Safety**: only admins can connect, and Claude acts as that admin. If the person is demoted or disabled the connector stops working on the very next call. Text written by guests is returned to Claude in fields marked as untrusted data. Limits are 120 calls and 30 changes per 10 minutes per connection. Tokens are stored only as hashes (access tokens last 1 hour, refresh tokens 30 days and rotate).

**Revoke**: Settings, Claude connector, **Revoke** next to the app. The same page shows the last 50 things Claude did. You can also remove the connector in Claude.

**Honest caveat**: this was built to the MCP authorization spec (OAuth 2.1 with PKCE, dynamic client registration, protected-resource metadata) and tested end to end with the official MCP SDK client against the route handlers in automated tests. It has not been tested against the real Claude connector round trip, because that needs the deployed https URL. If Connect fails, check that `APP_URL` is exactly the address Claude reaches.

## Brain and "Ask the house"

**Brain** (`/brain`, admins only) is a notebook. Type a note, press Ctrl/Cmd+Enter to save (Ctrl/Cmd+M jumps to the box; some browsers keep Cmd+M for themselves, so click the box if it does not respond). Tags, search (words, "exact phrase", -exclude), tabs (All, Untagged, Shared, Pinned, Archived plus saved tabs shared by all admins), pin, archive, delete, and bulk actions.

Each note says who can read it: **Only admins** (default), **Guests staying now** (people with an approved stay in a house room, from approval until a day after they leave) or **Everyone signed in**. Notes that are not "Only admins" appear on the guest House guide under "From the hosts". Only-admins notes are never shown to guests, in the assistant, in the MCP connector or in any API. Use "Preview as" to check what a guest sees.

**Ask the house** (`/ask`, everyone signed in) is a chat assistant. Guests get a small set of tools that do exactly what the guest pages do (their stays, availability, events, games, house guide and exposed notes, their points; request a stay, RSVP, request a game). Admins also get every MCP tool plus note search. The assistant never changes anything without a Confirm tap (a pending change expires after 15 minutes). Limits: 8 tool steps per answer, 1024 output tokens, 4000 characters per message, 30 messages an hour per guest and 120 per admin. Chats are private to the person, are not included in backups, and AI spend is shown to admins on /brain and /ask.

Auto-tag ("Suggest tags", and the optional "auto-tag on save" switch) uses the same key and counts toward the same monthly budget.

## Tally link (split costs after a trip)

Game Palace can hand people and trips to Tally, the cost-splitting app (both apps follow `INTEGRATION-CONTRACT.md`).
1. Make a secret (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) and set it as `TALLY_LINK_SECRET` here and as `GAME_PALACE_LINK_SECRET` in Tally. Set `TALLY_BASE_URL` if Tally isn't at the default address. Redeploy both.
2. Settings, **Integrations** shows whether the secret and address are set. "Test connection" only checks this app's own settings; the real end-to-end test is giving one person access (next step).
3. Open a person under **People** and switch on **Give Tally access** (or tick several on the People page and press "Give Tally access to selected"). Tally creates their account (they sign in to Tally with Google using the same email), links an existing one, or, for people without an email, creates a "ghost" so their share is still tracked. Switching it off only clears the flag here; nothing is removed in Tally.
4. Tally can then ask the Game Palace who was at a stay or event. Those requests are signed (HMAC-SHA256, 5 minute window, replays refused) and return only names, emails, titles, dates and the place. Never notes, addresses or comments. A non-admin only ever sees trips they were part of; admins see all approved stays and confirmed events.

The last 20 calls in either direction (status only, no contents) are listed on the Integrations page. Failures raise the usual error alert.

When `TALLY_LINK_SECRET` is set (address: `TALLY_BASE_URL`, default `https://tally.chiyoung.kim`), a small **Game Palace | Tally** switcher appears in the navigation (visitors need Tally access), and **Split this in Tally** buttons appear on stays, events, scheduled polls, the grocery list, supplies and chore history entries that have a cost. They open Tally in a new tab with the occasion, date, amount (when known) and the people already filled in; Tally never saves anything by itself.

## Roadmap

1. (done) Admin-only stays, rooms, people, calendar, cleaning, supplies, events, availability, ICS, library, Google sign-in and roles, read-only visitor page.
2. (done) Phase 3: guest portal - availability, stay requests, change/cancel, messages, house guide, RSVPs, game requests, notifications, daily cron.
3. Later: push notifications, photo sharing, shared shopping list for visits.
4. (done) Email notifications, error alerts, encrypted backups, event polls and two-way Google Calendar sync.
5. Phase 6: extras - house guide, stats, linking events to the Tally expense app by email.


## Refresh from BoardGameGeek (per-field locks)

- `src/lib/bgg-fields.ts` is the single registry of BGG-sourced fields (name, year, players, play time, complexity, description, image, expansion flag, base game). Adding a field later is one column plus one registry entry.
- Saving the game form with one of those fields changed locks it (lock icon, "Reset to BGG" on the form). Refresh and "Fill details" never write a locked field. Games have a "Keep in sync with BGG" switch.
- Game library > "Refresh from BGG" runs in the background (batches of 20 ids, about 1.1s apart, fresh data), with progress and a per-game diff of the last run. BGG answering 202/429 twice stops the run with a clear status and an error alert.
- Settings > BoardGameGeek > "Weekly automatic BGG refresh" is OFF by default; when on, the daily cron refreshes about 1/7 of synced games per day.
- `BGG_API_BASE` is a test-only override for the BGG URL; never set it in production.

## Tools (Token Tracker and friends)

Everyone who is signed in gets a **Tools** menu. The first tool is the **Token Tracker** for Magic: The Gathering games: tokens, stacks, counters, attachments, graveyard, saved tokens and several named boards. What you save is private to you (hosts can't open it, and it is left out of backups) and is stored on the server, so it follows you between your phone and laptop. **Profile > My tool data** shows how much you've saved and lets you export or delete it. Settings shows hosts totals only. Card art comes from Scryfall through the app; if it's down you see "Art unavailable — retry". New tools are added in `src/lib/applets/registry.ts` plus a component in `src/applets/<id>/`.
