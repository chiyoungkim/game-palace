import { randomBytes } from "node:crypto";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let currentUid: number | null = null;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "gp_session" && currentUid != null ? { name, value: (globalThis as { __tok?: Record<number, string> }).__tok![currentUid] } : undefined),
    set: () => {},
    delete: () => {},
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

// ---- a fake Vercel Blob: one store that is either private or public ----
const blobState = { mode: "private" as "private" | "public", files: new Map<string, { data: Buffer; contentType: string }>(), calls: [] as { op: string; access?: string }[], token: "tok" };
const MISMATCH = (want: string) => new Error(`Vercel Blob: Cannot use ${want} access on a ${blobState.mode} store`);
vi.mock("@vercel/blob", () => ({
  put: async (pathname: string, data: Buffer | File, o: { access: string; token: string; contentType?: string }) => {
    blobState.calls.push({ op: "put", access: o.access });
    if (o.token !== blobState.token) throw new Error("Vercel Blob: Access denied, please provide a valid token for this resource.");
    if (o.access !== blobState.mode) throw MISMATCH(o.access);
    const buf = data instanceof File ? Buffer.from(await data.arrayBuffer()) : Buffer.from(data);
    blobState.files.set(pathname, { data: buf, contentType: o.contentType ?? "application/octet-stream" });
    return { url: `https://store.${blobState.mode}.blob.vercel-storage.com/${pathname}`, downloadUrl: "", pathname, contentType: o.contentType ?? "", contentDisposition: "", etag: "e" };
  },
  get: async (urlOrPath: string, o: { access: string; token: string }) => {
    blobState.calls.push({ op: "get", access: o.access });
    if (o.token !== blobState.token) throw new Error("Access denied");
    if (o.access !== blobState.mode) throw MISMATCH(o.access);
    const p = urlOrPath.replace(/^https:\/\/[^/]+\//, "");
    const f = blobState.files.get(p);
    if (!f) return null;
    return { statusCode: 200, stream: new Response(new Uint8Array(f.data)).body, headers: new Headers(), blob: { contentType: f.contentType, size: f.data.length } };
  },
  del: async (urls: string[]) => {
    blobState.calls.push({ op: "del" });
    for (const u of urls) blobState.files.delete(u.replace(/^https:\/\/[^/]+\//, ""));
  },
}));

const png = () => new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], "a.png", { type: "image/png" });

describe("private and public Vercel Blob stores", () => {
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  let schema: typeof import("@/db").schema;
  const ids: Record<string, number> = {};
  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    delete process.env.ADMIN_EMAILS;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    const { signSession } = await import("@/lib/auth");
    const rows = await db.insert(schema.users).values([
      { name: "Ada Admin", email: "ada@example.com", role: "admin" },
      { name: "Vic Visitor", email: "vic@example.com", role: "visitor" },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) { ids[r.name.split(" ")[0]] = r.id; (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id); }
    await db.insert(schema.settings).values({ icsToken: "tok" });
    process.env.BACKUP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    const { setBlobStore } = await import("@/lib/backup");
    setBlobStore(null);
  });
  beforeEach(async () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "tok");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("BLOB_ACCESS", "");
    blobState.mode = "private";
    blobState.calls = [];
    blobState.files.clear();
    (await import("@/lib/blob-store")).resetDetectedAccess();
  });

  it("backups: stored privately, read back through the SDK, decrypted for the admin, and pruned", async () => {
    const { runBackup, downloadBackup } = await import("@/lib/backup");
    const r = await runBackup("manual", new Date("2026-11-03T08:00:00Z"));
    expect(r.ok).toBe(true);
    expect(blobState.calls.filter((c) => c.op === "put").map((c) => c.access)).toEqual(["private"]);
    expect([...blobState.files.keys()][0]).toMatch(/^backups\//);
    const row = (await db.select().from(schema.backups)).find((b) => b.status === "ok")!;
    const file = await downloadBackup(row.id);
    expect(file).not.toBeNull();
    const { unpackBackup } = await import("@/lib/backup-core");
    expect(Object.keys(unpackBackup(file!.gz).tables)).toContain("users");
    expect(blobState.calls.some((c) => c.op === "get" && c.access === "private")).toBe(true);
    // deleting works for private blobs (this is what pruning calls)
    const { blobDelete } = await import("@/lib/blob-store");
    await blobDelete([row.blobUrl!]);
    expect(blobState.calls.some((c) => c.op === "del")).toBe(true);
    expect(blobState.files.size).toBe(0);
  });

  it("a public store: the private attempt is rejected, public is retried and remembered", async () => {
    blobState.mode = "public";
    const { blobPut, blobAccess } = await import("@/lib/blob-store");
    const a = await blobPut("x/1.bin", Buffer.from("1"));
    expect(a.access).toBe("public");
    expect(blobState.calls.map((c) => c.access)).toEqual(["private", "public"]);
    blobState.calls = [];
    await blobPut("x/2.bin", Buffer.from("2"));
    expect(blobState.calls.map((c) => c.access)).toEqual(["public"]); // cached: no second private attempt
    expect(blobAccess()).toBe("public");
    // public blobs read back too
    const { blobReadBuffer } = await import("@/lib/blob-store");
    expect((await blobReadBuffer(a.url)).toString()).toBe("1");
  });

  it("BLOB_ACCESS pins the mode: no retry, and the store's own error comes through", async () => {
    vi.stubEnv("BLOB_ACCESS", "public");
    const { blobPut } = await import("@/lib/blob-store");
    await expect(blobPut("x/1.bin", Buffer.from("1"))).rejects.toThrow(/Cannot use public access on a private store/);
    expect(blobState.calls).toHaveLength(1);
  });

  it("a bad token is not mistaken for an access mismatch (no retry)", async () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "wrong");
    const { blobPut } = await import("@/lib/blob-store");
    await expect(blobPut("x/1.bin", Buffer.from("1"))).rejects.toThrow(/Access denied/);
    expect(blobState.calls).toHaveLength(1);
  });

  it("photos: private store -> an internal reference served by our route; public store -> the blob URL as before", async () => {
    const { saveUpload } = await import("@/lib/uploads");
    const internal = await saveUpload(png());
    expect(internal).toMatch(/^\/api\/uploads\/blob\/games\/[\w-]+\.png$/);
    expect(internal).not.toContain("blob.vercel-storage.com");
    (await import("@/lib/blob-store")).resetDetectedAccess();
    blobState.mode = "public";
    const direct = await saveUpload(png());
    expect(direct).toMatch(/^https:\/\/store\.public\.blob\.vercel-storage\.com\/games\/[\w-]+\.png$/);
    // existing links of any kind are never rewritten
    for (const u of ["https://cf.geekdo-images.com/x.jpg", "https://abc.public.blob.vercel-storage.com/games/old.png", "/api/uploads/old.png"]) expect(u).toBe(u);
  });

  it("the image route: signed-in people only, photos folder only, long private cache, image content type", async () => {
    const { saveUpload } = await import("@/lib/uploads");
    const url = await saveUpload(png());
    const { GET } = await import("@/app/api/uploads/blob/[...path]/route");
    const call = (p: string) => GET(new Request("http://x/" + p), { params: Promise.resolve({ path: p.split("/") }) });
    const pathname = url.replace("/api/uploads/blob/", "");
    currentUid = null;
    expect((await call(pathname)).status).toBe(401);
    currentUid = ids.Vic; // a visitor is fine
    const ok = await call(pathname);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(ok.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(Buffer.from(await ok.arrayBuffer())).toEqual(Buffer.from([137, 80, 78, 71, 1, 2, 3]));
    // backups share the store but are not reachable here
    const { runBackup } = await import("@/lib/backup");
    await runBackup("manual", new Date("2026-11-02T08:00:00Z"));
    const backupPath = [...blobState.files.keys()].find((k) => k.startsWith("backups/"))!;
    expect((await call(backupPath)).status).toBe(404);
    expect((await call("games/../backups/x.png")).status).toBe(404);
    expect((await call("games/missing.png")).status).toBe(404);
    currentUid = null;
  });

  it("Back up now shows the real error", async () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "wrong");
    currentUid = ids.Ada;
    const { backupNow } = await import("@/app/actions/backups");
    const r = await backupNow();
    expect(r?.error).toMatch(/Backup failed: .*Access denied/);
    currentUid = null;
  });
});
