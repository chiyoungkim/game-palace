import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NoteText } from "@/components/NoteText";
import { linkify } from "@/lib/brain-shared";

const root = path.resolve(__dirname, "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

describe("linkify", () => {
  it("links http(s) only and keeps trailing punctuation out", () => {
    const p = linkify("see https://example.com/a, and javascript:alert(1) or ftp://x.y.");
    expect(p.filter((x) => x.t === "link").map((x) => (x as { href: string }).href)).toEqual(["https://example.com/a"]);
    expect(p.map((x) => x.v).join("")).toBe("see https://example.com/a, and javascript:alert(1) or ftp://x.y.");
  });
  it("plain text is returned whole", () => {
    expect(linkify("nothing here")).toEqual([{ t: "text", v: "nothing here" }]);
  });
});

describe("NoteText", () => {
  it("never injects HTML, and links open safely", () => {
    const html = renderToStaticMarkup(createElement(NoteText, { text: "<img src=x onerror=alert(1)>\nhttps://example.com" }));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toMatch(/rel="[^"]*noopener/);
  });
});

describe("static audit: knowledge pages", () => {
  it("/brain is admin-guarded and reads no raw notes without the admin check", () => {
    const s = read("src/app/(admin)/brain/page.tsx");
    expect(s).toMatch(/await requireAdminPage\(\)/);
  });
  it("the guest guide reads notes only through loadExposedNotes", () => {
    const s = read("src/app/(visitor)/guide/page.tsx");
    expect(s).toMatch(/await requireUserPage\(\)/);
    expect(s).toMatch(/loadExposedNotes/);
    expect(s).not.toMatch(/queryNotes|from "@\/db"/);
  });
  it("/ask requires a signed-in person and the chat routes go through the actor check", () => {
    expect(read("src/app/(shared)/ask/page.tsx")).toMatch(/await requireUserPage\(\)/);
    for (const f of ["src/app/api/ask/route.ts", "src/app/api/ask/actions/[id]/route.ts", "src/app/api/ask/conversations/route.ts", "src/app/api/ask/conversations/[id]/route.ts"]) expect(read(f), f).toMatch(/await actor\(/);
  });
});
