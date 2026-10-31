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

describe("migrations 0002 and 0003 are additive", () => {
  it.each(["0002_giant_valkyrie.sql", "0003_chores.sql"])("%s contains no destructive statements", (file) => {
    const sql = fs.readFileSync(path.join(root, "drizzle", file), "utf8");
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN|TYPE)|DELETE\s+FROM|TRUNCATE/i);
  });
});
