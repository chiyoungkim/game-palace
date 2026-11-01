import "dotenv/config";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { getDb } from "../src/db";
import { exportDatabase } from "../src/lib/backup-core";

/** npm run db:export [-- out.json] [--gzip]: a plain (unencrypted) JSON dump of every table, for local use. Keep it private. */
async function main() {
  const args = process.argv.slice(2);
  const gz = args.includes("--gzip");
  const out = args.find((a) => !a.startsWith("--")) ?? `game-palace-export-${new Date().toISOString().slice(0, 10)}.json${gz ? ".gz" : ""}`;
  const doc = await exportDatabase(await getDb());
  const json = Buffer.from(JSON.stringify(doc, null, 1));
  writeFileSync(out, gz ? gzipSync(json) : json);
  const total = Object.values(doc.rowCounts).reduce((a, b) => a + b, 0);
  console.log(`Exported ${total} rows from ${Object.keys(doc.rowCounts).length} tables to ${out} (schema ${doc.schemaVersion}). This file is NOT encrypted: keep it private.`);
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
