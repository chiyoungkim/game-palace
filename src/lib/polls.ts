import { parseLocalInput, shiftDayKey, toInputValue } from "./time";

export type Answer = "yes" | "if_need_be" | "no";
export const ANSWER_POINTS: Record<Answer, number> = { yes: 2, if_need_be: 1, no: 0 };
export const ANSWER_LABEL: Record<Answer, string> = { yes: "Yes", if_need_be: "If need be", no: "No" };

export interface OptionResult {
  optionId: number;
  yes: number;
  ifNeedBe: number;
  no: number;
  score: number;
  /** only people who answered */
  answered: number;
}

export function scoreOptions(optionIds: number[], votes: { optionId: number; answer: Answer }[]): OptionResult[] {
  return optionIds.map((optionId) => {
    const v = votes.filter((x) => x.optionId === optionId);
    const yes = v.filter((x) => x.answer === "yes").length;
    const ifNeedBe = v.filter((x) => x.answer === "if_need_be").length;
    const no = v.filter((x) => x.answer === "no").length;
    return { optionId, yes, ifNeedBe, no, score: yes * ANSWER_POINTS.yes + ifNeedBe * ANSWER_POINTS.if_need_be, answered: v.length };
  });
}

/** Best option: highest score; ties broken by fewer "no" answers, then by the earlier option (list order). Empty when nobody voted. */
export function bestOptionId(results: OptionResult[]): number | null {
  const voted = results.filter((r) => r.answered > 0 && r.score > 0);
  if (voted.length === 0) return null;
  const sorted = [...voted].sort((a, b) => b.score - a.score || a.no - b.no);
  return sorted[0].optionId; // sort is stable, so list order breaks the remaining ties
}

export interface PollLike {
  status: string;
  audience: "everyone_signed_in" | "selected";
  createdById: number | null;
}
export interface PollViewer {
  id: number;
  role: "admin" | "visitor";
}

/** Who can see a poll at all. Selected-audience polls are invisible (not just locked) to everyone else. */
export function canViewPoll(viewer: PollViewer, poll: PollLike, inviteeIds: number[]): boolean {
  if (viewer.role === "admin") return true;
  if (poll.createdById === viewer.id) return true;
  if (poll.status === "proposed" || poll.status === "cancelled") return false;
  if (poll.audience === "everyone_signed_in") return true;
  return inviteeIds.includes(viewer.id);
}

export function canVote(viewer: PollViewer, poll: PollLike & { deadline: Date | null }, inviteeIds: number[], now: Date): boolean {
  if (poll.status !== "open") return false;
  if (poll.deadline && poll.deadline.getTime() <= now.getTime()) return false;
  return viewer.role === "admin" || poll.audience === "everyone_signed_in" || inviteeIds.includes(viewer.id);
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** Quick helper: the next `count` occurrences of `weekday` (0=Sun..6=Sat) on/after `fromDay`, at `hhmm`, lasting `hours`. Local times as datetime-local strings. */
export function weeklySlots(fromDay: string, weekday: number, hhmm: string, count: number, hours: number, tz: string): { start: string; end: string }[] {
  const [y, m, d] = fromDay.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  let day = shiftDayKey(fromDay, (weekday - dow + 7) % 7);
  const out: { start: string; end: string }[] = [];
  for (let i = 0; i < Math.max(0, Math.min(count, 12)); i++) {
    const start = `${day}T${hhmm}`;
    const endDate = parseLocalInput(start, tz).getTime() + hours * 3600_000;
    out.push({ start, end: toInputValue(new Date(endDate), tz) });
    day = shiftDayKey(day, 7);
  }
  return out;
}
