import { TimePlaceError } from "./errors.js";
import { Place, NominatimGeocoder, type Geocoder } from "./geo.js";
import { isValidDate, isValidTimeZone, localParts, utcMs, zonedToInstant } from "./tz.js";

/** A calendar date with no (resolvable) clock time. */
export interface DateOnly {
  kind: "date";
  year: number;
  month: number;
  day: number;
}

/** An instant plus the IANA zone it was written in (`"UTC"` for `z` times). */
export interface ZonedTime {
  kind: "datetime";
  instant: Date;
  timeZone: string;
}

export type Time = DateOnly | ZonedTime;

export interface ParseOptions {
  geocoder?: Geocoder;
  /** Fallback IANA time zone for local clock times when the place is missing or unresolved. */
  tz?: string;
}

/** A date followed by whitespace or the end of the place text. */
const DATE_RE = /^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?=\s|$)/;
/** Text that starts like a date but does not match `DATE_RE` (e.g. `2026-01-011,1`). */
const DATE_LIKE_RE = /^[0-9]{4}-[0-9]/;
/** A clock followed by whitespace or the end of the place text. */
const CLOCK_RE = /^([0-9]{1,2})(?::([0-9]{2}))?(z| ?am| ?pm)(?=\s|$)/i;
/** Text after a date that is meant as a clock but does not match `CLOCK_RE`. */
const CLOCK_LIKE_RES = [
  /^[0-9]+:/, // 20:00, 5:5pm
  /^[0-9]+(?::[0-9]*)?(?:z|am|pm)/i, // 1830z, 5pmBoulder
  /^[0-9]+\s+(?:z|am|pm)(?=\s|$)/i, // 5 z, 123 pm
];
const NUM = String.raw`[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)`;
const COORDS_RE = new RegExp(`^(${NUM})\\s*,\\s*(${NUM})$`);
/** `#` at the start or after whitespace, then a letter/digit/`_`, then letters, marks, digits, `_`, `-`. */
const TAG_RE = /(?:^|(?<=\s))#([\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]*)/gu;
/** Zone names written with `z` rather than `am`/`pm`. */
const UTC_ZONES = new Set(["UTC", "ETC/UTC", "ETC/UCT", "ETC/UNIVERSAL", "ETC/ZULU", "UCT", "UNIVERSAL", "ZULU"]);

let defaultGeocoder: NominatimGeocoder | undefined;

function getDefaultGeocoder(): Geocoder {
  defaultGeocoder ??= new NominatimGeocoder();
  return defaultGeocoder.geocode;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

type Fields = { time?: Time | null; place?: Place | null; comment?: string | null };

export class TimePlace {
  readonly time: Time | null;
  readonly place: Place | null;
  readonly comment: string | null;

  constructor(fields: Fields = {}) {
    this.time = fields.time ?? null;
    this.place = fields.place ?? null;
    this.comment = fields.comment ?? null;
  }

  /** Lowercased `#word` tags from the comment. */
  get tags(): Set<string> {
    return new Set(
      [...(this.comment ?? "").matchAll(TAG_RE)].map((m) => m[1]!.toLowerCase()),
    );
  }

  /** A copy with some fields replaced; `null` clears a field and `undefined` keeps it. */
  with(changes: Fields): TimePlace {
    const defined = Object.entries(changes).filter(([, v]) => v !== undefined);
    return new TimePlace({ ...this, ...Object.fromEntries(defined) });
  }

  format(options: { canonical?: boolean } = {}): string {
    return formatTimePlace(this, options);
  }

  toString(): string {
    return this.format();
  }

  static parse(text: string, options?: ParseOptions): Promise<TimePlace> {
    return parse(text, options);
  }

  static parseStrict(text: string): TimePlace {
    return parseStrict(text);
  }
}

interface Scanned {
  year?: string;
  month?: string;
  day?: string;
  hour?: string;
  minute?: string;
  zone?: string;
  placeText: string;
  comment: string | null;
}

function scan(text: string): Scanned {
  const line = text.replace(/^\uFEFF/, "").replace(/^[\r\n]+|[\r\n]+$/g, "");
  if (/[\r\n]/.test(line)) throw new TimePlaceError("a timeplace must be a single line");
  const hash = line.indexOf("#");
  const comment = hash < 0 ? null : line.slice(hash);
  let rest = (hash < 0 ? line : line.slice(0, hash)).trimStart();
  const s: Scanned = { placeText: "", comment };

  const d = DATE_RE.exec(rest);
  if (d) {
    [, s.year, s.month, s.day] = d;
    rest = rest.slice(d[0].length).trimStart();
    const c = CLOCK_RE.exec(rest);
    if (c) {
      [, s.hour, s.minute] = c;
      s.zone = c[3]!.trim().toLowerCase();
      rest = rest.slice(c[0].length);
    } else if (CLOCK_LIKE_RES.some((re) => re.test(rest))) {
      throw new TimePlaceError(`invalid clock time: ${JSON.stringify(rest.split(/\s/)[0])}`);
    }
  } else if (DATE_LIKE_RE.test(rest)) {
    throw new TimePlaceError(`invalid date: ${JSON.stringify(rest.split(/\s/)[0])}`);
  }
  s.placeText = rest.trim();
  return s;
}

function checkYear(year: number): void {
  if (year < 1 || year > 9999) throw new TimePlaceError(`year out of range 0001-9999: ${year}`);
}

function build(s: Scanned, place: Place | null, tz: string | undefined, strict: boolean): TimePlace {
  if (strict) {
    if (place === null) throw new TimePlaceError("strict form requires a place");
    if (s.year !== undefined && s.zone === undefined) {
      throw new TimePlaceError("strict form requires date and clock together");
    }
    if (s.zone !== undefined && s.zone !== "z") {
      throw new TimePlaceError("strict form requires UTC (z) clock time");
    }
  }

  let time: Time | null = null;
  if (s.year !== undefined) {
    const year = Number(s.year);
    const month = Number(s.month);
    const day = Number(s.day);
    checkYear(year);
    if (!isValidDate(year, month, day)) {
      throw new TimePlaceError(`invalid date: ${s.year}-${s.month}-${s.day}`);
    }
    time = { kind: "date", year, month, day };
    if (s.hour !== undefined) {
      let hour = Number(s.hour);
      const minute = Number(s.minute ?? 0);
      if (minute > 59) throw new TimePlaceError(`invalid minute: ${minute}`);
      if (s.zone === "z") {
        if (hour > 23) throw new TimePlaceError(`invalid hour: ${hour}`);
        time = { kind: "datetime", instant: new Date(utcMs(year, month, day, hour, minute)), timeZone: "UTC" };
      } else {
        if (hour < 1 || hour > 12) {
          throw new TimePlaceError(`invalid 12-hour clock hour: ${hour}`);
        }
        hour = (hour % 12) + (s.zone === "pm" ? 12 : 0);
        const timeZone = place?.timeZone() ?? tz;
        if (timeZone !== undefined) {
          const instant = zonedToInstant(year, month, day, hour, minute, timeZone);
          checkYear(instant.getUTCFullYear());
          time = { kind: "datetime", instant, timeZone };
        }
      }
    }
  }
  return new TimePlace({ time, place, comment: s.comment });
}

/**
 * Parse a timeplace line.
 *
 * Names are geocoded with `geocoder` (Nominatim by default); failures leave the place
 * unresolved. Local clock times use the place's time zone, else `tz`.
 */
export async function parse(text: string, options: ParseOptions = {}): Promise<TimePlace> {
  if (options.tz !== undefined && !isValidTimeZone(options.tz)) {
    throw new TimePlaceError(`unknown time zone: ${JSON.stringify(options.tz)}`);
  }
  const s = scan(text);
  let place: Place | null = null;
  if (s.placeText) {
    const c = COORDS_RE.exec(s.placeText);
    place = c
      ? new Place(Number(c[1]), Number(c[2]))
      : ((await (options.geocoder ?? getDefaultGeocoder())(s.placeText)) ?? null);
  }
  return build(s, place, options.tz, false);
}

/** Synchronous parse of the strict form `[date clock(z)] lat,lon [comment]`; never geocodes. */
export function parseStrict(text: string): TimePlace {
  const s = scan(text);
  let place: Place | null = null;
  if (s.placeText) {
    const c = COORDS_RE.exec(s.placeText);
    if (!c) throw new TimePlaceError(`strict form requires lat,lon place: ${JSON.stringify(s.placeText)}`);
    place = new Place(Number(c[1]), Number(c[2]));
  }
  return build(s, place, undefined, true);
}

/**
 * Format a timeplace as one line.
 *
 * Display form (default): a UTC time is written with `z`; any other time is written as an
 * `am`/`pm` clock in the place's time zone (or the time's own zone when there is no place),
 * followed by the place name, or `lat,lon` when the place has no name.
 *
 * Canonical form: UTC time and `lat,lon` rounded to 5 decimals.
 */
export function formatTimePlace(tp: TimePlace, options: { canonical?: boolean } = {}): string {
  const canonical = options.canonical ?? false;
  const parts: string[] = [];
  const t = tp.time;
  if (t?.kind === "datetime") {
    const utc = canonical || UTC_ZONES.has(t.timeZone.toUpperCase());
    // With a place, write the clock in the place's zone so the line parses back to the same instant.
    const zone = utc ? "UTC" : (tp.place?.timeZone() ?? t.timeZone);
    const l = localParts(t.instant, zone);
    checkYear(l.year);
    const minutes = l.minute ? `:${pad2(l.minute)}` : "";
    const clock = utc
      ? `${pad2(l.hour)}${minutes}z`
      : `${((l.hour + 11) % 12) + 1}${minutes}${l.hour >= 12 ? "pm" : "am"}`;
    parts.push(`${String(l.year).padStart(4, "0")}-${pad2(l.month)}-${pad2(l.day)} ${clock}`);
  } else if (t?.kind === "date") {
    checkYear(t.year);
    parts.push(`${String(t.year).padStart(4, "0")}-${pad2(t.month)}-${pad2(t.day)}`);
  }
  if (tp.place !== null) {
    const name = tp.place.name?.replace(/[#\r\n]/g, (c) => (c === "#" ? "_" : " ")).trim();
    parts.push(canonical || !name ? tp.place.coords : name);
  }
  if (tp.comment !== null) parts.push(tp.comment);
  return parts.join(" ");
}
