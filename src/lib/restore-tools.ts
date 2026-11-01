import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { schemaVersionIndex } from "./backup-core";

/** A temp copy of drizzle/ whose journal ends at `tag`, so a fresh database is migrated only to the backup's schema version. */
export function migrationsFolderUpTo(tag: string, root = process.cwd()): string {
  const idx = schemaVersionIndex(tag);
  if (idx < 0) throw new Error(`This backup is from schema version "${tag}", which this version of the app doesn't know. Update the app first.`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gp-restore-"));
  fs.cpSync(path.join(root, "drizzle"), dir, { recursive: true });
  const jp = path.join(dir, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(jp, "utf8"));
  journal.entries = journal.entries.slice(0, idx + 1);
  fs.writeFileSync(jp, JSON.stringify(journal));
  return dir;
}
