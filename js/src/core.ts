import { TimePlaceError } from "./errors.js";
import { Place, NominatimGeocoder, type Geocoder } from "./geo.js";
import {
  canonicalTimeZone,
  isValidDate,
  isValidTimeZone,
  localParts,
  offsetMs,
  offsetZone,
  parseOffsetZone,
  zonedToInstant,
  type WallTime,
} from "./tz.js";

/** A calendar date with no (resolvable) clock time. */
export interface DateOnly {
  kind: "date";
  year: number;
  month: number;
  day: number;
}

/**
 * An instant (millisecond precision) plus the zone it was written in: `"UTC"` for `z` times,
 * an IANA name such as `"America/Chicago"`, or a fixed offset such as `"-05:00"`.
 */
export interface ZonedTime {
  kind: "datetime";
  instant: Date;
  timeZone: string;
}

export type Time = DateOnly | ZonedTime;

export interface ParseOptions {
  geocoder?: Geocoder;
  /**
   * Fallback time zone (IANA name or fixed offset such as `"-05:00"`) for local clock times
   * when the line names no zone and the place is missing or unresolved.
   */
  tz?: string;
}

/** North American abbreviations, as fixed offsets in minutes east of UTC (CDT is always UTC-5). */
export const ZONE_ABBREVIATIONS: Readonly<Record<string, number>> = {
  EST: -300, EDT: -240,
  CST: -360, CDT: -300,
  MST: -420, MDT: -360,
  PST: -480, PDT: -420,
  AKST: -540, AKDT: -480,
  HST: -600,
  AST: -240, ADT: -180,
  NST: -210, NDT: -150,
};
const MAX_OFFSET_MINUTES = 14 * 60;

/** A date followed by whitespace or the end of the place text. */
const DATE_RE = /^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?=\s|$)/;
/** Text that starts like a date but does not match `DATE_RE` (e.g. `2026-01-011,1`). */
const DATE_LIKE_RE = /^[0-9]{4}-[0-9]/;
/** A clock with an optional suffix and `[zone]`, followed by whitespace or the end of the place text. */
const CLOCK_RE = new RegExp(
  String.raw`^([0-9]{1,2})(?::([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{1,3}))?)?)?` + // hour, minute, second, fraction
    String.raw`(z| ?am| ?pm)?` + // suffix
    String.raw`(?: ?\[([^\]\s]*)\])?` + // [CDT], [UTC-5], [America/Chicago]
    String.raw`(?=\s|$)`,
  "i",
);
/** The contents of `[UTC]`, `[UTC-5]`, `[GMT+5:30]`. */
const UTC_OFFSET_RE = /^(?:utc|gmt)(?:([+-])([0-9]{1,2})(?::([0-9]{2}))?)?$/i;
/** Text after a date that is meant as a clock but does not match `CLOCK_RE`. */
const CLOCK_LIKE_RES = [
  /^[0-9]+:/, // 20:00, 5:5pm
  /^[0-9]+(?::[0-9]*)*(?:\.[0-9]*)?(?:z|am|pm)/i, // 1830z, 5pmBoulder
  /^[0-9]+\s+(?:z|am|pm)(?=\s|$)/i, // 5 z, 123 pm
];
/** Text after a clock that is meant as a zone but is not a valid `[zone]`. */
const ZONE_LIKE_RE = /^\s*\[|^\s+(?:utc|gmt)(?=[+-]|\s|$)/i;
/** A bare abbreviation after a clock (`8pm CDT`): part of the place, but likely meant as `[CDT]`. */
const BARE_ABBREVIATION_RE = new RegExp(`^\\s+(${Object.keys(ZONE_ABBREVIATIONS).join("|")})(?=\\s|$)`, "i");
/** Zones where the North American abbreviations are used: see {@link checkAbbreviation}. */
const NORTH_AMERICA_RE = /^(?:America\/|Pacific\/Honolulu$|Atlantic\/Bermuda$|Etc\/GMT\+(?:[3-9]|1[0-2])$)/;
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
const firstToken = (text: string): string => JSON.stringify(text.trim().split(/\s/)[0]);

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

interface Clock {
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
  hasMinute: boolean;
  /** `"z"`, `"am"`, `"pm"`, or `null` for a 24-hour clock with an explicit zone. */
  suffix: "z" | "am" | "pm" | null;
  /** The zone written after the clock (IANA name or fixed offset), if any. */
  zone: string | null;
  /** The abbreviation the zone was written as (`CDT`), if any. */
  abbreviation: string | null;
}

interface Scanned {
  date?: { year: number; month: number; day: number };
  clock?: Clock;
  /** A bare abbreviation that followed the clock (`8pm CDT ...`) and so starts the place text. */
  bareAbbreviation?: string;
  placeText: string;
  comment: string | null;
}

/** The zone named inside brackets, as an IANA name or fixed offset, and the abbreviation used. */
function bracketZone(text: string): { zone: string; abbreviation: string | null } {
  const abbreviation = text.toUpperCase();
  const fixed = ZONE_ABBREVIATIONS[abbreviation];
  if (fixed !== undefined) return { zone: offsetZone(fixed * 60_000), abbreviation };
  const u = UTC_OFFSET_RE.exec(text);
  if (u) {
    const [, sign, offHours, offMinutes] = u;
    if (sign === undefined) return { zone: "UTC", abbreviation: null };
    const minutes = Number(offHours) * 60 + Number(offMinutes ?? 0);
    if (Number(offMinutes ?? 0) > 59 || minutes > MAX_OFFSET_MINUTES) {
      throw new TimePlaceError(`UTC offset out of range: ${text}`);
    }
    return { zone: offsetZone((sign === "-" ? -minutes : minutes) * 60_000), abbreviation: null };
  }
  if (!isValidTimeZone(text) || parseOffsetZone(text) !== null) {
    throw new TimePlaceError(`unknown time zone: ${JSON.stringify(text)}`);
  }
  const name = canonicalTimeZone(text);
  return { zone: UTC_ZONES.has(name.toUpperCase()) ? "UTC" : name, abbreviation: null };
}

function scanClock(rest: string): [Clock, string] | null {
  const c = CLOCK_RE.exec(rest);
  const suffix = c?.[5]?.trim().toLowerCase() as Clock["suffix"] | undefined;
  const bracket = c?.[6];
  if (!c || (suffix === undefined && bracket === undefined)) {
    // Not a clock: a place name such as "10 Downing St", unless it is clearly a broken clock.
    if (CLOCK_LIKE_RES.some((re) => re.test(rest))) {
      if (/^\S*\[/.test(rest)) {
        throw new TimePlaceError(`invalid time zone: ${JSON.stringify(rest.slice(rest.indexOf("[")).split("]")[0] + "]")}`);
      }
      const hint = /^[0-9]+:[0-9]{2}(?=\s|$)/.test(rest)
        ? ` (a 24-hour clock needs z or a time zone in brackets, e.g. ${rest.split(/\s/)[0]}[CDT])`
        : "";
      throw new TimePlaceError(`invalid clock time: ${firstToken(rest)}${hint}`);
    }
    return null;
  }
  const after = rest.slice(c[0].length);
  if (bracket === undefined && ZONE_LIKE_RE.test(after)) {
    const zone = after.trim().split(/\s/)[0];
    throw new TimePlaceError(`invalid time zone: ${JSON.stringify(zone)} (write zones in brackets, e.g. [UTC-5])`);
  }
  const { zone, abbreviation } = bracket === undefined ? { zone: null, abbreviation: null } : bracketZone(bracket);
  const clock: Clock = {
    hour: Number(c[1]),
    minute: Number(c[2] ?? 0),
    second: Number(c[3] ?? 0),
    millisecond: Number((c[4] ?? "").padEnd(3, "0")),
    hasMinute: c[2] !== undefined,
    suffix: suffix ?? null,
    zone,
    abbreviation,
  };
  return [clock, after];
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
    s.date = { year: Number(d[1]), month: Number(d[2]), day: Number(d[3]) };
    rest = rest.slice(d[0].length).trimStart();
    const scanned = scanClock(rest);
    if (scanned) {
      [s.clock, rest] = scanned;
      if (s.clock.zone === null) s.bareAbbreviation = BARE_ABBREVIATION_RE.exec(rest)?.[1];
    }
  } else if (DATE_LIKE_RE.test(rest)) {
    throw new TimePlaceError(`invalid date: ${firstToken(rest)}`);
  }
  s.placeText = rest.trim();
  return s;
}

function checkYear(year: number): void {
  if (year < 1 || year > 9999) throw new TimePlaceError(`year out of range 0001-9999: ${year}`);
}

/** The 24-hour wall time a clock names, after range checks. */
function wallTime(date: NonNullable<Scanned["date"]>, c: Clock): WallTime {
  if (c.minute > 59) throw new TimePlaceError(`invalid minute: ${c.minute}`);
  if (c.second > 59) throw new TimePlaceError(`invalid second: ${c.second}`);
  let hour = c.hour;
  if (c.suffix === "am" || c.suffix === "pm") {
    if (hour < 1 || hour > 12) throw new TimePlaceError(`invalid 12-hour clock hour: ${hour}`);
    hour = (hour % 12) + (c.suffix === "pm" ? 12 : 0);
  } else {
    if (hour > 23) throw new TimePlaceError(`invalid hour: ${hour}`);
    if (c.suffix === "z" && c.zone !== null) {
      throw new TimePlaceError("z cannot be combined with another time zone");
    }
    if (c.suffix === null && !c.hasMinute) {
      throw new TimePlaceError(`a 24-hour clock needs minutes: ${c.hour}:00, not ${c.hour}`);
    }
  }
  return { ...date, hour, minute: c.minute, second: c.second, millisecond: c.millisecond };
}

/**
 * The North American abbreviations are accepted for places in the Americas (and nearby oceans),
 * whatever their local zone, since US weather products give times in CDT nationwide. Elsewhere the
 * abbreviation's offset must be one the place's zone uses within a half-year of the time, which
 * catches other meanings such as Arabia Standard Time for `[AST]` in Riyadh.
 */
function checkAbbreviation(abbreviation: string, instant: Date, place: Place): void {
  const placeZone = place.timeZone();
  if (NORTH_AMERICA_RE.test(placeZone)) return;
  const offset = ZONE_ABBREVIATIONS[abbreviation]! * 60_000;
  const used = new Set<number>();
  for (let week = -26; week <= 26; week += 2) {
    used.add(offsetMs(instant.getTime() + week * 7 * 86_400_000, placeZone));
  }
  if (!used.has(offset)) {
    const names = [...used].sort((x, y) => x - y).map(offsetText).join(", ");
    throw new TimePlaceError(
      `${abbreviation} (${offsetText(offset)}) is not used in ${placeZone} (${names}); write the offset, e.g. [${offsetText(offset)}]`,
    );
  }
}

function build(s: Scanned, place: Place | null, tz: string | undefined, strict: boolean): TimePlace {
  if (strict) {
    if (place === null) throw new TimePlaceError("strict form requires a place");
    if (s.date !== undefined && s.clock === undefined) {
      throw new TimePlaceError("strict form requires date and clock together");
    }
    if (s.clock !== undefined && (s.clock.suffix !== "z" || s.clock.zone !== null)) {
      throw new TimePlaceError("strict form requires UTC (z) clock time");
    }
  }

  let time: Time | null = null;
  if (s.date !== undefined) {
    const { year, month, day } = s.date;
    checkYear(year);
    if (!isValidDate(year, month, day)) throw new TimePlaceError(`invalid date: ${year}-${month}-${day}`);
    time = { kind: "date", year, month, day };
    if (s.clock !== undefined) {
      const wall = wallTime(s.date, s.clock);
      const timeZone = s.clock.suffix === "z" ? "UTC" : (s.clock.zone ?? place?.timeZone() ?? tz);
      if (timeZone !== undefined) {
        const instant = zonedToInstant(wall, timeZone);
        checkYear(instant.getUTCFullYear());
        if (s.clock.abbreviation !== null && place !== null) checkAbbreviation(s.clock.abbreviation, instant, place);
        time = { kind: "datetime", instant, timeZone };
      }
    }
  }
  return new TimePlace({ time, place, comment: s.comment });
}

/**
 * Parse a timeplace line.
 *
 * Names are geocoded with `geocoder` (Nominatim by default); failures leave the place
 * unresolved. Local clock times use the zone written after the clock, else the place's
 * time zone, else `tz`.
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
    if (place === null && s.bareAbbreviation !== undefined) {
      const abbr = s.bareAbbreviation.toUpperCase();
      throw new TimePlaceError(
        `unknown place ${JSON.stringify(s.placeText)}; if ${abbr} is a time zone, write it in brackets after the clock, e.g. 8pm[${abbr}]`,
      );
    }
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

function isUtcZone(timeZone: string): boolean {
  return UTC_ZONES.has(timeZone.toUpperCase()) || parseOffsetZone(timeZone) === 0;
}

/** `:MM[:SS[.fff]]` for the parts that are not zero. */
function clockTail(w: WallTime): string {
  let tail = "";
  if (w.minute || w.second || w.millisecond) tail += `:${pad2(w.minute)}`;
  if (w.second || w.millisecond) tail += `:${pad2(w.second)}`;
  if (w.millisecond) tail += `.${String(w.millisecond).padStart(3, "0").replace(/0+$/, "")}`;
  return tail;
}

function dateText(w: { year: number; month: number; day: number }): string {
  checkYear(w.year);
  return `${String(w.year).padStart(4, "0")}-${pad2(w.month)}-${pad2(w.day)}`;
}

const utcText = (instant: Date): string => {
  const w = localParts(instant, "UTC");
  return `${dateText(w)} ${pad2(w.hour)}${clockTail(w)}z`;
};

const amPmText = (w: WallTime): string =>
  `${dateText(w)} ${((w.hour + 11) % 12) + 1}${clockTail(w)}${w.hour >= 12 ? "pm" : "am"}`;

const sameWall = (a: WallTime, b: WallTime): boolean =>
  (Object.keys(a) as (keyof WallTime)[]).every((k) => a[k] === b[k]);

/** `UTC-5`, `UTC+5:30` */
function offsetText(offset: number): string {
  const minutes = Math.abs(offset) / 60_000;
  const m = minutes % 60;
  return `UTC${offset < 0 ? "-" : "+"}${Math.floor(minutes / 60)}${m ? `:${pad2(m)}` : ""}`;
}

/**
 * Display text for a zoned time: a bare `am`/`pm` clock when it reads back to the same instant
 * in the place's zone; otherwise the clock in the time's own zone with that zone written out.
 */
function displayTime(t: ZonedTime, place: Place | null): string {
  if (isUtcZone(t.timeZone)) return utcText(t.instant);
  const ms = t.instant.getTime();
  const own = localParts(t.instant, t.timeZone);
  if (place !== null) {
    const placeZone = place.timeZone();
    if (sameWall(own, localParts(t.instant, placeZone)) && zonedToInstant(own, placeZone).getTime() === ms) {
      return amPmText(own);
    }
  }
  if (parseOffsetZone(t.timeZone) === null && zonedToInstant(own, t.timeZone).getTime() === ms) {
    return `${amPmText(own)}[${t.timeZone}]`;
  }
  // A fixed offset, or the later of a repeated hour: write the offset in force at the instant.
  const offset = offsetMs(ms, t.timeZone);
  if (offset % 60_000 !== 0) return utcText(t.instant); // historical offsets with seconds
  return `${amPmText(own)}[${offsetText(offset)}]`;
}

/**
 * Format a timeplace as one line.
 *
 * Display form (default): a UTC time is written with `z`. Any other time is written as an
 * `am`/`pm` clock; the zone is left implicit when the clock reads back to the same instant in
 * the place's zone, and written out (`[America/Chicago]` or `[UTC-5]`) otherwise. The place is
 * its name, or `lat,lon` when it has no name.
 *
 * Canonical form: UTC time and `lat,lon` rounded to 5 decimals.
 */
export function formatTimePlace(tp: TimePlace, options: { canonical?: boolean } = {}): string {
  const canonical = options.canonical ?? false;
  const parts: string[] = [];
  const t = tp.time;
  if (t?.kind === "datetime") {
    parts.push(canonical ? utcText(t.instant) : displayTime(t, tp.place));
  } else if (t?.kind === "date") {
    parts.push(dateText(t));
  }
  if (tp.place !== null) {
    const name = tp.place.name?.replace(/[#\r\n]/g, (c) => (c === "#" ? "_" : " ")).trim();
    parts.push(canonical || !name ? tp.place.coords : name);
  }
  if (tp.comment !== null) parts.push(tp.comment);
  return parts.join(" ");
}

