# `timeplace`

<p align="center">
  <a href="https://github.com/rvanasa/timeplace/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/rvanasa/timeplace/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://www.npmjs.com/package/timeplace"><img alt="npm" src="https://img.shields.io/npm/v/timeplace?logo=npm&label=npm"></a>
  <a href="https://www.npmjs.com/package/timeplace"><img alt="Node versions" src="https://img.shields.io/node/v/timeplace?logo=nodedotjs&logoColor=white"></a>
  <a href="https://github.com/rvanasa/timeplace"><img alt="GitHub" src="https://img.shields.io/badge/GitHub-rvanasa%2Ftimeplace-181717?logo=github"></a>
  <a href="https://github.com/rvanasa/timeplace/blob/main/LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

<p align="center">
  <a href="../README.md"><b>Project home</b></a> ·
  <a href="../SPEC.md"><b>Specification</b></a> ·
  <a href="../python/README.md"><b>Python docs</b></a> ·
  <a href="https://rvanasa.github.io/timeplace/"><b>API reference</b></a>
</p>

Parse and format **timeplace** lines: a single line of text naming a time, a place, and a comment. See [SPEC.md](../SPEC.md) for the format. Requires Node 24+; ESM only.

```
2026-04-23 8pm Enid, OK #tornado #ef4
2022-12-02 05z 40.01499,-105.27055 # Downslope windstorm, 50-80mph
```

## Install

```sh
npm install timeplace
```

## Demo app

Try the in-browser demo at https://ryanvandersmith.com/timeplace.

## Parsing

Every part of a line is optional, but the order is always time, place, comment. `parse` is async because place names are geocoded with Nominatim (OpenStreetMap).

```ts
import { parse } from "timeplace";

const event = await parse("2021-12-30 2pm Boulder, CO # Marshall Fire downslope wind, 100mph");
event.time;     // { kind: "datetime", instant: Date(2021-12-30T21:00:00Z), timeZone: "America/Denver" }
event.place;    // Place { lat: 40.01..., lon: -105.27..., name: "Boulder, CO" }
event.comment;  // "# Marshall Fire downslope wind, 100mph"
```

Local clock times (`am`/`pm`) use the time zone of the place; `z` times are UTC (`timeZone: "UTC"`). A date without a resolvable clock time is `{ kind: "date", year, month, day }`. Missing parts are `null`.

If geocoding fails, `event.place` is `null` and the time and comment are still returned. When the place is missing or unresolved, pass a fallback zone with `tz`:

```ts
await parse("2026-01-12 10am", { tz: "America/Denver" });
```

Invalid values throw `TimePlaceError`.

### Ranges

```ts
const event = await parse("2021-12-10 7pm Monette, AR -- 2021-12-11 12:15am Bremen, KY #quad-state");
event.endTime;  // resolved end instant and time zone
event.endPlace; // Place for Bremen, KY
```

End date, time, and place may be omitted where implied; `-- 1am` after `11pm` means
the next day, and `-- Boulder, CO` specifies only an end place. End dates are required
when clock zones differ. All time ranges include the start and exclude the end.
`2026--2027` covers 2026; `2026--` and `2026-05-01--` cover a whole year and day.
Unresolvable or reversed time ranges throw. See the
[range rules](../SPEC.md#ranges).

### Strict mode

`parseStrict` is synchronous, accepts coordinates and UTC clocks including compact ranges, never geocodes, and throws `TimePlaceError` for anything else.

```ts
parseStrict("2022-12-02 05z 40.01499,-105.27055 # hi");
```

## Tags

`event.tags` is a `Set` of lowercased `#word` tokens from the comment. `# text` and URL fragments are not tags.

## Formatting

`event.toString()` / `event.format()` gives the display form (local time, place name). `event.format({ canonical: true })` gives UTC time and `lat,lon` rounded to 5 decimals.

## Building values directly

```ts
import { Place, TimePlace } from "timeplace";

const event = new TimePlace({
  time: { kind: "datetime", instant: new Date("2026-04-23T20:00:00Z"), timeZone: "UTC" },
  place: new Place(36.3956, -97.8784, "Enid, OK"),
  comment: "#tornado #ef4",
});
event.format({ canonical: true }); // "2026-04-23 20z 36.3956,-97.8784 #tornado #ef4"
event.with({ comment: "# updated" });
new Place(36.3956, -97.8784).timeZone(); // "America/Chicago"
```

## Geocoding

The default geocoder caches results in memory and limits requests to 1 per second, as the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) requires. Failures resolve to `null`.

```ts
import { createNominatimGeocoder, parse } from "timeplace";

const geocoder = createNominatimGeocoder({ userAgent: "my-app/1.0 (me@example.com)" });
await parse("2025-05-18 5:30pm Arnett, OK", { geocoder });
```

A geocoder is any `(query: string) => Place | null | Promise<Place | null>`, so offline lookups and test doubles are easy. Browsers ignore the `User-Agent` header, so Nominatim identifies browser clients by `Referer`.

## Development

```sh
npm install
npm test               # offline: fetch is mocked
LIVE=1 npm test        # also run against the real Nominatim service
npm run typecheck
npm run build
```
