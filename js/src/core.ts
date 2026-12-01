import { TimePlaceError } from "./errors.js";
import { Place, NominatimGeocoder, type Geocoder } from "./geo.js";
import { isValidDate, localParts, utcMs, zonedToInstant } from "./tz.js";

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

const LINE_RE =
  /^\s*(?:(\d{4})-(\d{1,2})-(\d{1,2})(?: (\d{1,2})(?::(\d{2}))?(z|am|pm| am| pm)(?![a-z]))?)?\s*([^#]*)(#[\s\S]*)?$/i;
const NUM = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)`;
const COORDS_RE = new RegExp(`^(${NUM})\\s*,\\s*(${NUM})$`);
const TAG_RE = /(?:^|(?<=\s))#([\p{L}\p{N}_][\p{L}\p{N}_-]*)/gu;

let defaultGeocoder: NominatimGeocoder | undefined;

function getDefaultGeocoder(): Geocoder {
  defaultGeocoder ??= new NominatimGeocoder();
  return defaultGeocoder.geocode;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

export class TimePlace {
  readonly time: Time | null;
  readonly place: Place | null;
  readonly comment: string | null;
  readonly endTime: Time | null;
  readonly endPlace: Place | null;

  constructor(fields: { time?: Time | null; place?: Place | null; comment?: string | null; endTime?: Time | null; endPlace?: Place | null } = {}) {
    this.time = fields.time ?? null;
    this.place = fields.place ?? null;
    this.comment = fields.comment ?? null;
    this.endTime = fields.endTime ?? null;
    this.endPlace = fields.endPlace ?? null;
    if (this.time?.kind === "datetime" && this.endTime?.kind === "datetime" &&
        this.endTime.instant.getTime() < this.time.instant.getTime()) {
      throw new TimePlaceError("end time precedes start time");
    }
  }

  /** Lowercased `#word` tags from the comment. */
  get tags(): Set<string> {
    return new Set(
      [...(this.comment ?? "").matchAll(TAG_RE)].map((m) => m[1]!.toLowerCase()),
    );
  }

  with(changes: { time?: Time | null; place?: Place | null; comment?: string | null; endTime?: Time | null; endPlace?: Place | null }): TimePlace {
    return new TimePlace({ ...this, ...changes });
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
  const m = LINE_RE.exec(text.replace(/^[\r\n]+|[\r\n]+$/g, ""));
  if (!m) throw new TimePlaceError(`cannot parse: ${JSON.stringify(text)}`); // unreachable: every group is optional
  return {
    year: m[1],
    month: m[2],
    day: m[3],
    hour: m[4],
    minute: m[5],
    zone: m[6]?.trim().toLowerCase(),
    placeText: (m[7] ?? "").trim(),
    comment: m[8] ?? null,
  };
}

interface Endpoint {
  year?: string;
  month?: string;
  day?: string;
  hour?: string;
  minute?: string;
  zone?: string;
  placeText: string;
}

const ENDPOINT_RE = /^(?:(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?=\s|$)\s*)?(?:(\d{1,2})(?::(\d{2}))?(z|am|pm| am| pm)(?![a-z])(?=\s|$)\s*)?(.*)$/i;

function rangeParts(text: string): { start: Endpoint; end: Endpoint; comment: string | null } | null {
  const hash = text.indexOf("#");
  const body = (hash < 0 ? text : text.slice(0, hash)).trim();
  if (/^\d{4}(?:-\d{1,2}(?:-\d{1,2})?)?--\s*\d{1,2}(?::\d{2})?(?:z|am|pm| am| pm)(?![a-z])(?=\s|$)/i.test(body)) {
    throw new TimePlaceError("put whitespace before -- to start a range from midnight");
  }
  const whole = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?--(?:\s*(.*))$/i.exec(body);
  if (whole && !/^(?:\d{4}(?:-|(?=\s|$))|\d{1,2}(?::\d{2})?(?:z|am|pm| am| pm)(?=\s|$))/i.test(whole[4]!)) {
    const m = whole;
    const year = Number(m[1]), month = Number(m[2] ?? 1), day = Number(m[3] ?? 1);
    if (year < 1 || year > 9999 || !isValidDate(year, month, day)) throw new TimePlaceError("invalid range date");
    if (/^\d{1,2}(?::\d{2})?(?:z|am|pm| am| pm)(?=\s|$)/i.test(m[4]!)) {
      throw new TimePlaceError("whole period does not accept a clock");
    }
    if (m[4]!.includes("--")) throw new TimePlaceError("whole period cannot have an endpoint");
    const next = new Date(utcMs(year, month, day));
    if (m[2] === undefined) next.setUTCFullYear(year + 1, 0, 1);
    else if (m[3] === undefined) next.setUTCFullYear(year, month, 1);
    else next.setUTCDate(day + 1);
    if (next.getUTCFullYear() > 9999) throw new TimePlaceError("range end exceeds supported dates");
    return {
      start: { year: m[1], month: m[2], day: m[3], placeText: m[4]!.trim() },
      end: { year: String(next.getUTCFullYear()), month: String(next.getUTCMonth() + 1),
        day: String(next.getUTCDate()), placeText: "" },
      comment: hash < 0 ? null : text.slice(hash),
    };
  }
  let halves = body.split("--").map((part) => part.trim());
  if (halves.length === 1) {
    const years = /^(\d{4})\s*-\s*(\d{4})(?=\s|$)(.*)$/s.exec(body);
    const clocks = /(\d{1,2}(?::\d{2})?(?:z|am|pm| am| pm))\s*-\s*(?=\d{1,2}(?::\d{2})?(?:z|am|pm| am| pm)(?=\s|$))/i.exec(body);
    if (years) halves = [`${years[1]}${years[3]}`.trim(), years[2]!];
    else if (clocks && clocks.index !== undefined) {
      const split = clocks.index + clocks[1]!.length;
      const rest = body.slice(split).replace(/^\s*-\s*/, "");
      halves = [body.slice(0, split).trim(), rest.trim()];
    }
  }
  if (halves.length === 1) return null;
  if (halves.length !== 2 || !halves[0] || !halves[1]) throw new TimePlaceError("invalid range");
  const endpoint = (text: string): Endpoint => {
    const m = ENDPOINT_RE.exec(text.trim())!;
    return { year: m[1], month: m[2], day: m[3], hour: m[4], minute: m[5],
      zone: m[6]?.trim().toLowerCase(), placeText: m[7]!.trim() };
  };
  return { start: endpoint(halves[0]), end: endpoint(halves[1]), comment: hash < 0 ? null : text.slice(hash) };
}

function rangeTime(e: Endpoint, place: Place | null, tz: string | undefined, date: [number, number, number]): ZonedTime {
  const [year, month, day] = date;
  if (!isValidDate(year, month, day) || year < 1 || year > 9999) throw new TimePlaceError("invalid range date");
  let hour = Number(e.hour ?? 0);
  const minute = Number(e.minute ?? 0);
  if (minute > 59) throw new TimePlaceError(`invalid minute: ${minute}`);
  if (e.zone === "z") {
    if (hour > 23) throw new TimePlaceError(`invalid hour: ${hour}`);
  } else if (e.hour !== undefined) {
    if (hour < 1 || hour > 12) throw new TimePlaceError(`invalid 12-hour clock hour: ${hour}`);
    hour = hour % 12 + (e.zone === "pm" ? 12 : 0);
  }
  const timeZone = e.zone === "z" ? "UTC" : place?.timeZone() ?? tz;
  if (!timeZone) throw new TimePlaceError("time range requires a time zone");
  return { kind: "datetime", instant: zonedToInstant(year, month, day, hour, minute, timeZone), timeZone };
}

function buildRange(start: Endpoint, end: Endpoint, place: Place | null, endPlace: Place | null,
  comment: string | null, tz: string | undefined, strict: boolean): TimePlace {
  const hasEndTime = end.year !== undefined || end.hour !== undefined;
  if (hasEndTime && !start.placeText && end.placeText && endPlace) {
    place = endPlace;
    endPlace = null;
  }
  if (strict && (!place || (start.year !== undefined && start.zone !== "z") ||
      (end.year !== undefined || end.hour !== undefined) && end.zone !== "z")) {
    throw new TimePlaceError("strict ranges require coordinates and UTC clocks");
  }
  if (!hasEndTime) {
    if (!end.placeText || (start.year !== undefined && (start.month === undefined || start.day === undefined))) {
      throw new TimePlaceError("invalid range");
    }
    const s: Scanned = { ...start, comment };
    const base = build(s, place, tz, strict);
    return base.with({ endPlace });
  }
  if (start.year === undefined) throw new TimePlaceError("time range requires a start date");
  const startDate: [number, number, number] = [Number(start.year), Number(start.month ?? 1), Number(start.day ?? 1)];
  const utcFallback = tz ?? (start.zone === "z" || end.zone === "z" ? "UTC" : undefined);
  const time = rangeTime(start, place, utcFallback, startDate);
  const timeEndPlace = end.placeText && !endPlace && start.placeText ? null : endPlace ?? place;
  let endDate: [number, number, number] = end.year !== undefined
    ? [Number(end.year), Number(end.month ?? 1), Number(end.day ?? 1)]
    : [...startDate];
  if (end.year === undefined && start.hour !== undefined && end.hour !== undefined) {
    const endZone = end.zone === "z" ? "UTC" : timeEndPlace?.timeZone() ?? utcFallback;
    if (time.timeZone !== endZone) throw new TimePlaceError("end date required for different clock time zones");
    const wall = (e: Endpoint): number => {
      const h = Number(e.hour);
      return (e.zone === "z" ? h : h % 12 + (e.zone === "pm" ? 12 : 0)) * 60 + Number(e.minute ?? 0);
    };
    if (wall(end) < wall(start)) {
      const next = new Date(utcMs(...endDate) + 86400000);
      endDate = [next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()];
    }
  }
  const endTime = rangeTime(end, timeEndPlace, utcFallback, endDate);
  return new TimePlace({ time, place, endTime, endPlace, comment });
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
          time = {
            kind: "datetime",
            instant: zonedToInstant(year, month, day, hour, minute, timeZone),
            timeZone,
          };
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
  const range = rangeParts(text);
  if (range) {
    const resolve = async (value: string): Promise<Place | null> => {
      if (!value) return null;
      const coords = COORDS_RE.exec(value);
      return coords ? new Place(Number(coords[1]), Number(coords[2]))
        : (await (options.geocoder ?? getDefaultGeocoder())(value)) ?? null;
    };
    const [place, endPlace] = await Promise.all([resolve(range.start.placeText), resolve(range.end.placeText)]);
    return buildRange(range.start, range.end, place, endPlace, range.comment, options.tz, false);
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
  const range = rangeParts(text);
  if (range) {
    const resolve = (value: string): Place | null => {
      if (!value) return null;
      const coords = COORDS_RE.exec(value);
      if (!coords) throw new TimePlaceError(`strict form requires lat,lon place: ${JSON.stringify(value)}`);
      return new Place(Number(coords[1]), Number(coords[2]));
    };
    return buildRange(range.start, range.end, resolve(range.start.placeText),
      resolve(range.end.placeText), range.comment, undefined, true);
  }
  const s = scan(text);
  let place: Place | null = null;
  if (s.placeText) {
    const c = COORDS_RE.exec(s.placeText);
    if (!c) throw new TimePlaceError(`strict form requires lat,lon place: ${JSON.stringify(s.placeText)}`);
    place = new Place(Number(c[1]), Number(c[2]));
  }
  return build(s, place, undefined, true);
}

export function formatTimePlace(tp: TimePlace, options: { canonical?: boolean } = {}): string {
  const canonical = options.canonical ?? false;
  const parts: string[] = [];
  const timeText = (t: Time | null): { date: string; clock: string; wall?: number } | null => {
    if (t?.kind === "datetime") {
    const zone = canonical ? "UTC" : t.timeZone;
    const l = localParts(t.instant, zone);
    const minutes = l.minute ? `:${pad2(l.minute)}` : "";
    const clock =
      zone === "UTC"
        ? `${pad2(l.hour)}${minutes}z`
        : `${((l.hour + 11) % 12) + 1}${minutes}${l.hour >= 12 ? "pm" : "am"}`;
      return { date: `${String(l.year).padStart(4, "0")}-${pad2(l.month)}-${pad2(l.day)}`,
        clock, wall: l.hour * 60 + l.minute };
    }
    if (t?.kind === "date") return { date: `${String(t.year).padStart(4, "0")}-${pad2(t.month)}-${pad2(t.day)}`, clock: "" };
    return null;
  };
  const placeText = (p: Place): string => canonical || p.name === undefined ? p.coords : p.name.replaceAll("#", "_");
  const start = timeText(tp.time);
  if (start) parts.push([start.date, start.clock].filter(Boolean).join(" "));
  if (tp.place !== null) parts.push(placeText(tp.place));
  if (tp.endTime !== null || tp.endPlace !== null) {
    const end = timeText(tp.endTime);
    const endParts: string[] = [];
    if (end) {
      const sameZone = canonical || (tp.time?.kind === "datetime" && tp.endTime?.kind === "datetime" &&
        tp.time.timeZone === tp.endTime.timeZone);
      const rollsOver = start && start.wall !== undefined && end.wall !== undefined &&
        end.wall < start.wall && sameZone &&
        Date.parse(`${end.date}T00:00:00Z`) - Date.parse(`${start.date}T00:00:00Z`) === 86400000;
      if (!start || !end.clock || !sameZone ||
          (end.date !== start.date && !rollsOver) ||
          (end.date === start.date && end.wall !== undefined && start.wall !== undefined && end.wall < start.wall)) {
        endParts.push(end.date);
      }
      if (end.clock) endParts.push(end.clock);
    }
    if (tp.endPlace && (!tp.place || placeText(tp.endPlace) !== placeText(tp.place) || !end)) {
      endParts.push(placeText(tp.endPlace));
    }
    parts.push("--", ...endParts);
  }
  if (tp.comment !== null) parts.push(tp.comment);
  return parts.join(" ");
}
