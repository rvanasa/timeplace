/** A wall-clock date and time with millisecond precision. */
export interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();
const OFFSET_RE = /^([+-])([0-9]{2}):([0-9]{2})$/;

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

/** Milliseconds east of UTC for a fixed-offset zone such as `"-05:00"`, else `null`. */
export function parseOffsetZone(timeZone: string): number | null {
  const m = OFFSET_RE.exec(timeZone);
  if (!m) return null;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000;
}

/** The fixed-offset zone name for `offsetMs` (`"-05:00"`), or `"UTC"` for zero. */
export function offsetZone(offsetMs: number): string {
  if (offsetMs === 0) return "UTC";
  const minutes = Math.abs(offsetMs) / 60_000;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${offsetMs < 0 ? "-" : "+"}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** True if `timeZone` is a fixed offset (`"-05:00"`) or an IANA zone name this runtime knows. */
export function isValidTimeZone(timeZone: string): boolean {
  if (parseOffsetZone(timeZone) !== null) return true;
  if (/^[+-]/.test(timeZone)) return false; // other offset spellings are not zone names
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** The runtime's spelling of an IANA zone name (fixes case, e.g. `america/chicago`). */
export function canonicalTimeZone(timeZone: string): string {
  return formatter(timeZone).resolvedOptions().timeZone;
}

/** Milliseconds since the epoch for a UTC wall time (avoids Date.UTC's 0-99 year quirk). */
export function utcMs(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, second, millisecond);
  return d.getTime();
}

const wallMs = (w: WallTime): number =>
  utcMs(w.year, w.month, w.day, w.hour, w.minute, w.second, w.millisecond);

export function isValidDate(year: number, month: number, day: number): boolean {
  const d = new Date(utcMs(year, month, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** Wall-clock parts of `instant` in `timeZone`, with astronomical years (1 BC is year 0). */
export function localParts(instant: Date, timeZone: string): WallTime {
  const fixed = parseOffsetZone(timeZone);
  if (fixed !== null) {
    const d = new Date(instant.getTime() + fixed);
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
      millisecond: d.getUTCMilliseconds(),
    };
  }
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
    millisecond: instant.getUTCMilliseconds(), // zone offsets are whole seconds
  };
}

/** UTC offset of `timeZone` at the instant `ms`, in milliseconds east of UTC. */
export function offsetMs(ms: number, timeZone: string): number {
  const fixed = parseOffsetZone(timeZone);
  if (fixed !== null) return fixed;
  return wallMs(localParts(new Date(ms), timeZone)) - ms;
}

/**
 * Instant for a wall-clock time in `timeZone`, using the RFC 9557 / Temporal "compatible" rule:
 * a repeated wall time resolves to the earlier instant, and a skipped wall time moves forward
 * by the length of the gap (2:30am on a spring-forward night becomes 3:30am).
 */
export function zonedToInstant(wall: WallTime, timeZone: string): Date {
  const w = wallMs(wall);
  const before = offsetMs(w - DAY_MS, timeZone);
  const after = offsetMs(w + DAY_MS, timeZone);
  // Each offset in force around the wall time gives a candidate; keep those that read back as it.
  const matches = [...new Set([before, after])]
    .filter((offset) => offsetMs(w - offset, timeZone) === offset)
    .map((offset) => w - offset)
    .sort((a, b) => a - b);
  // In a gap no offset reproduces the wall time; the offset in force before the gap moves it forward.
  return new Date(matches[0] ?? w - before);
}
