import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..", "src", "applets", "token-tracker");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(root).filter((f) => /\.tsx?$/.test(f));

describe("Token Tracker source hygiene (the original's smells stay fixed)", () => {
  const read = (f: string) => fs.readFileSync(f, "utf8");
  it("has files to check", () => expect(files.length).toBeGreaterThan(15));
  it("no console output (the original logged emoji debug lines on every lookup)", () => {
    for (const f of files) expect(read(f), f).not.toMatch(/console\.(log|warn|error|info|debug)/);
  });
  it("no window.alert / window.confirm / window.prompt (the in-app useConfirm/useToast are used instead)", () => {
    for (const f of files) expect(read(f), f).not.toMatch(/\b(window|globalThis)\.(alert|confirm|prompt)\s*\(|(^|[^.\w])(alert|prompt)\s*\(/m);
  });
  it("no localStorage / sessionStorage / indexedDB (the server is the store)", () => {
    for (const f of files) expect(read(f), f).not.toMatch(/localStorage|sessionStorage|indexedDB/);
  });
  it("no `any`, no ts-ignore", () => {
    for (const f of files) { const s = read(f); expect(s, f).not.toMatch(/:\s*any\b|<any>|\bas any\b|@ts-ignore|@ts-nocheck/); }
  });
  it("no external icon fonts or CDNs and no Scryfall calls from the browser (all lookups go through the server proxy)", () => {
    for (const f of files) { const s = read(f); expect(s, f).not.toMatch(/api\.scryfall\.com|cdn\.jsdelivr|mana-font/); }
  });
  it("the debug panel is gone", () => expect(files.some((f) => /Debug/i.test(f))).toBe(false));
});
