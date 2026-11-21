import { uid } from "./ids";
import { LIMITS } from "./types";
import type { Result } from "./templates";

export interface BoardMeta { id: string; name: string }
export interface BoardsIndex { boards: BoardMeta[]; activeId: string }
export const MAIN_ID = "main";

export const defaultBoards = (): BoardsIndex => ({ boards: [{ id: MAIN_ID, name: "Main" }], activeId: MAIN_ID });
/** Where a board is saved: the main board keeps the plain key `board`. */
export const keyFor = (id: string) => (id === MAIN_ID ? "board" : `board:${id}`);
const cleanName = (n: string) => n.replace(/\s+/g, " ").trim().slice(0, 40);
const nameTaken = (idx: BoardsIndex, name: string, exceptId?: string) => idx.boards.some((b) => b.id !== exceptId && b.name.toLowerCase() === name.toLowerCase());

export function sanitizeBoards(raw: unknown): BoardsIndex {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const seen = new Set<string>();
  const boards = (Array.isArray(r.boards) ? r.boards : []).map((b) => {
    const o = b && typeof b === "object" ? (b as Record<string, unknown>) : {};
    const id = typeof o.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(o.id) ? o.id : null;
    const name = typeof o.name === "string" ? cleanName(o.name) : "";
    return id && name && !seen.has(id) ? (seen.add(id), { id, name }) : null;
  }).filter((b): b is BoardMeta => !!b).slice(0, LIMITS.maxBoards);
  if (!boards.some((b) => b.id === MAIN_ID)) boards.unshift({ id: MAIN_ID, name: "Main" });
  const activeId = typeof r.activeId === "string" && boards.some((b) => b.id === r.activeId) ? r.activeId : MAIN_ID;
  return { boards, activeId };
}

export function addBoard(idx: BoardsIndex, name: string): Result<{ index: BoardsIndex; id: string }> {
  const n = cleanName(name);
  if (!n) return { ok: false, error: "Give the board a name." };
  if (nameTaken(idx, n)) return { ok: false, error: `You already have a board called "${n}".` };
  if (idx.boards.length >= LIMITS.maxBoards) return { ok: false, error: `That's the most boards you can keep (${LIMITS.maxBoards}).` };
  const id = uid().replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
  return { ok: true, value: { index: { boards: [...idx.boards, { id, name: n }], activeId: id }, id } };
}
export function renameBoard(idx: BoardsIndex, id: string, name: string): Result<BoardsIndex> {
  const n = cleanName(name);
  if (!n) return { ok: false, error: "Give the board a name." };
  if (nameTaken(idx, n, id)) return { ok: false, error: `You already have a board called "${n}".` };
  return { ok: true, value: { ...idx, boards: idx.boards.map((b) => (b.id === id ? { ...b, name: n } : b)) } };
}
/** Main can't be deleted. Deleting the active board returns to Main. */
export function removeBoard(idx: BoardsIndex, id: string): BoardsIndex {
  if (id === MAIN_ID) return idx;
  return { boards: idx.boards.filter((b) => b.id !== id), activeId: idx.activeId === id ? MAIN_ID : idx.activeId };
}
export const switchBoard = (idx: BoardsIndex, id: string): BoardsIndex => (idx.boards.some((b) => b.id === id) ? { ...idx, activeId: id } : idx);
export const copyName = (idx: BoardsIndex, id: string): string => {
  const base = cleanName(`${idx.boards.find((b) => b.id === id)?.name ?? "Board"} copy`);
  let n = base, i = 2;
  while (nameTaken(idx, n)) n = cleanName(`${base} ${i++}`);
  return n;
};
