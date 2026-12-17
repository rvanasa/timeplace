<h1 align="center"><code>timeplace</code></h1>

<p align="center">
  Parse and format <b>timeplace</b> values: single lines of text naming a time, a place, and a comment/tag section.
</p>

<p align="center">
  <a href="https://github.com/rvanasa/timeplace/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/rvanasa/timeplace/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://pypi.org/project/timeplace/"><img alt="PyPI" src="https://img.shields.io/pypi/v/timeplace?logo=pypi&logoColor=white&label=PyPI"></a>
  <a href="https://www.npmjs.com/package/timeplace"><img alt="npm" src="https://img.shields.io/npm/v/timeplace?logo=npm&label=npm"></a>
  <a href="https://github.com/rvanasa/timeplace/blob/main/LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="SPEC.md"><img alt="Spec v0.3 (draft)" src="https://img.shields.io/badge/spec-v0.3%20draft-orange"></a>
</p>

<p align="center">
  <a href="SPEC.md"><b>Specification</b></a> ·
  <a href="python/README.md"><b>Python docs</b></a> ·
  <a href="js/README.md"><b>JavaScript docs</b></a> ·
  <a href="https://rvanasa.github.io/timeplace/"><b>API reference</b></a>
</p>

---

```
2026-04-23 8pm Enid, OK #tornado #ef4
```

The goal is to define a standard, plain-text format for severe weather events for interoperability between weather analysis tools (radar, satellite, reanalysis, storm report, and sounding retrieval, plotting).

The format is not specific to weather. It works for any use case that involves a time and a place: wildfires, earthquakes, field observations, photos.

```
2026-04-23 8pm Enid, OK #tornado #ef4
2022-12-02 05z 40.01499,-105.27055 # Downslope windstorm, 50-80mph
2024-04-08 1:30pm Dallas, TX #solar-eclipse
```

> **Documentation:** [Python guide](python/README.md) · [JavaScript guide](js/README.md) · [Format specification](SPEC.md)

## Apps supporting the format

- [Browser demo](https://ryanvandersmith.com/timeplace)
- [Skychaser](https://skychaser.mesoview.app)
- [Cloud inversion forecast](https://inversion.streamlit.app/)
- [Sounding viewer](https://sounding.streamlit.app/)
- [Mountain wave visualizer](https://mtnwave.streamlit.app/)

## Motivation

Severe weather research often starts with a list of events: "Enid, OK tornado", "supercell in southeast Colorado on 7/8/23". In order to view radar, satellite, weather models, etc. for a case study, it is often necessary to use either a pre-existing database such as [Chase Archive](https://chasearchive.com/), [Tornado Archive](https://tornadoarchive.com/home/), the [SPC Events Archive](https://www.spc.noaa.gov/exper/archive/events/), or individual analysis tools which each have their own gaps and limitations.

`timeplace` is a standard text format to solve this problem.

- **Time zone.** `5:30pm` is interpreted in the local zone of the place (DST included). Name a zone in brackets when you want to (`5:30pm[CDT]`, `5:30pm[UTC-5]`, `5:30pm[America/Chicago]`), or use `z` for UTC.
- **Place.** A name (`Arnett, OK`) or a `lat,lon` pair. Names are geocoded; coordinates need no lookup.
- **Context.** The comment and `#tags` stay on the same line as the time and place, so they cannot be separated.
- **Typing.** It is easy to write on a phone in the field and to read in a chat. No schema, no CSV quoting.

Any line can be normalized to a canonical form (UTC time, `lat,lon`) to remove the need for geolocation:

```
2026-04-23 8pm Enid, OK #tornado #ef4   ->   2026-04-24 01z 36.39559,-97.87839 #tornado #ef4
```

Canonical lines need no geocoding or time zone data to read, so they are safe to store in datasets and exchange between tools.

## Quick start

### Python (3.12+)

```sh
pip install timeplace      # or: uv add timeplace
```

```python
from timeplace import parse

event = parse("2026-04-23 8pm Enid, OK #tornado #ef4")
event.time      # datetime(2026, 4, 23, 20, 0, tzinfo=ZoneInfo('America/Chicago'))
event.place     # Place(lat=36.39..., lon=-97.87..., name='Enid, OK')
event.comment   # '#tornado #ef4'
event.tags      # frozenset({'tornado', 'ef4'})

event.format(canonical=True)  # '2026-04-24 01z 36.39559,-97.87839 #tornado #ef4'
```

### JavaScript / TypeScript (Node 24+, ESM)

```sh
npm install timeplace
```

```ts
import { parse } from "timeplace";

const event = await parse("2026-04-23 8pm Enid, OK #tornado #ef4");
event.time;  // { kind: "datetime", instant: Date(2026-04-24T01:00:00Z), timeZone: "America/Chicago" }
event.place; // Place { lat: 36.39..., lon: -97.87..., name: "Enid, OK" }
event.format({ canonical: true }); // "2026-04-24 01z 36.39559,-97.87839 #tornado #ef4"
```

Every part is optional; the order is always time, place, comment.

## Working with event lists

Keep one event per line in a text file:

```
2026-04-23 8pm Enid, OK #tornado #ef4
2025-05-18 5:30pm Arnett, OK #tornado # Several tornadoes
2018-05-28 5pm 39.62261,-102.97337 #landspout # Flagler, CO
2022-12-02 05z Boulder, CO #downslope #wind
```

Python: load events, normalize to canonical lines, and select by tag. Geocoded names are cached and rate-limited to 1 request per second.

```python
from pathlib import Path
from timeplace import parse

events = []
for line in Path("cases.txt").read_text().splitlines():
    if not line.strip():
        continue
    try:
        events.append(parse(line))
    except ValueError as e:
        print(f"skipped {line!r}: {e}")

for event in events:
    if event.place is None:
        continue                         # geocoding failed; time and comment are still available
    print(event.format(canonical=True))  # exact, geocoding-free line to save or share

tornadoes = [event for event in events if "tornado" in event.tags]
```

`event.time` is a timezone-aware `datetime` (convert with `.astimezone(dt.UTC)`), and `event.place.lat` / `event.place.lon` are decimal degrees, ready to feed into your data-retrieval code.

TypeScript: the same flow.

```ts
import { readFileSync } from "node:fs";
import { parse, TimePlaceError } from "timeplace";

for (const line of readFileSync("cases.txt", "utf8").split("\n")) {
  if (!line.trim()) continue;
  try {
    const event = await parse(line);
    if (event.time?.kind === "datetime" && event.place) {
      console.log(event.time.instant.toISOString(), event.place.lat, event.place.lon, [...event.tags]);
    }
  } catch (e) {
    if (!(e instanceof TimePlaceError)) throw e;
    console.warn(`skipped ${JSON.stringify(line)}: ${e.message}`);
  }
}
```

## Using the format in your application

- **Accept lenient input, store canonical output.** Parse what users type, then save `format(canonical=True)` (Python) or `format({ canonical: true })` (JS).
- **Use strict mode for machine data.** `parse(text, strict=True)` / `parseStrict(text)` accept coordinates and UTC clocks, never geocode, and reject everything else.
- **Handle partial results.** If a name cannot be geocoded, the place is `None`/`null` but the time and comment are still returned. A local clock time with no place needs a fallback zone: `parse(text, tz=ZoneInfo("America/Denver"))` or `parse(text, { tz: "America/Denver" })`.
- **Respect Nominatim.** The default geocoder sends a User-Agent, caches in memory, and limits to 1 request per second. Set your own User-Agent for your app, or pass any function `name -> Place | None` for offline or test use. Prefer storing resolved coordinates over re-geocoding.
- **Validate at the edge.** Out-of-range months, hours, years, or latitudes, and malformed clock times such as `20:00` or `1830z`, raise `ValueError` (Python) or `TimePlaceError` (JS) instead of being read as part of the place name.
- **Prefer `z` for DST hours.** A local time in a repeated hour resolves to the earlier instant; one in a skipped hour moves forward (`2:30am` becomes `3:30am`). `z` avoids the question.
- **Prefer `z` near time zone borders.** Python and JavaScript use different boundary datasets, which can disagree in small enclaves.

## Format at a glance

| Part | Forms | Notes |
| --- | --- | --- |
| Time | `2025-05-18`, `2025-05-18 5:30pm`, `2025-05-18 5:30 PM`, `2022-12-02 05z`, `2022-12-02 18:30:15.25z` | `am`/`pm` is local to the place; `z` is UTC, 24-hour. Seconds and milliseconds are optional. Date alone is allowed. Years 0001–9999. |
| Zone | `8pm[CDT]`, `2pm[UTC-5]`, `7:30pm[GMT+5:30]`, `8pm[America/Chicago]`, `20:00[CDT]` | Optional, in brackets after the clock; overrides the place's zone. Abbreviations are North American fixed offsets and must fit the place. A 24-hour clock needs a zone. |
| Place | `Arnett, OK`, `40.01499,-105.27055` | Names are geocoded (Nominatim); coordinates are WGS84 decimal degrees. Names cannot contain `#`. |
| Comment | `# any text`, `#tornado #ef4` | Starts at the first `#`. `#word` tokens (preceded by start or whitespace) are tags, lowercased; `# text` and URL fragments are not. Tags may use any script (`#हिन्दी`). |

Not supported: ISO offsets such as `-07:00` (write `[UTC-7]`), 24-hour local time without a zone, precision below a millisecond, elevation, and place uncertainty.

> **Full specification:** the grammar, strict subset, and canonical form are in [SPEC.md](SPEC.md) (version 0.3, draft).

## Specification and implementations

| Language | Directory | Install | Registry | Documentation |
| --- | --- | --- | --- | --- |
| Python 3.12+ | [python/](python/) | `pip install timeplace` | [PyPI](https://pypi.org/project/timeplace/) | [Python guide](python/README.md) |
| JavaScript / TypeScript | [js/](js/) | `npm install timeplace` | [npm](https://www.npmjs.com/package/timeplace) | [JS guide](js/README.md) · [API reference](https://rvanasa.github.io/timeplace/) |

Both implementations run the shared test inputs in [tests/vectors.json](tests/vectors.json), so they agree on every case listed there. Add a case there when the format's behavior changes.

Releases are tagged `py-v*` (PyPI) and `js-v*` (npm).
