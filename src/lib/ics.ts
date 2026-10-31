export interface IcsEvent {
  /** All-day event: start/end are calendar days (yyyy-MM-dd); DTEND is exclusive. */
  allDay?: { startDay: string; endDay: string };
  uid: string;
  summary: string;
  start: Date;
  end: Date;
  description?: string;
  location?: string;
  /** Last modification, for DTSTAMP. Defaults to `start` so output is deterministic. */
  stamp?: Date;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function icsDate(d: Date): string {
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

export function escapeText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Fold a content line to 75 octets (UTF-8 aware) with CRLF + space continuation. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let cur = "";
  let curBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (curBytes + b > limit) {
      parts.push(cur);
      cur = "";
      curBytes = 0;
      limit = 74; // continuation lines start with a space
    }
    cur += ch;
    curBytes += b;
  }
  parts.push(cur);
  return parts.join("\r\n ");
}

export function buildIcs(events: IcsEvent[], opts: { name: string; timezone: string; domain?: string }): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Game Palace//Host Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(opts.name)}`,
    `X-WR-TIMEZONE:${opts.timezone}`,
  ];
  const domain = opts.domain ?? "gamepalace.local";
  for (const e of events) {
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${e.uid}@${domain}`);
    lines.push(`DTSTAMP:${icsDate(e.stamp ?? e.start)}`);
    if (e.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${e.allDay.startDay.replaceAll("-", "")}`);
      lines.push(`DTEND;VALUE=DATE:${e.allDay.endDay.replaceAll("-", "")}`);
    } else {
      lines.push(`DTSTART:${icsDate(e.start)}`);
      lines.push(`DTEND:${icsDate(e.end)}`);
    }
    lines.push(`SUMMARY:${escapeText(e.summary)}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/** Stable UID for one occurrence of a recurring event (keyed by the occurrence's original start). */
export const eventOccurrenceUid = (eventId: number, originalStart: Date) => `event-${eventId}-${originalStart.toISOString()}`;
