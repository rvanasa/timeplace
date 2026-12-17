# TimePlace Format Specification

Version: 0.3 (draft)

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
2026-04-23 8pm[CDT] Enid, OK # time zone abbreviation
2026-04-23 20:00[UTC-5] Enid, OK # 24-hour clock with a UTC offset
2026-04-23 8pm[America/Chicago] 36.3956,-97.8784 # IANA time zone
2022-12-02 05:30:15.25z 40.01499,-105.27055 # seconds and milliseconds
```

## Grammar

The grammar uses [ABNF](https://www.rfc-editor.org/rfc/rfc5234) conventions; quoted strings are case-insensitive, so `"z"` matches `z` and `Z`, and `"am"` matches `am`, `AM`, `Am`.

```
timeplace = [ time ] *WS [ place ] [ comment ]
time      = date [ 1*WS clock ]                  ; followed by WS, "#", or end of line
date      = 4DIGIT "-" 1*2DIGIT "-" 1*2DIGIT
clock     = hms "z"                              ; UTC
          / hms [ SP ] ( "am" / "pm" ) [ zone ]  ; 12-hour
          / hh ":" mm [ ":" ss [ "." frac ] ] zone  ; 24-hour, needs an explicit zone
hms       = hh [ ":" mm [ ":" ss [ "." frac ] ] ]
hh        = 1*2DIGIT
mm        = 2DIGIT
ss        = 2DIGIT
frac      = 1*3DIGIT                             ; milliseconds
zone      = [ SP ] "[" zone-name "]"             ; no whitespace inside the brackets
zone-name = abbreviation                         ; [CDT] (see the table below)
          / ( "utc" / "gmt" ) [ offset ]         ; [UTC], [UTC-5], [GMT+5:30]
          / iana-name                            ; [America/Chicago]
offset    = ( "+" / "-" ) 1*2DIGIT [ ":" 2DIGIT ]
place     = coords / name
coords    = number *WS "," *WS number
number    = [ "+" / "-" ] ( 1*DIGIT [ "." *DIGIT ] / "." 1*DIGIT )
name      = 1*( any char except "#" and line breaks )
comment   = "#" *( any char except line breaks )
DIGIT     = %x30-39                              ; ASCII digits only
WS        = whitespace other than line breaks
SP        = " "
```

Every part is optional; a line may be only a date, only a place, only a comment, or any combination, but the order is always time, place, comment. Leading whitespace on the line and whitespace around the place are ignored.

A timeplace is one line. A parser may strip one leading byte-order mark (U+FEFF) and trailing `\r`/`\n`, and must reject a line that still contains a line break.

## Components

### Time

- **Date** is an ISO 8601 calendar date `YYYY-MM-DD`. Month and day may omit leading zeros. The year must be 0001–9999.
- **Clock time** is optional. Without one, the value is a date only.
- Hour is 1 or 2 digits. Minutes (`:MM`) and seconds (`:SS`) are two digits each and default to `00`; seconds need minutes. A fraction of a second (`.f`, `.ff`, or `.fff`) needs seconds and has at most millisecond precision. Leap seconds (`:60`) are not supported.
- **Suffix and zone:**
  - `z` (either case): UTC, 24-hour clock, hour 0–23 (`05z`, `18:30z`, `05:30:15.25z`). `1830z`-style is not allowed, and `z` cannot be combined with a zone (`05z[CDT]`).
  - `am` / `pm` (any case, optionally after one space: `5pm`, `5 PM`): 12-hour clock, hour 1–12. `12am` is midnight, `12pm` is noon. An optional [explicit zone](#explicit-time-zones) may follow; without one the time is [local to the place](#local-times).
  - A 24-hour clock without `z` (`20:00`) is allowed only with an explicit zone, and must include minutes: `20:00[CDT]`, not `20[CDT]`.
- **Malformed times are errors.** Text right after a date that is clearly meant as a clock but does not match `clock` must be rejected, not read as part of the place name. This includes `20:00` with no zone, `1830z`, `5:5pm`, `5:30.5z`, `5 z`, and a clock with no whitespace after it (`5pmBoulder`). Likewise a malformed or unknown zone (`8pm[UTC-5:7]`, `8pm[Not/AZone]`, `8pm[America/New York]`) and a zone written without brackets after the clock (`2pm UTC-5`, `2pm UTC`) must be rejected. Text after the date that does not start like a clock (`10 Downing St`, `10 amherst`) is a place name. Text that starts like a date (`YYYY-M`) but is not a valid `date` followed by whitespace, `#`, or end of line (`2026-01-011,1`, `2022-12-02T05z`) must be rejected.
- Out-of-range values (month 13, February 30, `13pm`, `0am`, `24z`, `:60`) must be rejected.

#### Explicit time zones

A zone written in brackets right after the clock (`8pm[CDT]`, or `8pm [CDT]` with one space) overrides the place's zone. The brackets hold one of three forms, checked in this order and matched case-insensitively:

| Form | Examples | Meaning |
| --- | --- | --- |
| Abbreviation | `8pm[CDT]`, `20:00[EST]` | A fixed offset from the table below, whatever the season (`8pm[CST]` in July is UTC-6). |
| UTC offset | `2pm[UTC-5]`, `20:00[UTC-05:00]`, `7:30pm[GMT+5:30]`, `2pm[UTC]` | A fixed offset from UTC, at most 14 hours. `GMT` is a synonym for `UTC`. `[UTC]` (or `[UTC+0]`) is the same as `z`. |
| IANA name | `8pm[America/Chicago]`, `20:00[america/denver]` | The [IANA time zone](https://www.iana.org/time-zones), with its DST rules. The brackets cannot hold an ISO offset (`[+05:00]` is an error). |

| Abbreviation | Offset | Abbreviation | Offset |
| --- | --- | --- | --- |
| `EST` | UTC-5 | `EDT` | UTC-4 |
| `CST` | UTC-6 | `CDT` | UTC-5 |
| `MST` | UTC-7 | `MDT` | UTC-6 |
| `PST` | UTC-8 | `PDT` | UTC-7 |
| `AKST` | UTC-9 | `AKDT` | UTC-8 |
| `HST` | UTC-10 | | |
| `AST` | UTC-4 | `ADT` | UTC-3 |
| `NST` | UTC-3:30 | `NDT` | UTC-2:30 |

Only bracketed text is a zone. Apart from `UTC` and `GMT`, which are errors without brackets, a word after the clock is part of the place name, even if it looks like a zone: `8pm Est Park` is Est Park in the place's zone. If a place starting with an abbreviation cannot be geocoded (`8pm CDT Nowhere`), parsers should reject the line with a hint to write `8pm[CDT]`, since the author probably meant a zone.

**Abbreviations and the place.** The abbreviations are North American; elsewhere the same letters can mean something else (`AST` is Arabia Standard Time, UTC+3; `CST` is China Standard Time, UTC+8). When a line has a resolved place, an abbreviation must be rejected unless either:

- the place's time zone is in the Americas or nearby waters: a zone named `America/*`, `Pacific/Honolulu`, `Atlantic/Bermuda`, or `Etc/GMT+3` through `Etc/GMT+12`. Any abbreviation is accepted there, so US weather products that give times in Central time nationwide (`8pm[CDT] Boulder, CO`) are valid; or
- the place's time zone uses the abbreviation's offset at some point within six months of the time.

So `8pm[AST] Riyadh` and `8pm[CST] Shanghai` are errors; write `8pm[UTC-4]` to mean UTC-4 there. UTC offsets and IANA names are never checked against the place.

#### Local times

A 12-hour time with no explicit zone is interpreted in the time zone of the place. If the place is absent or cannot be resolved, clients may supply a fallback zone; without one, the local clock time is unresolvable and clients should treat the value as a date only.

A local time on a daylight saving time (DST) transition, in the place's zone or an `[IANA]` zone, must be resolved with the RFC 9557 / Temporal `"compatible"` rule:

- **Repeated hour** (clocks fall back): the earlier of the two instants. `2026-11-01 1:30am` in Denver is `07:30z`; write `1:30am[MST]` or `1:30am[UTC-7]` for the later one (`08:30z`).
- **Skipped hour** (clocks spring forward): the wall time moves forward by the length of the gap. `2026-03-08 2:30am` in Denver is read as `3:30am` (`09:30z`).

Authors should prefer `z` or a fixed offset for those hours.

A time whose UTC instant falls outside years 0001–9999 (for example `9999-12-31 11pm` west of UTC) must be rejected.

### Place

Two forms:

1. **Name**: free text resolved with [Nominatim](https://nominatim.org/) search (OpenStreetMap), e.g. `Arnett, OK`, `Show Low, AZ`. Names must not contain `#` (writers replace it with `_`) or line breaks (writers replace them with a space).
2. **Coordinates**: `lat,lon` in decimal degrees, WGS84, positive north/east, optional whitespace around the comma (`39.62261, -102.97337`). Only ASCII digits are used; exponents (`1e3`) are not. Text that does not match `coords` is a name.

Valid ranges: lat in $[-90, 90]$, lon in $[-180, 180]$. Coordinates outside these ranges must be rejected.

#### Time zone of a place

A place's time zone is the IANA zone containing its coordinates. This specification does not mandate a boundary dataset; implementations should use data derived from [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) and keep it current. Near borders and in small enclaves, implementations may disagree; authors should use `z` or an explicit zone there.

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
strict    = [ date 1*WS utc-clock 1*WS ] coords [ *WS comment ]
utc-clock = hms "z"
```

- The place must be coordinates; strict parsers must reject place names and lines without a place.
- A clock time, if present, must be UTC (`z`), with optional seconds and milliseconds. Explicit zones and `am`/`pm` are rejected, as is a date without a clock time.

## Canonical form

Writers producing the canonical form must:

- Convert time to UTC: `YYYY-MM-DD HH[:MM[:SS[.fff]]]z` with a 4-digit year and 2-digit month, day, hour, minutes, and seconds. Write minutes only when minutes, seconds, or milliseconds are nonzero; seconds only when seconds or milliseconds are nonzero; and the fraction with trailing zeros removed (`2022-12-02 05z`, `05:30z`, `05:00:15z`, `05:30:15.25z`). Precision finer than a millisecond is truncated. A date-only time is written `YYYY-MM-DD`.
- Write the place as `lat,lon` with no spaces, each number rounded to 5 decimal places (about 1 m), **ties away from zero** (`1.015625` → `1.01563`), with trailing zeros and a trailing `.` removed, and `-0` written `0`.
- Keep the comment unchanged.
- Join the parts that are present with single spaces.

Canonical lines with a place and a UTC clock time are strict-valid.

## Display form

The non-canonical display form keeps the place name and writes times for people, while still parsing back to the same instant:

- A UTC time is written with `z` (canonical clock).
- Otherwise the clock is written as `am`/`pm` in the time's own zone, with seconds and milliseconds as in the canonical form:
  - **Bare** (`8pm`) when that wall clock, read in the place's zone, gives the same instant. A time written `8pm[CDT] Enid, OK` in summer displays as `8pm Enid, OK`.
  - Otherwise **with its IANA zone** (`8pm[America/Chicago]`) when the time's zone is an IANA zone and the wall clock reads back to the same instant in it. This includes a local time with no place, so its zone is not lost.
  - Otherwise **with a UTC offset** (`8pm[UTC-5]`, `7:30pm[UTC+5:30]`): fixed-offset zones, abbreviations (`8pm[CST] Enid, OK` in July displays as `8pm[UTC-6] Enid, OK`), and the later of a repeated hour (`1:30am[UTC-7]`).

Note that a failed geocode loses information in both forms: the place is unresolved, so its name and any local clock time that depended on it are not written.

## Parsing

1. Strip a leading byte-order mark and trailing line breaks; reject any remaining line break.
2. Split off the comment at the first `#`.
3. Match an optional date, then an optional clock with an optional zone, at the start; reject malformed dates, clocks, and zones (see [Time](#time)). The remainder, trimmed, is the place text.
4. If the place text matches `coords`, use it directly; otherwise geocode it via Nominatim.
5. Derive tags from the comment.
6. Resolve the clock time in the explicit zone if one was written, else the place's time zone, else the fallback zone.

Parsers must not fail on unknown content in the comment. If geocoding fails, the place is unresolved but the time and comment are still returned.

## Nominatim usage

Clients must follow the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/): identify with a User-Agent, cache results, and limit to 1 request per second. Clients should cache name-to-coordinate results but should not cache service errors (HTTP errors, timeouts). Resolved coordinates are preferred when storing or exchanging data.

## Conformance

[`tests/vectors.json`](tests/vectors.json) lists inputs with their expected canonical form, display form, and tags, or an expected error. Every implementation in this repository runs them, and checks that each display form parses back to the same canonical form.

## Reference implementations

The Python ([`python/`](python/)) and JavaScript/TypeScript ([`js/`](js/)) packages in this repository.

## Changes

- **0.3:** seconds and milliseconds; explicit time zones in brackets (`[CDT]`, `[UTC-5]`, `[America/Chicago]`), with North American abbreviations checked against the place; 24-hour clocks with an explicit zone; the display form writes a zone when the place's zone would read back differently; malformed dates, clocks, and zones are errors; years limited to 0001–9999; DST, coordinate rounding, and tag characters pinned down; single-line rule.
- **0.2:** first published draft.

## Known gaps for future versions

- Sub-millisecond precision.
- 24-hour local time without a zone.
- Elevation/altitude and radius/uncertainty on places.
- Keeping an unresolved place name or local clock time in the canonical form.
