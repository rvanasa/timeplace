# `timeplace`

<p align="center">
  <a href="https://github.com/rvanasa/timeplace/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/rvanasa/timeplace/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://pypi.org/project/timeplace/"><img alt="PyPI" src="https://img.shields.io/pypi/v/timeplace?logo=pypi&logoColor=white&label=PyPI"></a>
  <a href="https://pypi.org/project/timeplace/"><img alt="Python versions" src="https://img.shields.io/pypi/pyversions/timeplace?logo=python&logoColor=white"></a>
  <a href="https://github.com/rvanasa/timeplace"><img alt="GitHub" src="https://img.shields.io/badge/GitHub-rvanasa%2Ftimeplace-181717?logo=github"></a>
  <a href="https://github.com/rvanasa/timeplace/blob/main/LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

<p align="center">
  <a href="../README.md"><b>Project home</b></a> ·
  <a href="../SPEC.md"><b>Specification</b></a> ·
  <a href="../js/README.md"><b>JavaScript docs</b></a> ·
  <a href="https://rvanasa.github.io/timeplace/"><b>API reference</b></a>
</p>

Parse and format **timeplace** lines: a single line of text naming a time, a place, and a comment.

```
2026-04-23 8pm Enid, OK #tornado #ef4
2022-12-02 05z 40.01499,-105.27055 # Downslope windstorm, 50-80mph
```

See [SPEC.md](../SPEC.md) for the format. Requires Python 3.12+.

## Install

```sh
uv add timeplace      # or: pip install timeplace
```

## Demo app

Try the in-browser demo at https://ryanvandersmith.com/timeplace.

## Parsing

Every part of a line is optional, but the order is always time, place, comment.

```python
import datetime as dt
from timeplace import parse

event = parse("2021-12-30 2pm Boulder, CO # Marshall Fire downslope wind, 100mph")
event.time     # datetime(2021, 12, 30, 14, 0, tzinfo=ZoneInfo('America/Denver'))
event.place    # Place(lat=40.01..., lon=-105.27..., name='Boulder, CO')
event.comment  # '# Marshall Fire downslope wind, 100mph'
```

Place names are geocoded with Nominatim (OpenStreetMap). Local clock times (`am`/`pm`) use the
time zone of the place; `z` times are UTC.

```python
parse("2022-12-02 05z Boulder, CO")            # UTC time
parse("2018-05-28 5pm 39.62261,-102.97337")    # coordinates: no geocoding needed
parse("2026-1-2")                              # date only -> event.time is a datetime.date
parse("Show Low, AZ")                          # place only
parse("#rotorcloud")                           # comment only
parse("2026-01-12 10am Nowhere")               # geocoding failed: event.place is None, event.time is a date
```

`TimePlace.parse(text)` is equivalent to `parse(text)`.

### Explicit time zones

A zone written after the clock overrides the place's zone. Times have millisecond precision
(`2022-12-02 05:30:15.25z`).

```python
parse("2026-04-23 8pm[CDT] Enid, OK").time            # fixed offset UTC-5
parse("2026-04-23 2pm[UTC-5]").time                   # fixed offset UTC-5
parse("2026-04-23 7:30pm[GMT+5:30] 1,1").time         # fixed offset UTC+5:30
parse("2026-04-23 8pm[America/Chicago] Enid, OK").time  # tzinfo=ZoneInfo('America/Chicago')
parse("2026-04-23 20:00[CDT] Enid, OK").time          # 24-hour clocks need a zone
```

Zones are always in brackets; a word after the clock (`8pm Est Park`) is part of the place.

Abbreviations (`EST`/`EDT`, `CST`/`CDT`, `MST`/`MDT`, `PST`/`PDT`, `AKST`/`AKDT`, `HST`,
`AST`/`ADT`, `NST`/`NDT`) are fixed offsets, listed in `ZONE_ABBREVIATIONS`. They are accepted
for any place in the Americas (so SPC-style `8pm[CDT] Boulder, CO` works); elsewhere the place's
zone must use that offset, so `8pm[AST] Riyadh` (where AST means UTC+3) raises `ValueError`.

### Daylight saving time

On a daylight saving time change, a local time in the repeated hour resolves to the earlier
instant, and one in the skipped hour moves forward (`2:30am` becomes `3:30am`), as in
RFC 9557 / Temporal's `"compatible"` rule. This is Python's `fold=0` behavior.

### Fallback time zone

When the line names no zone and the place is missing or unresolved, a local clock time cannot
be resolved. Supply `tz`:

```python
from zoneinfo import ZoneInfo

event = parse("2026-01-12 10am", tz=ZoneInfo("America/Denver"))
event.time  # datetime(2026, 1, 12, 10, 0, tzinfo=ZoneInfo('America/Denver'))
```

### Invalid values

```python
parse("2026-13-01")                # ValueError: month must be in 1..12
parse("2026-01-01 13pm 1,1")       # ValueError: invalid 12-hour clock hour
parse("2026-04-23 20:00 Enid, OK") # ValueError: invalid clock time (24-hour clock needs a zone)
parse("2026-04-23 8pm[UTC-15]")    # ValueError: UTC offset out of range
parse("2026-04-23 2pm UTC-5")      # ValueError: invalid time zone (write zones in brackets)
parse("2026-04-23 8pm[Mars/Base]") # ValueError: unknown time zone
parse("2026-01-011,1")             # ValueError: invalid date (no space after the date)
parse("0000-01-01")                # ValueError: year out of range 0001-9999
parse("100,0")                     # ValueError: latitude out of range
```

Malformed clock times are errors rather than part of the place name, so a typo is never sent to
the geocoder. Text after the date that does not look like a clock (`10 Downing St`) is still a
place name.

### Strict mode

`strict=True` accepts coordinates and UTC clocks, never geocodes, and raises
`ValueError` for anything else. Use it for machine-generated data.

```python
parse("2022-12-02 05z 40.01499,-105.27055 # hi", strict=True)  # OK
parse("Boulder, CO", strict=True)                              # ValueError
parse("2022-12-02 5pm 1,1", strict=True)                       # ValueError (not UTC)
```

## Tags

Tags are `#word` tokens in the comment, lowercased, as a `frozenset`. A tag starts with a letter,
digit, or `_` and continues with letters, combining marks, digits, `_`, or `-`, so tags in any
script work (`#हिन्दी`). `# text` (hash then space) is the comment delimiter, and `(#x)` and URL
fragments are ignored.

```python
event = parse("2026-10-21 1,1 #Photogenic #supercell https://x.com/a#frag #a-b")
event.tags  # frozenset({'photogenic', 'supercell', 'a-b'})
```

## Formatting

`str(event)` / `event.format()` gives the display form, which always parses back to the same
instant. UTC times are written with `z`. Other times are written `am`/`pm` in their own zone:
bare (`8pm`) when that reads the same in the place's zone, else with the zone
(`8pm[America/Chicago]`, or `8pm[UTC-5]` for fixed offsets). The place is its name, or `lat,lon`
when it has no name. Microseconds are truncated to milliseconds.
`format(canonical=True)` gives the canonical form: UTC time, `lat,lon` rounded to 5 decimals
(ties away from zero). Times that fall outside years 0001–9999 in UTC raise `ValueError`.

```python
event = parse("2022-12-02 5am Boulder, CO # Downslope")
str(event)                     # '2022-12-02 5am Boulder, CO # Downslope'
event.format(canonical=True)   # '2022-12-02 12z 40.01499,-105.27055 # Downslope'

str(parse("2026-04-23 8pm[CDT] Boulder, CO"))  # '2026-04-23 8pm[UTC-5] Boulder, CO'
str(parse("2026-01-12 10am", tz=ZoneInfo("America/Denver")))  # '2026-01-12 10am[America/Denver]'
```

## Building values directly

`TimePlace` is a frozen dataclass; `time` must be timezone-aware (or a `date`).

```python
import datetime as dt
from timeplace import Place, TimePlace

event = TimePlace(
    time=dt.datetime(2026, 4, 23, 20, tzinfo=dt.UTC),
    place=Place(36.3956, -97.8784, "Enid, OK"),
    comment="#tornado #ef4",
)
event.format(canonical=True)          # '2026-04-23 20z 36.3956,-97.8784 #tornado #ef4'
event.replace(comment="# updated")    # new TimePlace with a different comment
Place(36.3956, -97.8784).timezone()   # ZoneInfo('America/Chicago')
Place(91, 0)                          # ValueError
```

## Geocoding

The default geocoder is `NominatimGeocoder`: it sends a `timeplace` User-Agent, caches results
in memory, and limits requests to 1 per second, as the
[Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) requires.
Failures return `None`; service errors are not cached, so a later call retries.

Use your own user agent or settings:

```python
from timeplace import NominatimGeocoder, parse

geocoder = NominatimGeocoder("my-app/1.0 (me@example.com)", min_interval=1.0, timeout=10)
event = parse("2025-05-18 5:30pm Arnett, OK", geocoder=geocoder)
```

A geocoder is any `Callable[[str], Place | None]`, so offline lookups and test doubles are easy:

```python
from timeplace import Place, parse

known = {"Boulder, CO": Place(40.01499, -105.27055, "Boulder, CO")}
event = parse("2021-12-30 2pm Boulder, CO", geocoder=known.get)
```

## Development

```sh
uv sync
uv run pytest          # offline: Nominatim is mocked; includes the shared ../tests/vectors.json
uv run pytest --live   # also run tests against the real Nominatim service
uv run ruff check
uv run mypy src tests
```

Live tests are marked `live` and skipped by default. In CI they run only via manual
"Run workflow" with the `live` input enabled.

