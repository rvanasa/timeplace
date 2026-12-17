export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      era: "short",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** True if `timeZone` is an IANA zone name this runtime knows. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Milliseconds since the epoch for a UTC wall time (avoids Date.UTC's 0-99 year quirk). */
export function utcMs(year: number, month: number, day: number, hour = 0, minute = 0): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, 0, 0);
  return d.getTime();
}

export function isValidDate(year: number, month: number, day: number): boolean {
  const d = new Date(utcMs(year, month, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** Wall-clock parts of `instant` in `timeZone`, with astronomical years (1 BC is year 0). */
export function localParts(instant: Date, timeZone: string): LocalParts & { second: number } {
  const v: Record<string, number> = {};
  let bc = false;
  for (const p of formatter(timeZone).formatToParts(instant)) {
    if (p.type === "era") bc = p.value.startsWith("B");
    else if (p.type !== "literal") v[p.type] = Number(p.value);
  }
  return {
    year: bc ? 1 - v.year! : v.year!,
    month: v.month!,
    day: v.day!,
    hour: v.hour!,
    minute: v.minute!,
    second: v.second!,
  };
}

/** UTC offset of `timeZone` at the instant `ms`, in milliseconds. */
function offsetMs(ms: number, timeZone: string): number {
  const p = localParts(new Date(ms), timeZone);
  const local = utcMs(p.year, p.month, p.day, p.hour, p.minute) + p.second * 1000;
  return local - Math.floor(ms / 1000) * 1000;
}

/**
 * Instant for a wall-clock time in `timeZone`, using the RFC 9557 / Temporal "compatible" rule:
 * a repeated wall time resolves to the earlier instant, and a skipped wall time moves forward
 * by the length of the gap (2:30am on a spring-forward night becomes 3:30am).
 */
export function zonedToInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const wall = utcMs(year, month, day, hour, minute);
  const before = offsetMs(wall - DAY_MS, timeZone);
  const after = offsetMs(wall + DAY_MS, timeZone);
  // Each offset in force around the wall time gives a candidate; keep those that read back as it.
  const matches = [...new Set([before, after])]
    .filter((offset) => offsetMs(wall - offset, timeZone) === offset)
    .map((offset) => wall - offset)
    .sort((a, b) => a - b);
  // In a gap no offset reproduces the wall time; the offset in force before the gap moves it forward.
  return new Date(matches[0] ?? wall - before);
}
