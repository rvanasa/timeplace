# TimePlace Format Specification

Version: 0.2 (draft)

A **timeplace** (or TimePlace) is a single line of text naming a moment, a place, and an optional free-form comment. It is designed for sharing weather events in chat, social media, and text files while remaining easy to parse.

The key words "must", "must not", "should", and "may" are used as in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119).

## Examples

```
2026-04-23 8pm Enid, OK #tornado #ef4
2025-05-18 5:30pm Arnett, OK # Several tornadoes
2026-10-21 6:30pm Show Low, AZ #photogenic #supercell https://x.com/craigmatthews48/status/2113036632744218761
2021-12-30 2pm Boulder, CO # Marshall Fire downslope wind, 100mph
2022-12-02 05z Boulder, CO # Downslope wind, 50-80mph
2022-12-02 05Z Boulder, CO # identical UTC time using capital Z
2018-05-28 5pm 39.62261,-102.97337 # Flagler, CO - multiple landspouts
```

## Grammar

The grammar uses [ABNF](https://www.rfc-editor.org/rfc/rfc5234) conventions; quoted strings are case-insensitive, so `"z"` matches `z` and `Z`, and `"am"` matches `am`, `AM`, `Am`.

```
timeplace = [ time ] *WS [ place ] [ comment ]
time      = date [ 1*WS clock ]                ; followed by WS, "#", or end of line
date      = 4DIGIT "-" 1*2DIGIT "-" 1*2DIGIT
clock     = 1*2DIGIT [ ":" 2DIGIT ] zone        ; followed by WS, "#", or end of line
zone      = "z" / [ SP ] "am" / [ SP ] "pm"
place     = coords / name
coords    = number *WS "," *WS number
number    = [ "+" / "-" ] ( 1*DIGIT [ "." *DIGIT ] / "." 1*DIGIT )
name      = 1*( any char except "#" and line breaks )
comment   = "#" *( any char except line breaks )
DIGIT     = %x30-39                             ; ASCII digits only
WS        = whitespace other than line breaks
SP        = " "
```

Every part is optional; a line may be only a date, only a place, only a comment, or any combination, but the order is always time, place, comment. Leading whitespace on the line and whitespace around the place are ignored.

A timeplace is one line. A parser may strip one leading byte-order mark (U+FEFF) and trailing `\r`/`\n`, and must reject a line that still contains a line break.

## Components

### Time

- **Date** is an ISO 8601 calendar date `YYYY-MM-DD`. Month and day may omit leading zeros. The year must be 0001–9999.
- **Clock time** is optional. Without one, the value is a date only.
- Hour is 1 or 2 digits; minutes are optional (`:MM`, exactly two digits) and default to `00`.
- **Suffix:**
  - `z` (either case): UTC, 24-hour clock, hour 0–23 (`05z`, `18:30z`). `1830z`-style is not allowed.
  - `am` / `pm` (any case, optionally after one space: `5pm`, `5 PM`): 12-hour local time, hour 1–12. `12am` is midnight, `12pm` is noon.
- **Malformed times are errors.** Text right after a date that is clearly meant as a clock but does not match `clock` must be rejected, not read as part of the place name. This includes `20:00` (24-hour local time), `1830z`, `5:5pm`, `5 z`, and a clock with no whitespace after it (`5pmBoulder`). Text after the date that does not start like a clock (`10 Downing St`, `10 amherst`) is a place name. Likewise, text that starts like a date (`YYYY-M`) but is not a valid `date` followed by whitespace, `#`, or end of line (`2026-01-011,1`, `2022-12-02T05z`) must be rejected.
- Out-of-range values (month 13, February 30, `13pm`, `0am`, `24z`, `:60`) must be rejected.

#### Local times

Local (`am`/`pm`) times are interpreted in the time zone of the place. If the place is absent or cannot be resolved, clients may supply a fallback zone; without one, the local clock time is unresolvable and clients should treat the value as a date only.

A local time on a daylight saving time (DST) transition must be resolved with the RFC 9557 / Temporal `"compatible"` rule:

- **Repeated hour** (clocks fall back): the earlier of the two instants. `2026-11-01 1:30am` in Denver is `07:30z`, not `08:30z`.
- **Skipped hour** (clocks spring forward): the wall time moves forward by the length of the gap. `2026-03-08 2:30am` in Denver is read as `3:30am` (`09:30z`).

Authors should prefer `z` for those hours.

A local time whose UTC instant falls outside years 0001–9999 (for example `9999-12-31 11pm` west of UTC) must be rejected.

### Place

Two forms:

1. **Name**: free text resolved with [Nominatim](https://nominatim.org/) search (OpenStreetMap), e.g. `Arnett, OK`, `Show Low, AZ`. Names must not contain `#` (writers replace it with `_`) or line breaks (writers replace them with a space).
2. **Coordinates**: `lat,lon` in decimal degrees, WGS84, positive north/east, optional whitespace around the comma (`39.62261, -102.97337`). Only ASCII digits are used; exponents (`1e3`) are not. Text that does not match `coords` is a name.

Valid ranges: lat in $[-90, 90]$, lon in $[-180, 180]$. Coordinates outside these ranges must be rejected.

#### Time zone of a place

A place's time zone is the IANA zone containing its coordinates. This specification does not mandate a boundary dataset; implementations should use data derived from [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) and keep it current. Near borders and in small enclaves, implementations may disagree; authors should use `z` there.

### Comment

Everything from the first `#` to end of line is the comment, including the `#`. Whether or not a space follows the `#`, the comment is opaque free text and is preserved exactly, including trailing whitespace. The `#` terminates the place, so place names cannot contain `#`, and no whitespace is needed before it (`1,1#tag`).

### Tags

A tag is a `#` that is at the start of the comment or preceded by whitespace, followed by:

- a first character that is a Unicode letter (`L*`), number (`N*`), or `_`, then
- any number of letters, combining marks (`M*`), numbers, `_`, or `-`.

As a regular expression with Unicode properties:

```
(?:^|(?<=\s))#([\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]*)
```

- Tags are case-insensitive for matching; clients should lowercase them for comparison but may preserve case for display.
- Tags form a set (duplicates collapse). Order is not significant.
- A `#` followed by whitespace (`# Marshall Fire`) is the comment delimiter and not a tag.
- A `#` inside a word, such as a URL fragment (`https://example.com/page#section`) or `(#x)`, is not a tag.
- Combining marks belong to the tag: `#हिन्दी` and `#café` (with a combining accent) are whole tags.

Suggested weather tags (non-normative): `#supercell`, `#tornado`, `#landspout`, `#rotorcloud`, `#photogenic`, `#hail`, `#downslope`, `#wildfire`.

## Strict subset

The strict form is machine-oriented and requires no geocoding or time zone data:

```
strict = [ date 1*WS utc-clock 1*WS ] coords [ *WS comment ]
utc-clock = 1*2DIGIT [ ":" 2DIGIT ] "z"
```

- The place must be coordinates; strict parsers must reject place names and lines without a place.
- A clock time, if present, must be UTC (`z`); a date without a clock time is rejected.

## Canonical form

Writers producing the canonical form must:

- Convert time to UTC: `YYYY-MM-DD HH[:MM]z` with a 4-digit year, 2-digit month, day, and hour, and minutes omitted when zero (`2022-12-02 05z`). A date-only time is written `YYYY-MM-DD`.
- Write the place as `lat,lon` with no spaces, each number rounded to 5 decimal places (about 1 m), **ties away from zero** (`1.015625` → `1.01563`), with trailing zeros and a trailing `.` removed, and `-0` written `0`.
- Keep the comment unchanged.
- Join the parts that are present with single spaces.

Canonical lines with a place and a UTC clock time are strict-valid.

The non-canonical **display form** keeps the place name and writes a local time as an `am`/`pm` clock in the **place's** time zone, so that parsing the display form gives back the same instant. A UTC time is written with `z`. With no place, a local time is written in its own zone, and reading it back needs the same fallback zone.

Note that a failed geocode loses information in both forms: the place is unresolved, so its name and any local clock time are not written.

## Parsing

1. Strip a leading byte-order mark and trailing line breaks; reject any remaining line break.
2. Split off the comment at the first `#`.
3. Match an optional date, then an optional clock, at the start; reject malformed dates and clocks (see [Time](#time)). The remainder, trimmed, is the place text.
4. If the place text matches `coords`, use it directly; otherwise geocode it via Nominatim.
5. Derive tags from the comment.
6. Resolve a local clock time using the place's time zone, else the fallback zone.

Parsers must not fail on unknown content in the comment. If geocoding fails, the place is unresolved but the time and comment are still returned.

## Nominatim usage

Clients must follow the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/): identify with a User-Agent, cache results, and limit to 1 request per second. Clients should cache name-to-coordinate results but should not cache service errors (HTTP errors, timeouts). Resolved coordinates are preferred when storing or exchanging data.

## Conformance

[`tests/vectors.json`](tests/vectors.json) lists inputs with their expected canonical form, display form, and tags, or an expected error. Every implementation in this repository runs them.

## Reference implementations

The Python ([`python/`](python/)) and JavaScript/TypeScript ([`js/`](js/)) packages in this repository.

## Known gaps for future versions

- Fractional/second precision.
- Explicit UTC offsets (`-07:00`).
- 24-hour local time without a suffix.
- Elevation/altitude and radius/uncertainty on places.
- Keeping an unresolved place name or local clock time in the canonical form.
