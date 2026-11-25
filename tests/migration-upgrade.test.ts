import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");

/** Copy drizzle/ to a temp folder, optionally keeping only the first `count` journal entries. */
function migrationsFolder(count?: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gp-mig-"));
  fs.cpSync(path.join(root, "drizzle"), dir, { recursive: true });
  const jp = path.join(dir, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(jp, "utf8"));
  if (count != null) journal.entries = journal.entries.slice(0, count);
  fs.writeFileSync(jp, JSON.stringify(journal));
  return dir;
}

describe("migration upgrade on a populated database", () => {
  it("applies 0002+ without losing data and with sensible defaults", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);

    // 1. previous version of the schema (0000 + 0001), as deployed
    await migrate(db, { migrationsFolder: migrationsFolder(2) });
    const tables = await client.query<{ tablename: string }>("select tablename from pg_tables where schemaname='public'");
    expect(tables.rows.map((r) => r.tablename)).not.toContain("event_occurrence_overrides");

    // 2. populate with real-looking data
    await client.exec(`
      insert into rooms (name, sleeps) values ('Den', 2), ('Loft', 3);
      insert into users (name, email, role) values ('Ada', 'ada@example.com', 'admin'), ('Alex', 'alex@example.com', 'visitor');
      insert into events (title, kind, start_at, end_at) values ('Game night', 'game_night', '2026-11-06T00:00:00Z', '2026-11-06T04:00:00Z');
      insert into stays (guest_id, room_id, arrive_at, depart_at, status, event_id)
        values (2, 1, '2026-11-05T20:00:00Z', '2026-11-08T16:00:00Z', 'approved', 1);
      insert into cleaning_tasks (title, due_at, auto_generated, auto_key, event_id) values ('Post-event reset: Game night', '2026-11-06T04:00:00Z', true, 'post_event:event:1', 1);
    `);

    // 3. upgrade with the full migration folder
    await migrate(db, { migrationsFolder: migrationsFolder() });

    const ev = await client.query<{ title: string; recurrence: string; recurrence_ends_on: string | null; recurrence_count: number | null }>("select * from events");
    expect(ev.rows).toHaveLength(1);
    expect(ev.rows[0]).toMatchObject({ title: "Game night", recurrence: "none", recurrence_ends_on: null, recurrence_count: null });
    const st = await client.query<{ event_id: number; event_occurrence_start: string | null }>("select * from stays");
    expect(st.rows).toHaveLength(1);
    expect(st.rows[0].event_id).toBe(1);
    expect(st.rows[0].event_occurrence_start).toBeNull();
    const users = await client.query<{ email: string }>("select email from users order by id");
    expect(users.rows.map((u) => u.email)).toEqual(["ada@example.com", "alex@example.com"]);
    expect((await client.query("select * from cleaning_tasks")).rows).toHaveLength(1);

    // new behaviour: email is optional, still unique when present
    await client.exec("insert into users (name) values ('Casey'), ('Dana')");
    await expect(client.exec("insert into users (name, email) values ('Dup', 'ada@example.com')")).rejects.toThrow();
    // overrides table works and cascades with the event
    await client.exec("insert into event_occurrence_overrides (event_id, original_start, status) values (1, '2026-11-06T00:00:00Z', 'cancelled')");
    await expect(client.exec("insert into event_occurrence_overrides (event_id, original_start, status) values (1, '2026-11-06T00:00:00Z', 'cancelled')")).rejects.toThrow();
    await client.exec("delete from events where id = 1");
    expect((await client.query("select * from event_occurrence_overrides")).rows).toHaveLength(0);
    await client.close();
  }, 60000);
});

describe("chores migration (0003) on a populated database", () => {
  it("adds chores tables and the settings column without touching existing rows", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(3) }); // everything before chores
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role) values ('Ada', 'ada@example.com', 'admin');
      insert into rooms (name) values ('Den');
      insert into events (title, start_at, end_at, recurrence) values ('Weekly', '2026-11-06T00:00:00Z', '2026-11-06T04:00:00Z', 'weekly');
      insert into stays (guest_id, arrive_at, depart_at) values (1, '2026-11-05T20:00:00Z', '2026-11-08T16:00:00Z');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder() });
    const st = await client.query<{ house_name: string; include_chores_in_calendar: boolean }>("select * from settings");
    expect(st.rows[0]).toMatchObject({ house_name: "My House", include_chores_in_calendar: true });
    expect((await client.query("select * from chores")).rows).toHaveLength(0); // never seeded by a migration
    expect((await client.query("select * from users")).rows).toHaveLength(1);
    expect((await client.query("select * from events")).rows).toHaveLength(1);
    expect((await client.query("select * from stays")).rows).toHaveLength(1);
    await client.exec("insert into chores (title) values ('Test')");
    await client.exec("insert into chore_completions (chore_id, cost) values (1, 12.5)");
    await client.exec("delete from chores where id = 1");
    expect((await client.query("select * from chore_completions")).rows).toHaveLength(0); // cascade
    await client.close();
  }, 60000);
});

describe("external rooms migration (0004) on a populated database", () => {
  it("keeps every existing room as a house room with unchanged sleeps and the safe visibility default", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(4) });
    await client.exec(`
      insert into users (name, email, role) values ('Ada', 'ada@example.com', 'admin'), ('Alex', 'alex@example.com', 'visitor');
      insert into rooms (name, sleeps, dog_friendly) values ('Den', 2, true), ('Loft', 3, false);
      insert into stays (guest_id, room_id, arrive_at, depart_at, status) values (2, 1, '2026-11-05T20:00:00Z', '2026-11-08T16:00:00Z', 'approved');
      insert into chores (title) values ('Vacuum');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder() });
    const rooms = await client.query<{ name: string; sleeps: number | null; kind: string; details_visibility: string; address: string | null; location_label: string | null }>("select * from rooms order by id");
    expect(rooms.rows.map((r) => [r.name, r.sleeps, r.kind, r.details_visibility, r.address, r.location_label])).toEqual([
      ["Den", 2, "house", "staying_guests", null, null],
      ["Loft", 3, "house", "staying_guests", null, null],
    ]);
    expect((await client.query("select * from stays")).rows).toHaveLength(1);
    expect((await client.query("select * from chores")).rows).toHaveLength(1);
    // external rooms may have unknown capacity; viewers cascade with the room
    await client.exec("insert into rooms (name, kind, sleeps, location_label) values ('Mia', 'external', null, 'Mia''s place')");
    await client.exec("insert into room_detail_viewers (room_id, user_id) values (3, 2)");
    await client.exec("delete from rooms where id = 3");
    expect((await client.query("select * from room_detail_viewers")).rows).toHaveLength(0);
    await client.close();
  }, 60000);
});

describe("guest portal migration (0005) on a populated database", () => {
  it("keeps all existing data, adds safe defaults, and the new tables work", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(5) }); // production as of Phase 2.5
    await client.exec(`
      insert into settings (ics_token, house_name, max_occupancy) values ('tok', 'My House', 7);
      insert into users (name, email, role, phone, partner_user_id) values ('Ada', 'ada@example.com', 'admin', '555', null), ('Alex', 'alex@example.com', 'visitor', null, null);
      insert into rooms (name, sleeps, dog_friendly) values ('Den', 2, true);
      insert into rooms (name, kind, sleeps, location_label, address) values ('Mia', 'external', null, 'Mia''s place', '1 Secret St');
      insert into events (title, start_at, end_at, status, proposed_by_id) values ('Game night', '2026-11-06T00:00:00Z', '2026-11-06T04:00:00Z', 'confirmed', 2);
      insert into event_attendees (event_id, user_id) values (1, 2);
      insert into stays (guest_id, room_id, arrive_at, depart_at, status, visibility, source) values (2, 1, '2026-11-05T20:00:00Z', '2026-11-08T16:00:00Z', 'approved', 'private', 'guest');
      insert into stay_change_requests (stay_id, proposed_cancel, note) values (1, true, 'sorry');
      insert into games (name) values ('Catan');
      insert into game_requests (game_id, requested_by_id, kind, status) values (1, 2, 'suggest', 'pending');
      insert into chores (title) values ('Vacuum');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder() });
    const settings = await client.query<{ house_name: string; max_occupancy: number; guests_can_choose_room: boolean; max_request_nights: number; max_request_ahead_days: number; admin_email_requests: boolean }>("select * from settings");
    expect(settings.rows[0]).toMatchObject({ house_name: "My House", max_occupancy: 7, guests_can_choose_room: true, max_request_nights: 14, max_request_ahead_days: 183, admin_email_requests: true });
    const users = await client.query<{ name: string; phone: string | null; notify_prefs: unknown; calendar_token: string | null; calendar_include_public_events: boolean }>("select * from users order by id");
    expect(users.rows.map((u) => [u.name, u.phone, u.calendar_token])).toEqual([["Ada", "555", null], ["Alex", null, null]]);
    expect(users.rows[0].notify_prefs).toEqual({});
    expect(users.rows[0].calendar_include_public_events).toBe(false);
    const stays = await client.query<{ status: string; visibility: string; stays_elsewhere: boolean; elsewhere_label: string | null; preferred_room_id: number | null }>("select * from stays");
    expect(stays.rows).toEqual([expect.objectContaining({ status: "approved", visibility: "private", stays_elsewhere: false, elsewhere_label: null, preferred_room_id: null })]);
    const chg = await client.query<{ requested_by_id: number | null; decided_at: string | null; status: string }>("select * from stay_change_requests");
    expect(chg.rows[0]).toMatchObject({ requested_by_id: null, decided_at: null, status: "pending" });
    expect((await client.query("select * from game_requests")).rows[0]).toMatchObject({ status: "pending" });
    expect((await client.query("select * from event_attendees")).rows).toHaveLength(1);
    expect((await client.query("select * from rooms")).rows).toHaveLength(2);
    expect((await client.query("select * from chores")).rows).toHaveLength(1);
    for (const t of ["event_rsvps", "request_comments", "notifications", "house_guide_sections", "user_actions"]) expect((await client.query(`select * from ${t}`)).rows, t).toHaveLength(0);
    // new tables behave: uniqueness, cascades
    await client.exec("insert into event_rsvps (event_id, user_id, occurrence_start, rsvp) values (1, 2, '2026-11-06T00:00:00Z', 'yes')");
    await expect(client.exec("insert into event_rsvps (event_id, user_id, occurrence_start, rsvp) values (1, 2, '2026-11-06T00:00:00Z', 'no')")).rejects.toThrow();
    await client.exec("insert into notifications (user_id, kind, title, dedupe_key) values (2, 'x', 'hi', 'k1')");
    await expect(client.exec("insert into notifications (user_id, kind, title, dedupe_key) values (2, 'x', 'hi again', 'k1')")).rejects.toThrow();
    await client.exec("insert into notifications (user_id, kind, title) values (2, 'x', 'no key'), (2, 'x', 'no key 2')"); // nullable dedupe key
    await client.exec("insert into request_comments (subject_type, subject_id, author_id, body) values ('stay', 1, 2, 'hello')");
    await client.exec("delete from events where id = 1");
    expect((await client.query("select * from event_rsvps")).rows).toHaveLength(0); // cascade
    await client.close();
  }, 60000);
});

describe("kitchen / notes / expansions migration (0006) on a populated database", () => {
  it("keeps all existing data, adds safe defaults, and the new tables work", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(6) }); // production as of Phase 3
    await client.exec(`
      insert into settings (ics_token, house_name, max_occupancy) values ('tok', 'My House', 7);
      insert into users (name, email, role, notes) values ('Ada', 'ada@example.com', 'admin', 'old note'), ('Alex', 'alex@example.com', 'visitor', null);
      insert into rooms (name, sleeps) values ('Den', 2);
      insert into stays (guest_id, room_id, arrive_at, depart_at, status, source) values (2, 1, '2026-11-05T20:00:00Z', '2026-11-08T16:00:00Z', 'approved', 'guest');
      insert into games (name, min_players, max_players) values ('Catan', 3, 4), ('Wingspan', 1, 5);
      insert into game_requests (game_id, requested_by_id, kind, status) values (1, 2, 'suggest', 'pending');
      insert into supply_items (name, category, quantity, low_threshold) values ('Coffee', 'kitchen', 1, 1);
      insert into chores (title) values ('Vacuum');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder() });
    expect((await client.query("select * from settings")).rows[0]).toMatchObject({ house_name: "My House", max_occupancy: 7, staples: [] });
    const users = await client.query<{ name: string; notes: string | null; admin_notes: string | null }>("select * from users order by id");
    expect(users.rows.map((u) => [u.name, u.notes, u.admin_notes])).toEqual([["Ada", "old note", null], ["Alex", null, null]]);
    const games = await client.query<{ name: string; parent_game_id: number | null; is_expansion: boolean }>("select * from games order by id");
    expect(games.rows.map((g) => [g.name, g.parent_game_id, g.is_expansion])).toEqual([["Catan", null, false], ["Wingspan", null, false]]);
    expect((await client.query<{ expansion_ids: number[] }>("select * from game_requests")).rows[0]).toMatchObject({ expansion_ids: [], status: "pending" });
    expect((await client.query("select * from stays")).rows).toHaveLength(1);
    expect((await client.query("select * from supply_items")).rows).toHaveLength(1);
    expect((await client.query("select * from chores")).rows).toHaveLength(1);
    for (const t of ["guest_favorites", "recipes", "meal_plan_entries", "grocery_lists", "grocery_items"]) expect((await client.query(`select * from ${t}`)).rows, t).toHaveLength(0);
    // new tables behave
    await client.exec("insert into guest_favorites (user_id, category, item) values (2, 'snack', 'Takis')");
    await client.exec("insert into recipes (name) values ('Tacos')");
    await client.exec("insert into meal_plan_entries (date, recipe_id) values ('2026-11-02', 1)");
    await client.exec("delete from recipes where id = 1");
    expect((await client.query<{ recipe_id: number | null }>("select * from meal_plan_entries")).rows[0].recipe_id).toBeNull(); // set null
    await client.exec("insert into grocery_lists (week_start) values ('2026-11-02')");
    await expect(client.exec("insert into grocery_lists (week_start) values ('2026-11-02')")).rejects.toThrow();
    await client.exec("insert into grocery_items (list_id, name) values (1, 'milk')");
    await client.exec("delete from grocery_lists where id = 1");
    expect((await client.query("select * from grocery_items")).rows).toHaveLength(0); // cascade
    await client.exec("insert into users (name, email, role) values ('Temp', 'temp@example.com', 'visitor')");
    await client.exec("insert into guest_favorites (user_id, category, item) values (3, 'drink', 'Tea')");
    await client.exec("delete from users where id = 3");
    expect((await client.query("select * from guest_favorites where user_id = 3")).rows).toHaveLength(0); // cascade
    // expansions: deleting the base keeps the expansion
    await client.exec("update games set parent_game_id = 1, is_expansion = true where id = 2");
    await client.exec("delete from games where id = 1");
    expect((await client.query<{ parent_game_id: number | null; is_expansion: boolean }>("select * from games where id = 2")).rows[0]).toMatchObject({ parent_game_id: null, is_expansion: true });
    await client.close();
  }, 60000);
});

describe("error alerts migration (0007) on a populated database", () => {
  it("keeps all data; app_errors starts empty and enforces unique fingerprints", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(7) }); // production as of Phase 3b (0000-0006)
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role) values ('Ada', 'ada@example.com', 'admin'), ('Alex', 'alex@example.com', 'visitor');
      insert into rooms (name, sleeps) values ('Den', 2);
      insert into stays (guest_id, room_id, arrive_at, depart_at, status, source) values (2, 1, '2026-11-05T20:00:00Z', '2026-11-08T16:00:00Z', 'approved', 'guest');
      insert into notifications (user_id, kind, title) values (1, 'x', 'hello');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(8) });
    expect((await client.query("select * from users")).rows).toHaveLength(2);
    expect((await client.query("select * from stays")).rows).toHaveLength(1);
    expect((await client.query("select * from notifications")).rows).toHaveLength(1);
    expect((await client.query("select * from app_errors")).rows).toHaveLength(0);
    await client.exec("insert into app_errors (fingerprint, message) values ('f1', 'boom')");
    await expect(client.exec("insert into app_errors (fingerprint, message) values ('f1', 'again')")).rejects.toThrow();
    expect((await client.query<{ count: number; source: string; resolved_at: string | null }>("select * from app_errors")).rows[0]).toMatchObject({ count: 1, source: "server", resolved_at: null });
    await client.close();
  }, 60000);
});

describe("backups migration (0008) on a populated database", () => {
  it("keeps data; backups table starts empty with unique keys", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(8) }); // production as of 0007
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role) values ('Ada', 'ada@example.com', 'admin');
      insert into app_errors (fingerprint, message) values ('f', 'boom');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(9) });
    expect((await client.query("select * from users")).rows).toHaveLength(1);
    expect((await client.query("select * from app_errors")).rows).toHaveLength(1);
    expect((await client.query("select * from backups")).rows).toHaveLength(0);
    await client.exec("insert into backups (key, size) values ('k', 10)");
    await expect(client.exec("insert into backups (key) values ('k')")).rejects.toThrow();
    expect((await client.query<{ status: string; trigger: string; row_counts: unknown }>("select * from backups")).rows[0]).toMatchObject({ status: "ok", trigger: "daily", row_counts: {} });
    await client.close();
  }, 60000);
});

describe("polls migration (0009) on a populated database", () => {
  it("keeps data; poll tables work; comment subject accepts 'poll'; cascades and uniqueness hold", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(9) }); // production as of 0008
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role) values ('Ada', 'ada@example.com', 'admin'), ('Alex', 'alex@example.com', 'visitor');
      insert into events (title, start_at, end_at, status) values ('Game night', '2026-11-06T00:00:00Z', '2026-11-06T04:00:00Z', 'confirmed');
      insert into request_comments (subject_type, subject_id, author_id, body) values ('event', 1, 2, 'hello');
      insert into backups (key) values ('k');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(10) });
    expect((await client.query("select * from events")).rows).toHaveLength(1);
    expect((await client.query("select * from request_comments")).rows).toHaveLength(1);
    for (const t of ["polls", "poll_options", "poll_votes", "poll_invitees"]) expect((await client.query(`select * from ${t}`)).rows, t).toHaveLength(0);
    await client.exec(`
      insert into polls (title, created_by_id) values ('When?', 1);
      insert into poll_options (poll_id, label) values (1, 'A'), (1, 'B');
      insert into poll_invitees (poll_id, user_id) values (1, 2);
      insert into poll_votes (poll_id, option_id, user_id, answer) values (1, 1, 2, 'yes');
      insert into request_comments (subject_type, subject_id, author_id, body) values ('poll', 1, 2, 'Saturday?');
    `);
    expect((await client.query<{ status: string; kind: string; audience: string }>("select * from polls")).rows[0]).toMatchObject({ status: "open", kind: "dates", audience: "everyone_signed_in" });
    await expect(client.exec("insert into poll_votes (poll_id, option_id, user_id, answer) values (1, 1, 2, 'no')")).rejects.toThrow();
    await expect(client.exec("insert into poll_invitees (poll_id, user_id) values (1, 2)")).rejects.toThrow();
    await client.exec("update polls set result_event_id = 1 where id = 1");
    await client.exec("delete from events where id = 1");
    expect((await client.query<{ result_event_id: number | null }>("select * from polls")).rows[0].result_event_id).toBeNull();
    await client.exec("delete from polls where id = 1");
    for (const t of ["poll_options", "poll_votes", "poll_invitees"]) expect((await client.query(`select * from ${t}`)).rows, t).toHaveLength(0);
    await client.close();
  }, 60000);
});

describe("calendar sync migration (0010) on a populated database", () => {
  it("keeps data; events/availability/overrides gain updated_at; 'admins_only' is a valid visibility; sync tables work", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(10) }); // production as of 0009
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role) values ('Ada', 'ada@example.com', 'admin'), ('Alex', 'alex@example.com', 'visitor');
      insert into events (title, start_at, end_at, status, visibility, recurrence) values ('Game night', '2026-11-06T00:00:00Z', '2026-11-06T04:00:00Z', 'confirmed', 'public', 'weekly');
      insert into event_occurrence_overrides (event_id, original_start, status) values (1, '2026-11-13T00:00:00Z', 'cancelled');
      insert into host_availability (kind, start_at, end_at) values ('away', '2026-12-01T00:00:00Z', '2026-12-03T00:00:00Z');
      insert into stays (guest_id, arrive_at, depart_at, status, visibility) values (2, '2026-11-20T00:00:00Z', '2026-11-22T00:00:00Z', 'approved', 'private');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(11) });
    expect((await client.query("select * from events")).rows).toHaveLength(1);
    expect((await client.query<{ visibility: string; updated_at: string | null }>("select visibility, updated_at from events")).rows[0]).toMatchObject({ visibility: "public" });
    for (const t of ["events", "host_availability", "event_occurrence_overrides"]) {
      const r = (await client.query<{ updated_at: string | null }>(`select updated_at from ${t}`)).rows;
      expect(r, t).toHaveLength(1);
      expect(r[0].updated_at, t).not.toBeNull();
    }
    expect((await client.query<{ visibility: string }>("select visibility from stays")).rows[0].visibility).toBe("private");
    await client.exec("update events set visibility = 'admins_only' where id = 1");
    expect((await client.query<{ visibility: string }>("select visibility from events")).rows[0].visibility).toBe("admins_only");
    for (const t of ["calendar_connections", "calendar_event_links", "calendar_outbox", "calendar_sync_log"]) expect((await client.query(`select * from ${t}`)).rows, t).toHaveLength(0);
    await client.exec(`
      insert into calendar_connections (user_id, refresh_token_enc, calendar_id) values (1, 'enc', 'cal');
      insert into calendar_event_links (item_key, google_event_id, hash) values ('stay:1', 'gp1', 'h');
      insert into calendar_outbox (reason) values ('x');
      insert into calendar_sync_log (direction, action) values ('push', 'pushed');
    `);
    await expect(client.exec("insert into calendar_event_links (item_key, google_event_id, hash) values ('stay:1', 'gp2', 'h')")).rejects.toThrow();
    await expect(client.exec("insert into calendar_event_links (item_key, google_event_id, hash) values ('stay:2', 'gp1', 'h')")).rejects.toThrow();
    expect((await client.query<{ include_chores: boolean; shared_with: string[]; needs_reconnect: boolean }>("select * from calendar_connections")).rows[0]).toMatchObject({ include_chores: true, shared_with: [], needs_reconnect: false });
    await client.exec("delete from users where id = 1");
    expect((await client.query<{ user_id: number | null }>("select user_id from calendar_connections")).rows[0].user_id).toBeNull();
    await client.close();
  }, 60000);

  it("a database populated at 0006 climbs through every later migration with its data intact", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(7) }); // production as of 0006
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role) values ('Ada', 'ada@example.com', 'admin'), ('Alex', 'alex@example.com', 'visitor');
      insert into rooms (name, sleeps, kind) values ('Loft', 2, 'house');
      insert into stays (guest_id, room_id, arrive_at, depart_at, status) values (2, 1, '2026-11-20T00:00:00Z', '2026-11-22T00:00:00Z', 'approved');
      insert into events (title, start_at, end_at, status) values ('Game night', '2026-11-06T00:00:00Z', '2026-11-06T04:00:00Z', 'confirmed');
      insert into chores (title) values ('Vacuum');
      insert into games (name) values ('Azul');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(11) });
    for (const [t, n] of [["users", 2], ["rooms", 1], ["stays", 1], ["events", 1], ["chores", 1], ["games", 1], ["settings", 1]] as const) expect((await client.query(`select * from ${t}`)).rows, t).toHaveLength(n);
    await client.close();
  }, 60000);
});

describe("decimal complexity migration (0011) on a populated database", () => {
  it("widens games.complexity to numeric(3,2) keeping every value, and adds the settings flag", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(11) }); // production as of 0010
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into games (name, complexity) values ('Wingspan', 3), ('Codenames', 1), ('Gloomhaven', 5), ('Unrated', null);
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(12) });
    const rows = (await client.query<{ name: string; complexity: string | null }>("select name, complexity from games order by id")).rows;
    expect(rows.map((r) => (r.complexity == null ? null : Number(r.complexity)))).toEqual([3, 1, 5, null]);
    expect(rows[0].complexity).toBe("3.00");
    await client.exec("update games set complexity = 2.45 where name = 'Wingspan'");
    expect(Number((await client.query<{ complexity: string }>("select complexity from games where name = 'Wingspan'")).rows[0].complexity)).toBe(2.45);
    expect((await client.query<{ complexity_refreshed: boolean }>("select complexity_refreshed from settings")).rows[0].complexity_refreshed).toBe(false);
    await client.close();
  }, 60000);
});

describe("BGG refresh + locks migration (0012) on a populated database", () => {
  it("keeps every game, turns sync on only for BGG-linked games, locks nothing, and defaults the weekly refresh off", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(12) }); // production as of 0011
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into games (name, bgg_id, complexity, play_time_minutes, image_url, notes, location) values
        ('Wingspan', 266192, 2.44, 70, 'http://i/w', 'lent to Sam', 'Shelf 1'),
        ('Catan', 13, 2.32, 60, null, null, null),
        ('Home brew', null, 3, 30, null, 'house rules', 'Den');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(13) });
    const rows = (await client.query<{ name: string; bgg_sync: boolean; bgg_locked_fields: string[]; bgg_last_refreshed_at: string | null; year_published: number | null; complexity: string; notes: string | null; location: string | null }>("select * from games order by id")).rows;
    expect(rows.map((r) => [r.name, r.bgg_sync])).toEqual([["Wingspan", true], ["Catan", true], ["Home brew", false]]);
    expect(rows.every((r) => r.bgg_locked_fields.length === 0 && r.bgg_last_refreshed_at == null && r.year_published == null)).toBe(true);
    expect(rows.map((r) => Number(r.complexity))).toEqual([2.44, 2.32, 3]);
    expect(rows[0].notes).toBe("lent to Sam");
    expect(rows[2].location).toBe("Den");
    expect((await client.query<{ bgg_weekly_refresh: boolean }>("select bgg_weekly_refresh from settings")).rows[0].bgg_weekly_refresh).toBe(false);
    await client.exec("insert into bgg_refresh_runs (total_games) values (3)");
    const run = (await client.query<{ status: string; trigger: string; processed_games: number }>("select * from bgg_refresh_runs")).rows[0];
    expect([run.status, run.trigger, run.processed_games]).toEqual(["running", "manual", 0]);
    await client.close();
  }, 60000);
});

describe("spaces + checklists migration (0013) on a populated database", () => {
  it("keeps rooms as guest rooms, chores with an empty checklist, and the new table and enum value work", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(13) }); // production as of 0012
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into rooms (name, kind, sleeps, sort_order) values ('Blue room', 'house', 2, 0), ('Mia place', 'external', null, 1);
      insert into chores (title, area) values ('Clean gutters', 'Outside'), ('Wipe counters', 'Kitchen');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(14) });
    const rooms = (await client.query<{ name: string; kind: string; floor: string | null; space_type: string | null; linked_space_ids: number[]; turnover_checklist: unknown }>("select * from rooms order by id")).rows;
    expect(rooms.map((r) => [r.name, r.kind])).toEqual([["Blue room", "house"], ["Mia place", "external"]]);
    expect(rooms.every((r) => r.floor == null && r.space_type == null && r.linked_space_ids.length === 0 && r.turnover_checklist == null)).toBe(true);
    const chores = (await client.query<{ title: string; area: string; checklist: unknown[] }>("select * from chores order by id")).rows;
    expect(chores.map((c) => [c.title, c.area, c.checklist])).toEqual([["Clean gutters", "Outside", []], ["Wipe counters", "Kitchen", []]]);
    const st = (await client.query<{ turnover_checklist: unknown; pre_arrival_checklist: unknown; space_turnover_checklist: unknown }>("select * from settings")).rows[0];
    expect([st.turnover_checklist, st.pre_arrival_checklist, st.space_turnover_checklist]).toEqual([null, null, null]);
    await client.exec("insert into rooms (name, kind, floor, space_type) values ('Upstairs bathroom', 'space', 'Upstairs', 'bathroom')");
    await client.exec("insert into chore_checklist_progress (chore_id, occurrence_key, item_id) values (1, '2026-11-07', 'a')");
    await expect(client.exec("insert into chore_checklist_progress (chore_id, occurrence_key, item_id) values (1, '2026-11-07', 'a')")).rejects.toThrow();
    await client.exec("delete from chores where id = 1");
    expect((await client.query("select * from chore_checklist_progress")).rows).toHaveLength(0);
    await client.close();
  }, 60000);
});

describe("GPP + preview migration (0014) on a populated database", () => {
  it("keeps users, chores, completions and tasks; nobody is opted in; mode defaults to per_item; the ledger works", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(14) }); // production as of 0013
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role) values ('Ada', 'ada@example.com', 'admin'), ('Vic', 'vic@example.com', 'visitor');
      insert into chores (title, area, checklist) values ('Wipe counters', 'Kitchen', '[{"id":"a","text":"sink"}]'::jsonb);
      insert into chore_completions (chore_id, done_by_user_id, note) values (1, 1, 'done');
      insert into cleaning_tasks (title, kind, due_at, status) values ('Turnover: Blue', 'turnover', now(), 'done');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(15) });
    const users = (await client.query<{ name: string; gpp_enabled: boolean }>("select name, gpp_enabled from users order by id")).rows;
    expect(users.map((u) => [u.name, u.gpp_enabled])).toEqual([["Ada", false], ["Vic", false]]);
    const st = (await client.query<{ points_mode: string; default_points: number; gpp_allow_negative: boolean; gpp_cleaning_points: unknown; gpp_rewards: unknown[] }>("select * from settings")).rows[0];
    expect([st.points_mode, st.default_points, st.gpp_allow_negative, st.gpp_cleaning_points, st.gpp_rewards]).toEqual(["per_item", 10, false, null, []]);
    const ch = (await client.query<{ title: string; points: number | null; points_per_item: number | null; checklist: unknown[] }>("select * from chores")).rows[0];
    expect([ch.title, ch.points, ch.points_per_item, ch.checklist.length]).toEqual(["Wipe counters", null, null, 1]);
    const comp = (await client.query<{ note: string; credited_user_id: number | null; points_awarded: number | null }>("select * from chore_completions")).rows[0];
    expect([comp.note, comp.credited_user_id, comp.points_awarded]).toEqual(["done", null, null]);
    expect((await client.query<{ status: string; credited_user_id: number | null }>("select status, credited_user_id from cleaning_tasks")).rows[0]).toEqual({ status: "done", credited_user_id: null });
    await client.exec("insert into gpp_ledger (user_id, delta, kind, source_type, source_id) values (1, 10, 'earn', 'chore_completion', 1)");
    await client.exec("insert into preview_log (admin_id, target_user_id) values (1, 2)");
    expect((await client.query<{ s: string }>("select sum(delta)::text as s from gpp_ledger")).rows[0].s).toBe("10");
    await client.exec("delete from users where id = 1");
    expect((await client.query("select * from gpp_ledger")).rows).toHaveLength(0); // ledger rows follow their person
    expect((await client.query<{ admin_id: number | null }>("select admin_id from preview_log")).rows[0].admin_id).toBeNull();
    await client.close();
  }, 60000);
});

describe("open sign-up migration (0015) on a populated database", () => {
  it("keeps everything; existing behaviour is unchanged (invite_only, no code, nobody marked as self sign-up)", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(15) }); // production as of 0014
    await client.exec(`
      insert into settings (ics_token, house_name, points_mode) values ('tok', 'My House', 'per_chore');
      insert into users (name, email, role, gpp_enabled) values ('Ada', 'ada@example.com', 'admin', true), ('Vic', 'vic@example.com', 'visitor', false);
      insert into chores (title, area) values ('Wipe counters', 'Kitchen');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(16) });
    const st = (await client.query<{ house_name: string; points_mode: string; signup_mode: string; join_code: string | null }>("select * from settings")).rows[0];
    expect([st.house_name, st.points_mode, st.signup_mode, st.join_code]).toEqual(["My House", "per_chore", "invite_only", null]);
    const users = (await client.query<{ name: string; role: string; gpp_enabled: boolean; joined_via: string | null }>("select * from users order by id")).rows;
    expect(users.map((u) => [u.name, u.role, u.gpp_enabled, u.joined_via])).toEqual([["Ada", "admin", true, null], ["Vic", "visitor", false, null]]);
    expect((await client.query("select * from chores")).rows).toHaveLength(1);
    await client.exec("update settings set signup_mode = 'open', join_code = 'abc'; update users set joined_via = 'signup' where id = 2");
    expect((await client.query<{ s: string }>("select signup_mode as s from settings")).rows[0].s).toBe("open");
    await client.close();
  }, 60000);
});

describe("multi-guest stays migration (0016) on a populated database", () => {
  it("keeps every stay; backfills the primary guest and the partner; the new table enforces one row per member", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(16) }); // production as of 0015
    await client.exec(`
      insert into settings (ics_token) values ('tok');
      insert into users (name, email, role) values ('Ada', 'ada@example.com', 'admin'), ('Vic', 'vic@example.com', 'visitor'), ('Pia', 'pia@example.com', 'visitor');
      insert into rooms (name, sleeps) values ('Den', 2);
      insert into stays (guest_id, partner_guest_id, room_id, arrive_at, depart_at, status, guest_notes) values
        (2, 3, 1, now(), now() + interval '2 days', 'approved', 'couple'),
        (2, null, 1, now() + interval '5 days', now() + interval '6 days', 'requested', 'solo'),
        (3, 3, null, now() + interval '9 days', now() + interval '10 days', 'cancelled', 'self-partner');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(17) });
    const stays = (await client.query<{ id: number; guest_notes: string; status: string }>("select id, guest_notes, status from stays order by id")).rows;
    expect(stays.map((x) => [x.guest_notes, x.status])).toEqual([["couple", "approved"], ["solo", "requested"], ["self-partner", "cancelled"]]);
    const g = (await client.query<{ stay_id: number; user_id: number; is_primary: boolean; sort_order: number }>("select stay_id, user_id, is_primary, sort_order from stay_guests order by stay_id, sort_order")).rows;
    expect(g.map((x) => [x.stay_id, x.user_id, x.is_primary, x.sort_order])).toEqual([[1, 2, true, 0], [1, 3, false, 1], [2, 2, true, 0], [3, 3, true, 0]]);
    // a member can only be on a stay once, any number of different people can be on it, and name-only guests need no account
    await expect(client.exec("insert into stay_guests (stay_id, user_id) values (1, 2)")).rejects.toThrow();
    await client.exec("insert into stay_guests (stay_id, user_id, sort_order) values (1, 1, 2); insert into stay_guests (stay_id, guest_name, sort_order) values (1, 'Pat', 3), (1, 'Quinn', 4)");
    expect((await client.query("select * from stay_guests where stay_id = 1")).rows).toHaveLength(5);
    // deleting a stay removes its guest rows; the stays columns are untouched
    await client.exec("delete from stays where id = 2");
    expect((await client.query("select * from stay_guests where stay_id = 2")).rows).toHaveLength(0);
    expect((await client.query<{ partner_guest_id: number | null }>("select partner_guest_id from stays where id = 1")).rows[0].partner_guest_id).toBe(3);
    await client.close();
  }, 60000);
});

describe("auto-complete migration (0017) on a populated database", () => {
  it("keeps chores, completions, ticks and tasks; the toggle defaults ON and nothing is marked automatic", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(17) }); // production as of 0016
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into chores (title, schedule_type, due_date) values ('Wipe counters', 'one_off', '2026-12-01');
      insert into chore_completions (chore_id, note) values (1, 'done by hand');
      insert into chore_checklist_progress (chore_id, occurrence_key, item_id) values (1, '2026-12-01', 'a');
      insert into cleaning_tasks (title, due_at, status) values ('Old task', now(), 'done');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(18) });
    expect((await client.query<{ a: boolean; h: string }>("select auto_complete_chores as a, house_name as h from settings")).rows[0]).toEqual({ a: true, h: "My House" });
    expect((await client.query<{ n: string | null; a: boolean }>("select note as n, auto_completed as a from chore_completions")).rows).toEqual([{ n: "done by hand", a: false }]);
    expect((await client.query<{ a: boolean; s: string }>("select auto_completed as a, status as s from cleaning_tasks")).rows).toEqual([{ a: false, s: "done" }]);
    expect((await client.query("select * from chore_checklist_progress")).rows).toHaveLength(1);
    await client.close();
  }, 60000);
});

describe("MCP connector migration (0018) on a populated database", () => {
  it("keeps users, stays, chores and settings untouched; the four new tables start empty and work", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(18) }); // production as of 0017
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role) values ('Admin', 'a@example.com', 'admin'), ('Vis', 'v@example.com', 'visitor');
      insert into chores (title, schedule_type, due_date) values ('Wipe counters', 'one_off', '2026-12-01');
      insert into chore_completions (chore_id, note) values (1, 'done by hand');
      insert into stays (guest_id, arrive_at, depart_at, status) values (2, now(), now() + interval '2 days', 'approved');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(19) });
    expect((await client.query("select * from users")).rows).toHaveLength(2);
    expect((await client.query("select * from stays")).rows).toHaveLength(1);
    expect((await client.query<{ h: string }>("select house_name as h from settings")).rows[0].h).toBe("My House");
    expect((await client.query("select * from chore_completions")).rows).toHaveLength(1);
    for (const t of ["oauth_clients", "oauth_codes", "oauth_tokens", "mcp_audit_log"]) expect((await client.query(`select * from ${t}`)).rows).toHaveLength(0);
    await client.exec(`
      insert into oauth_clients (client_id, client_name, redirect_uris) values ('c1', 'Claude', '["https://claude.ai/cb"]');
      insert into oauth_tokens (family_id, access_hash, refresh_hash, client_id, user_id, resource, access_expires_at, refresh_expires_at) values ('f', 'a', 'r', 'c1', 1, 'https://x/api/mcp', now(), now());
      insert into mcp_audit_log (user_id, client_id, tool, write, args_summary, result) values (1, 'c1', 'get_overview', false, '{}', 'ok');
    `);
    await client.exec("delete from users where id = 1"); // removing a person removes their tokens, keeps the log row
    expect((await client.query("select * from oauth_tokens")).rows).toHaveLength(0);
    expect((await client.query<{ u: number | null }>("select user_id as u from mcp_audit_log")).rows).toEqual([{ u: null }]);
    await client.close();
  }, 60000);
});

describe("Tally integration migration (0019) on a populated database", () => {
  it("keeps users, stays, chores and the MCP tables; nobody has Tally access; the log table works", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(19) }); // production as of 0018
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role, notes) values ('Admin', 'a@example.com', 'admin', 'keep me'), ('Vis', null, 'visitor', null);
      insert into stays (guest_id, arrive_at, depart_at, status) values (2, now(), now() + interval '2 days', 'approved');
      insert into stay_guests (stay_id, user_id, is_primary) values (1, 2, true);
      insert into chores (title, schedule_type, due_date) values ('Wipe counters', 'one_off', '2026-12-01');
      insert into oauth_clients (client_id, client_name, redirect_uris) values ('c1', 'Claude', '["https://claude.ai/cb"]');
      insert into mcp_audit_log (user_id, client_id, tool, write, args_summary, result) values (1, 'c1', 'get_overview', false, '{}', 'ok');
    `);
    await migrate(db, { migrationsFolder: migrationsFolder(20) });
    const users = (await client.query<{ n: string; a: boolean; p: string | null; s: string | null; e: string | null; l: Date | null; notes: string | null }>("select name as n, tally_access as a, tally_person_id as p, tally_status as s, tally_error as e, tally_linked_at as l, notes from users order by id")).rows;
    expect(users).toEqual([{ n: "Admin", a: false, p: null, s: null, e: null, l: null, notes: "keep me" }, { n: "Vis", a: false, p: null, s: null, e: null, l: null, notes: null }]);
    expect((await client.query("select * from stays")).rows).toHaveLength(1);
    expect((await client.query("select * from stay_guests")).rows).toHaveLength(1);
    expect((await client.query("select * from chores")).rows).toHaveLength(1);
    expect((await client.query("select * from oauth_clients")).rows).toHaveLength(1);
    expect((await client.query("select * from mcp_audit_log")).rows).toHaveLength(1);
    expect((await client.query("select * from integration_log")).rows).toHaveLength(0);
    await client.exec("insert into integration_log (direction, endpoint, status) values ('in', 'GET /x', 200); update users set tally_access = true, tally_status = 'created', tally_person_id = 't1' where id = 2;");
    expect((await client.query("select * from integration_log")).rows).toHaveLength(1);
    expect((await client.query<{ a: boolean }>("select tally_access as a from users where id = 2")).rows[0].a).toBe(true);
    await client.close();
  }, 60000);
});

describe("Applets migration (0020) on a populated database", () => {
  it("keeps every existing table's rows, creates applet_data empty, enforces uniqueness and cascades with the user", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(20) }); // production as of 0019
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role, notes, tally_access) values ('Admin', 'a@example.com', 'admin', 'keep me', true), ('Vis', null, 'visitor', null, false);
      insert into stays (guest_id, arrive_at, depart_at, status) values (2, now(), now() + interval '2 days', 'approved');
      insert into stay_guests (stay_id, user_id, is_primary) values (1, 2, true);
      insert into chores (title, schedule_type, due_date) values ('Wipe counters', 'one_off', '2026-12-01');
      insert into integration_log (direction, endpoint, status) values ('in', 'GET /x', 200);
    `);
    expect((await client.query("select to_regclass('public.applet_data') as t")).rows[0]).toEqual({ t: null });
    await migrate(db, { migrationsFolder: migrationsFolder(21) });
    expect((await client.query<{ name: string; notes: string | null; tally_access: boolean }>("select name, notes, tally_access from users order by id")).rows).toEqual([{ name: "Admin", notes: "keep me", tally_access: true }, { name: "Vis", notes: null, tally_access: false }]);
    for (const t of ["settings", "stays", "stay_guests", "chores", "integration_log"]) expect((await client.query(`select * from ${t}`)).rows).toHaveLength(1);
    expect((await client.query("select * from applet_data")).rows).toHaveLength(0);
    await client.exec(`insert into applet_data (applet_id, user_id, key, value, size_bytes) values ('token-tracker', 2, 'board', '{"tokens":[]}', 13)`);
    const row = (await client.query<{ version: number }>("select version from applet_data")).rows[0];
    expect(row.version).toBe(1);
    await expect(client.exec(`insert into applet_data (applet_id, user_id, key, value, size_bytes) values ('token-tracker', 2, 'board', '{}', 2)`)).rejects.toThrow();
    await client.exec(`insert into applet_data (applet_id, user_id, key, value, size_bytes) values ('token-tracker', 1, 'board', '{}', 2)`); // same key, another person
    await client.exec("insert into users (name) values ('Temp')");
    await client.exec(`insert into applet_data (applet_id, user_id, key, value, size_bytes) values ('token-tracker', 3, 'board', '{}', 2)`);
    await client.exec("delete from users where id = 3");
    expect((await client.query<{ user_id: number }>("select user_id from applet_data order by user_id")).rows).toEqual([{ user_id: 1 }, { user_id: 2 }]);
    await client.close();
  }, 60000);
});

describe("Chore dependencies + sync-log migration (0021) on a populated database", () => {
  it("keeps every row, adds nullable sync-log columns and an empty chore_dependencies table that cascades with its chores", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(21) }); // production as of 0020
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role, notes, tally_access) values ('Admin', 'a@example.com', 'admin', 'keep me', true), ('Vis', null, 'visitor', null, false);
      insert into stays (guest_id, arrive_at, depart_at, status) values (2, now(), now() + interval '2 days', 'approved');
      insert into chores (title, schedule_type, due_date, checklist) values ('Clip claws', 'one_off', '2026-12-01', '[]'), ('Vacuum', 'one_off', '2026-12-01', '[{"id":"v1","text":"Rug"}]');
      insert into chore_completions (chore_id, note) values (1, 'done by hand');
      insert into calendar_sync_log (direction, action, item_key, detail, ok) values ('push', 'insert', 'chore:1', 'Google Calendar POST failed (409): duplicate', false);
      insert into applet_data (applet_id, user_id, key, value, size_bytes) values ('token-tracker', 2, 'board', '{}', 2);
    `);
    expect((await client.query("select to_regclass('public.chore_dependencies') as t")).rows[0]).toEqual({ t: null });
    await migrate(db, { migrationsFolder: migrationsFolder() });
    for (const t of ["settings", "stays", "chores", "chore_completions", "calendar_sync_log", "applet_data"]) expect((await client.query(`select * from ${t}`)).rows).toHaveLength(t === "chores" ? 2 : 1);
    expect((await client.query<{ name: string; notes: string | null }>("select name, notes from users order by id")).rows).toEqual([{ name: "Admin", notes: "keep me" }, { name: "Vis", notes: null }]);
    expect((await client.query<{ s: number | null; r: string | null; e: string }>("select http_status as s, reason as r, detail as e from calendar_sync_log")).rows).toEqual([{ s: null, r: null, e: "Google Calendar POST failed (409): duplicate" }]);
    expect((await client.query("select * from chore_dependencies")).rows).toHaveLength(0);
    await client.exec(`
      insert into chore_dependencies (chore_id, item_id, depends_on_chore_id, depends_on_item_id) values (2, 'v1', 1, null);
      insert into calendar_sync_log (direction, action, item_key, ok, http_status, reason) values ('push', 'insert', 'chore:2', false, 409, 'duplicate');
    `);
    expect((await client.query("select * from chore_dependencies")).rows).toHaveLength(1);
    await client.exec("delete from chores where id = 1"); // deleting the earlier chore removes the link, not the later chore
    expect((await client.query("select * from chore_dependencies")).rows).toHaveLength(0);
    expect((await client.query("select * from chores")).rows).toHaveLength(1);
    await client.close();
  }, 60000);
});

describe("Knowledge base + assistant migration (0022) on a populated database", () => {
  it("keeps every row, adds empty new tables, and the generated search column works with its IMMUTABLE helper", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: migrationsFolder(22) }); // production as of 0021
    await client.exec(`
      insert into settings (ics_token, house_name) values ('tok', 'My House');
      insert into users (name, email, role) values ('Admin', 'a@example.com', 'admin'), ('Vis', 'v@example.com', 'visitor');
      insert into house_guide_sections (title, body, visibility) values ('Wi-Fi', 'palace-guest', 'everyone_signed_in');
      insert into stays (guest_id, arrive_at, depart_at, status) values (2, now(), now() + interval '2 days', 'approved');
    `);
    expect((await client.query("select to_regclass('public.brain_notes') as t")).rows[0]).toEqual({ t: null });
    await migrate(db, { migrationsFolder: migrationsFolder() });
    for (const t of ["settings", "house_guide_sections", "stays"]) expect((await client.query(`select * from ${t}`)).rows).toHaveLength(1);
    expect((await client.query("select * from users")).rows).toHaveLength(2);
    for (const t of ["brain_notes", "brain_tabs", "chat_conversations", "chat_messages", "chat_actions", "ai_usage"]) expect((await client.query(`select * from ${t}`)).rows).toHaveLength(0);
    await client.exec(`insert into brain_notes (title, body, tags) values ('Wi-Fi', 'password on the fridge', '{house,wifi}'), ('Other', 'nothing here', '{}')`);
    const hit = await client.query<{ title: string; vis: string }>("select title, visibility as vis from brain_notes where search @@ websearch_to_tsquery('english', $1)", ["fridge"]);
    expect(hit.rows).toEqual([{ title: "Wi-Fi", vis: "admins_only" }]);
    expect((await client.query("select title from brain_notes where search @@ websearch_to_tsquery('english', $1)", ["wifi"])).rows).toHaveLength(1); // tags are searchable
    await client.exec("delete from users where id = 1"); // deleting the author keeps the note
    expect((await client.query("select * from brain_notes")).rows).toHaveLength(2);
    await client.close();
  }, 60000);
});

describe("migrations 0002-0022 are additive", () => {
  it("0022 only creates one helper function, one enum, tables, their keys and indexes", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0022_knowledge_base_assistant.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.replace(/^--.*\n/gm, "").trim()).filter(Boolean);
    expect(stmts.every((x) => /^(CREATE OR REPLACE FUNCTION brain_tags_text|CREATE TYPE "public"\."chat_action_status"|CREATE TABLE "(ai_usage|brain_notes|brain_tabs|chat_actions|chat_conversations|chat_messages)"|ALTER TABLE "(ai_usage|brain_notes|chat_actions|chat_conversations|chat_messages)" ADD CONSTRAINT|CREATE INDEX ")/.test(x))).toBe(true);
    expect(sql).not.toMatch(/\b(DROP|TRUNCATE|DELETE FROM|RENAME)\b/i);
  });
  it("0021 only creates one table, its keys and indexes, and adds nullable columns", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0021_chore_dependencies_sync_log.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts.every((x) => /^(CREATE TABLE "chore_dependencies"|ALTER TABLE "calendar_sync_log" ADD COLUMN "(http_status|reason)" (integer|text);|ALTER TABLE "chore_dependencies" ADD CONSTRAINT|CREATE INDEX "chore_dependencies_)/.test(x))).toBe(true);
  });
  it("0020 only creates the applet_data table, its foreign key and its index", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0020_applet_data.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts.every((x) => /^(CREATE TABLE "applet_data"|ALTER TABLE "applet_data" ADD CONSTRAINT|CREATE INDEX "applet_data_user_idx")/.test(x))).toBe(true);
  });
  it("0019 only creates a table and adds nullable or defaulted columns", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0019_tally_integration.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts).toHaveLength(6);
    expect(stmts.every((x) => /^(CREATE TABLE "integration_log"|ALTER TABLE "users" ADD COLUMN "tally_\w+" (boolean DEFAULT false NOT NULL|text|timestamp with time zone);?)/.test(x))).toBe(true);
  });
  it("0018 only creates tables, indexes and foreign keys", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0018_mcp_connector.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts.every((x) => /^(CREATE TABLE "(oauth_clients|oauth_codes|oauth_tokens|mcp_audit_log)"|ALTER TABLE "\w+" ADD CONSTRAINT|CREATE (UNIQUE )?INDEX )/.test(x))).toBe(true);
  });
  it("0017 only adds three defaulted boolean columns", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0017_auto_complete_chores.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts).toHaveLength(3);
    expect(stmts.every((x) => /^ALTER TABLE "(chore_completions|cleaning_tasks|settings)" ADD COLUMN "\w+" boolean DEFAULT (false|true) NOT NULL;?$/.test(x))).toBe(true);
  });
  it("0016 only creates a table, an index and constraints, and backfills it with INSERT ... SELECT", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0016_multi_guest_stays.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts.every((x) => /^(CREATE TABLE "stay_guests"|ALTER TABLE "stay_guests" ADD CONSTRAINT|CREATE INDEX "stay_guests_user_idx"|INSERT INTO "stay_guests" )/.test(x))).toBe(true);
    expect(stmts.filter((x) => x.startsWith("INSERT"))).toHaveLength(2);
  });
  it("0015 only adds three nullable-or-defaulted columns", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0015_open_signup.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts).toHaveLength(3);
    expect(stmts.every((x) => /^ALTER TABLE "(settings|users)" ADD COLUMN "\w+" text( DEFAULT 'invite_only' NOT NULL)?;?$/.test(x))).toBe(true);
  });
  it("0014 only creates tables and indexes, adds columns and foreign keys", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0014_gpp_preview.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts.every((x) => /^(CREATE TABLE|CREATE INDEX|ALTER TABLE "\w+" ADD (COLUMN|CONSTRAINT))/.test(x))).toBe(true);
  });
  it("0013 only adds an enum value, a table, columns and foreign keys", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0013_spaces_checklists.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts.every((x) => /^(ALTER TYPE "public"\."room_kind" ADD VALUE|CREATE TABLE|ALTER TABLE "\w+" ADD (COLUMN|CONSTRAINT))/.test(x))).toBe(true);
    expect(stmts).toHaveLength(12);
  });
  it("0012 only creates a table, adds columns, and switches sync on for games that already have a BGG id", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0012_bgg_refresh_locks.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts.map((x) => x.split(/\s+/).slice(0, 3).join(" "))).toEqual(["CREATE TABLE \"bgg_refresh_runs\"", "ALTER TABLE \"games\"", "ALTER TABLE \"games\"", "ALTER TABLE \"games\"", "ALTER TABLE \"games\"", "ALTER TABLE \"settings\"", "UPDATE \"games\" SET"]);
    expect(stmts.filter((x) => /^ALTER TABLE/.test(x)).every((x) => /ADD COLUMN/.test(x))).toBe(true);
    expect(stmts[stmts.length - 1]).toBe('UPDATE "games" SET "bgg_sync" = true WHERE "bgg_id" IS NOT NULL;');
  });
  it.each(["0002_giant_valkyrie.sql", "0003_chores.sql", "0004_external_rooms.sql", "0005_guest_portal.sql", "0006_kitchen_notes_expansions.sql", "0007_app_errors.sql", "0008_backups.sql", "0009_polls.sql", "0010_calendar_sync.sql", "0011_decimal_complexity.sql", "0012_bgg_refresh_locks.sql", "0013_spaces_checklists.sql", "0014_gpp_preview.sql", "0015_open_signup.sql", "0016_multi_guest_stays.sql", "0017_auto_complete_chores.sql", "0018_mcp_connector.sql", "0019_tally_integration.sql", "0020_applet_data.sql", "0021_chore_dependencies_sync_log.sql", "0022_knowledge_base_assistant.sql"])("%s contains no destructive statements", (file) => {
    const sql = fs.readFileSync(path.join(root, "drizzle", file), "utf8");
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN|TYPE)|DELETE\s+FROM|TRUNCATE/i);
  });
  it("0011 only widens one column (integer -> numeric(3,2)) and adds one column", () => {
    const sql = fs.readFileSync(path.join(root, "drizzle", "0011_decimal_complexity.sql"), "utf8");
    const stmts = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(stmts).toEqual([
      'ALTER TABLE "games" ALTER COLUMN "complexity" SET DATA TYPE numeric(3, 2);',
      'ALTER TABLE "settings" ADD COLUMN "complexity_refreshed" boolean DEFAULT false NOT NULL;',
    ]);
  });
});
