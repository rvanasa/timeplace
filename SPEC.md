# TimePlace Format Specification

Version: 0.1 (draft)

A **timeplace** (or TimePlace) is a single line of text naming a moment or range, a place or path, and an optional free-form comment. It is designed for sharing weather events in chat, social media, and text files while remaining easy to parse.

## Examples

```
2026-04-23 8pm Enid, OK #tornado #ef4
2025-05-18 5:30pm Arnett, OK # Several tornadoes
2026-10-21 6:30pm Show Low, AZ #photogenic #supercell https://x.com/craigmatthews48/status/2113036632744218761
2021-12-30 2pm Boulder, CO # Marshall Fire downslope wind, 100mph
2022-12-02 05z Boulder, CO # Downslope wind, 50-80mph
2022-12-02 05Z Boulder, CO # identical UTC time using capital Z
2018-05-28 5pm 39.62261,-102.97337 # Flagler, CO - multiple landspouts
2021-12-10 7pm Monette, AR -- 2021-12-11 12:15am Bremen, KY # Illustrative quad-state supercell: start and end times and places
2026-05-01 10am Enid, OK -- 11am # Same day and place; ends before 11am
2026-05-01 11pm Enid, OK -- 1am # End clock rolls over to May 2
2026-05-01 10am Enid, OK -- Boulder, CO # End place only; no end time
2026-05-01 -- 10am Enid, OK # Local midnight to 10am, with a space before --
2026-05-01 12z-14z 1,1 # Single-hyphen clock range in UTC
2026-05 Enid, OK--2026-06 # All of May, ending at local midnight on June 1
2026-- Enid, OK # All of 2026 in Enid's time zone
2026-05-01-- Boulder, CO # All of May 1, from local midnight to the next
2026-2027 Enid, OK # Single-hyphen year range, equivalent to 2026--
2026--2026 Enid, OK # Empty range: equal start and end
```

The quad-state line is illustrative, not a reconstruction of the storm's track.

## Grammar

```
timeplace = [ time ] [ SP ] [ place ] [ " -- " endpoint ] [ comment ]
          / date "--" [ SP place ] [ comment ]
endpoint  = [ end-time ] [ SP ] [ end-place ]
time      = date [ SP clock ]
end-time  = date [ SP clock ] / clock
date      = YYYY "-" M[M] "-" D[D] / partial-date
partial-date = YYYY / YYYY "-" M[M]
clock     = H[H] [ ":" MM ] zone
zone      = "z" / "Z" / "am" / "pm" / SP "AM" / SP "PM"
place     = coords / name
coords    = lat [ WS ] "," [ WS ] lon
name      = 1*( any char except "#" )
comment   = "#" *( any char )
```

All components are optional in the lenient syntax; a line may be only a date, only a place, only a comment, or any combination, but the order is always time, place, range endpoint, comment. Partial dates are only accepted when an end time is present. A time range requires a start date. The separator `--` can be surrounded by whitespace or written without it. It is reserved and cannot occur in a place name. Single `-` is also accepted between two years (e.g. `2026-2027`) or two clock times (e.g. `12z-14z`); `2026-05` remains a year and month, not a range. A place after a single-hyphen year range belongs to its start.

## Components

### Time

- Date is ISO 8601 calendar date `YYYY-MM-DD`. Month and day may omit leading zeros.
- Clock time is optional. Without a clock time, the value is a date only.
- Hour may be 1 or 2 digits; minutes are optional (`:MM`) and default to `00`.
- Suffix:
  - UTC is written with either lowercase `z` or uppercase `Z`; both are accepted and mean the same thing (`05z` and `05Z` are both valid UTC times). 24-hour clock format is used (`05z`, `18:30z`); `1830z`-style is NOT allowed.
  - `am` / `pm` (case-insensitive): 12-hour local time. `12am` is midnight, `12pm` is noon.
- Local times are interpreted in the time zone of the place. If the place is absent and no zone is supplied by the client, a local clock time is unresolvable and clients should treat it as time-unknown.
- Local times that are ambiguous or nonexistent due to DST transitions should be resolved per the client's time zone library; authors should prefer `z` for those hours.

### Ranges

- The endpoint can specify an end time, an end place, or both. In a time range, if only one place is specified, it applies to both endpoints, even if written after the end time. When both places are specified, each endpoint uses its own zone. A place-only endpoint instead denotes an end place without adding an end time.
- Every time range includes its start instant and excludes its end instant, including when both clocks are explicit. Equal instants therefore represent an empty range.
- An end clock without a date uses the start date. If its wall clock is earlier than the start clock, it uses the next date. If the two clocks use different time zones, the end date is required. After resolution, an end instant earlier than the start instant is invalid; equal instants are allowed.
- A date without a clock denotes midnight at the beginning of that date; a year or month denotes midnight on its first day. Thus `2026--2027` covers 2026, while `2026--2026` is empty.
- `--` immediately after a single date, month, or year, followed by an optional place and comment, denotes the whole calendar period: `2026--` means `2026--2027`, and `2026-05-01--` means `2026-05-01--2026-05-02`. The end is the next local midnight, including DST changes. For an explicit endpoint, write the endpoint after the separator. Whole-period shorthand is not canonical.
- To distinguish whole-period shorthand from a range ending at a clock, whitespace is required before the separator in clock ranges: `2026-05-01--10am` and `2026-05-01-- 10am` are invalid; write `2026-05-01 -- 10am`. A clock-like place name immediately after a whole-period marker is likewise not accepted in this position.
- Each local endpoint uses its own place's time zone, or the client-supplied fallback if the place is absent or unresolved. If neither exists, a `z` clock on either endpoint supplies UTC as the fallback. Otherwise, an unresolvable time range is rejected.
- A place-only endpoint does not imply an end time. The comment follows the complete range.

### Place

Two forms:

1. **Name**: free text resolved with [Nominatim](https://nominatim.org/) search (OpenStreetMap), e.g. `Arnett, OK`, `Show Low, AZ`. Leading and trailing whitespace is trimmed. Names must not contain `#` (writers replace it with `_`).
2. **Coordinates**: `lat,lon` in decimal degrees, WGS84, positive north/east, optional whitespace around the comma (`39.62261,-102.97337`). Writers should use at most 5 decimal places (about 1 m).

Valid ranges: lat in $[-90, 90]$, lon in $[-180, 180]$.

### Comment

Everything from the first `#` to end of line is the comment, including the `#`. Whether or not a space follows the `#`, the comment is opaque free text. The `#` terminates the place, so place names cannot contain `#`.

### Tags

Clients extract tags from the comment with:

```
#(\w[\w\-_]*)
```

- A tag is `#` followed by a word character, then word characters or `-`.
- Tags are case-insensitive for matching; clients should lowercase them for comparison but may preserve case for display.
- Tags form a set (duplicates collapse). Order is not significant.
- A `#` followed by whitespace (`# Marshall Fire`) is the comment delimiter and not a tag.
- URLs and other text in the comment are preserved verbatim. Clients should not extract tags from URL fragments (`https://example.com/page#section`); a tag must be preceded by start-of-comment or whitespace.

Suggested weather tags (non-normative): `#supercell`, `#tornado`, `#landspout`, `#rotorcloud`, `#photogenic`, `#hail`, `#downslope`, `#wildfire`.

## Strict subset

The strict form is machine-oriented and requires no geocoding:

```
strict = [ date SP clock ] SP lat "," lon [ SP "--" SP [ end-time ] [ SP lat "," lon ] ] [ SP comment ]
```

- Place must be a `lat,lon` pair (whitespace around comma allowed).
- Clock time, if present, should be UTC (`z`) so no time zone lookup is needed.
- Strict parsers reject place names.
- For time ranges, both clocks must be present and UTC; the end date and end coordinates may be omitted when inherited. A place-only endpoint may instead provide end coordinates.

## Canonical form

Writers producing the canonical form must:

- Convert time to UTC: `YYYY-MM-DD HH[:MM]z` with 2-digit month/day, minutes omitted when zero (`2022-12-02 05z`).
- Write the place as `lat,lon` rounded to at most 5 decimals with no spaces.
- Separate endpoints with ` -- `, including spaces.
- For an end time, omit its date when it matches the start date in UTC, or is the next day and its clock is earlier (so rollover recovers that date). Omit an end place matching the start place when an end time is present; otherwise retain the end place. Keep an explicit end time even when it equals the start. In display form, retain the end date when the endpoint clock zones differ.
- Keep the comment unchanged.

Canonical lines with a start place and resolved UTC clock times are strict-valid and compare equal when they describe the same endpoints.

Non-canonical (display) form keeps local time with `am`/`pm` and the place name.

## Parsing

1. Split off the comment at the first `#`, then identify an optional `--` range or whole-period suffix.
2. Match an optional date and clock at the start of each endpoint; the remainder is its place text.
3. If a place text matches the `coords` production, use it directly; otherwise geocode via Nominatim.
4. Derive tags from the comment.
5. Resolve local clock times using each endpoint's place or the fallback zone.

Parsers must not fail on unknown content in the comment. If geocoding fails, the place is unresolved but the time and comment are still returned.

## Nominatim usage

Clients must follow the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/): identify with a User-Agent, cache results, and limit to 1 request per second. Clients should cache name-to-coordinate results; resolved coordinates are preferred when storing or exchanging data.

## Reference implementation

`src/time_place.py` in the `wx-nowcast` project (`TimePlace.parse`, `TimePlace.format`, `TimePlace.tags`).

## Known gaps for future versions

- Fractional/second precision.
- Explicit UTC offsets (`-07:00`).
- 24-hour local time without a suffix.
- Elevation/altitude and radius/uncertainty on places.
