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

On a daylight saving time change, a local time in the repeated hour resolves to the earlier instant, and one in the skipped hour moves forward (`2:30am` becomes `3:30am`), as in RFC 9557 / Temporal's `"compatible"` rule.

Place time zones come from [`@photostructure/tz-lookup`](https://www.npmjs.com/package/@photostructure/tz-lookup), which is small enough for browsers but coarse at borders: small enclaves such as the Hopi Reservation in Arizona can report a neighboring zone. Use `z` times where that matters.

If geocoding fails, `event.place` is `null` and the time and comment are still returned. When the place is missing or unresolved, pass a fallback zone with `tz`:

```ts
await parse("2026-01-12 10am", { tz: "America/Denver" });
```

The fallback zone is used only when there is no resolved place; the place's own zone always wins.

### Errors

Invalid values throw `TimePlaceError`:

```ts
await parse("2026-13-01");                // invalid date
await parse("2026-01-01 13pm 1,1");       // invalid 12-hour clock hour
await parse("2026-04-23 20:00 Enid, OK"); // invalid clock time: 24-hour local time is not supported
await parse("2026-01-011,1");             // invalid date: no space after the date
await parse("0000-01-01");                // year out of range 0001-9999
await parse("100,0");                     // latitude out of range
await parse("2026-01-01 5pm", { tz: "Bogus/Zone" }); // unknown time zone
```

Malformed clock times are errors rather than part of the place name, so a typo is never sent to the geocoder. Text after the date that does not look like a clock (`10 Downing St`) is still a place name.

### Strict mode

`parseStrict` is synchronous, accepts coordinates and UTC clocks, never geocodes, and throws `TimePlaceError` for anything else.

```ts
parseStrict("2022-12-02 05z 40.01499,-105.27055 # hi");
```

## Tags

`event.tags` is a `Set` of lowercased `#word` tokens from the comment. A tag starts with a letter, digit, or `_` and continues with letters, combining marks, digits, `_`, or `-`, so tags in any script work (`#हिन्दी`). `# text`, `(#x)`, and URL fragments are not tags.

## Formatting

`event.toString()` / `event.format()` gives the display form: a local `am`/`pm` time in the place's time zone (so it parses back to the same instant) and the place name, or `lat,lon` when the place has no name. Times in UTC (`"UTC"`, `"Etc/UTC"`, …) are written with `z`.

`event.format({ canonical: true })` gives UTC time and `lat,lon` rounded to 5 decimals (ties away from zero).

Formatting a time outside years 0001–9999 throws `TimePlaceError`.

## Building values directly

```ts
import { Place, TimePlace } from "timeplace";

const event = new TimePlace({
  time: { kind: "datetime", instant: new Date("2026-04-23T20:00:00Z"), timeZone: "UTC" },
  place: new Place(36.3956, -97.8784, "Enid, OK"),
  comment: "#tornado #ef4",
});
event.format({ canonical: true }); // "2026-04-23 20z 36.3956,-97.8784 #tornado #ef4"
event.with({ comment: "# updated" }); // undefined keeps a field, null clears it
new Place(36.3956, -97.8784).timeZone(); // "America/Chicago"
```

## Geocoding

The default geocoder caches results in memory and limits requests to 1 per second, as the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) requires. Failures resolve to `null`; service errors (HTTP errors, timeouts) are not cached, so a later call retries.

```ts
import { createNominatimGeocoder, parse } from "timeplace";

const geocoder = createNominatimGeocoder({ userAgent: "my-app/1.0 (me@example.com)" });
await parse("2025-05-18 5:30pm Arnett, OK", { geocoder });
```

A geocoder is any `(query: string) => Place | null | Promise<Place | null>`, so offline lookups and test doubles are easy. Browsers ignore the `User-Agent` header, so Nominatim identifies browser clients by `Referer`.

## Development

```sh
npm install
npm test               # offline: fetch is mocked; includes the shared ../tests/vectors.json
LIVE=1 npm test        # also run against the real Nominatim service
npm run typecheck
npm run build
```
