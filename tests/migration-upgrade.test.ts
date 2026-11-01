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

describe("migrations 0002-0005 are additive", () => {
  it.each(["0002_giant_valkyrie.sql", "0003_chores.sql", "0004_external_rooms.sql", "0005_guest_portal.sql"])("%s contains no destructive statements", (file) => {
    const sql = fs.readFileSync(path.join(root, "drizzle", file), "utf8");
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN|TYPE)|DELETE\s+FROM|TRUNCATE/i);
  });
});
