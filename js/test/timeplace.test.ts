import { describe, expect, test } from "vitest";
import { Place, TimePlace, TimePlaceError, parse, parseStrict, type Geocoder } from "../src/index.js";

const known: Record<string, Place> = {
  "Boulder, CO": new Place(40.01499, -105.27055, "Boulder, CO"),
  "Arnett, OK": new Place(36.135, -99.77, "Arnett, OK"),
  "Enid, OK": new Place(36.3956, -97.8784, "Enid, OK"),
};
const fake: Geocoder = (q) => known[q] ?? null;
const p = (text: string, tz?: string) => parse(text, { geocoder: fake, tz });

function at(tp: TimePlace): [string, string] {
  if (tp.time?.kind !== "datetime") throw new Error("expected datetime");
  return [tp.time.instant.toISOString(), tp.time.timeZone];
}

describe("parse", () => {
  test("name with local time", async () => {
    const tp = await p("2021-12-30 2pm Boulder, CO # Marshall Fire downslope wind, 100mph");
    expect(at(tp)).toEqual(["2021-12-30T21:00:00.000Z", "America/Denver"]);
    expect(tp.place).toEqual(known["Boulder, CO"]);
    expect(tp.comment).toBe("# Marshall Fire downslope wind, 100mph");
    expect(tp.tags.size).toBe(0);
  });

  test("utc and coords", async () => {
    expect(at(await p("2022-12-02 05z Boulder, CO # Downslope"))).toEqual([
      "2022-12-02T05:00:00.000Z",
      "UTC",
    ]);
    expect(at(await p("2022-12-02 05Z Boulder, CO # Downslope"))).toEqual([
      "2022-12-02T05:00:00.000Z",
      "UTC",
    ]);
    const tp = await p("2018-05-28 5pm 39.62261,-102.97337 # Flagler, multiple landspouts");
    expect(tp.place).toEqual(new Place(39.62261, -102.97337));
    expect(at(tp)[0]).toBe("2018-05-28T23:00:00.000Z");
  });

  test("am/pm edges", async () => {
    expect(at(await p("2026-01-01 12am", "UTC"))[0]).toBe("2026-01-01T00:00:00.000Z");
    expect(at(await p("2026-01-01 12pm", "UTC"))[0]).toBe("2026-01-01T12:00:00.000Z");
    expect(at(await p("2026-01-01 6:30 PM", "UTC"))[0]).toBe("2026-01-01T18:30:00.000Z");
  });

  test("date only and unresolvable local time", async () => {
    expect((await p("2026-1-2")).time).toEqual({ kind: "date", year: 2026, month: 1, day: 2 });
    const tp = await p("2026-01-12 10am Nowhere");
    expect(tp.time).toEqual({ kind: "date", year: 2026, month: 1, day: 12 });
    expect(tp.place).toBeNull();
  });

  test("place name starting like a suffix", async () => {
    expect((await p("2026-01-12 10 amherst")).time?.kind).toBe("date");
  });

  test("comment only and empty", async () => {
    expect(await p("#rotorcloud")).toEqual(new TimePlace({ comment: "#rotorcloud" }));
    expect((await p("")).time).toBeNull();
  });

  test("tags", async () => {
    const tp = await p("2026-10-21 1,1 #Photogenic #supercell https://x.com/a#frag #a-b # no #photogenic");
    expect(tp.tags).toEqual(new Set(["photogenic", "supercell", "a-b"]));
  });

  test("invalid values", async () => {
    for (const bad of [
      "2026-13-01",
      "2026-01-01 13pm 1,1",
      "2026-01-01 25z",
      "2026-02-29",
      "2026-01-01 10:60z 1,1",
      "100,0",
    ]) {
      await expect(p(bad)).rejects.toThrow(TimePlaceError);
    }
  });

  test("fallback zone applies only without a resolved place", async () => {
    expect(at(await p("2026-01-12 10am Nowhere", "America/Denver"))).toEqual([
      "2026-01-12T17:00:00.000Z",
      "America/Denver",
    ]);
    expect(at(await p("2026-01-12 10am Boulder, CO", "America/New_York"))[1]).toBe("America/Denver");
  });

  test("unknown fallback zone is a TimePlaceError", async () => {
    await expect(p("2026-01-01 5pm", "Bogus/Zone")).rejects.toThrow(TimePlaceError);
  });

  test("malformed clock is an error, not a place name", async () => {
    let geocoded = false;
    const g: Geocoder = () => ((geocoded = true), null);
    await expect(parse("2026-04-23 20:00 Enid, OK", { geocoder: g })).rejects.toThrow(/invalid clock time: "20:00"/);
    expect(geocoded).toBe(false);
  });

  test("geocoder failure keeps time and comment", async () => {
    const tp = await parse("2026-01-12 10am Nowhere # hi", { geocoder: () => null });
    expect(tp.place).toBeNull();
    expect(tp.comment).toBe("# hi");
    expect(tp.time?.kind).toBe("date");
  });
});

describe("parseStrict", () => {
  test("accepts strict form", () => {
    const tp = parseStrict("2022-12-02 05z 40.01499,-105.27055 # hi");
    expect(tp.place).toEqual(new Place(40.01499, -105.27055));
    const upper = parseStrict("2022-12-02 05Z 40.01499,-105.27055 # hi");
    expect(upper.place).toEqual(new Place(40.01499, -105.27055));
  });

  test("rejects everything else", () => {
    for (const bad of ["Boulder, CO", "2022-12-02 5pm 1,1", "2022-12-02 1,1", "# x"]) {
      expect(() => parseStrict(bad)).toThrow(TimePlaceError);
    }
  });
});

describe("format", () => {
  test("canonical", async () => {
    const tp = await p("2022-12-02 5am Boulder, CO # Downslope");
    expect(tp.format({ canonical: true })).toBe("2022-12-02 12z 40.01499,-105.27055 # Downslope");
    expect((await p("2022-12-02 05z 1.123456,-2.0")).format({ canonical: true })).toBe(
      "2022-12-02 05z 1.12346,-2",
    );
    expect((await p("2022-12-02 05:30z 1,1")).format({ canonical: true })).toBe("2022-12-02 05:30z 1,1");
  });

  test("display round trip", async () => {
    const line = "2025-05-18 5:30pm Arnett, OK # Several tornadoes";
    expect(String(await p(line))).toBe(line);
    const enid = await p("2026-04-23 8pm Enid, OK #tornado #ef4");
    expect(at(enid)).toEqual(["2026-04-24T01:00:00.000Z", "America/Chicago"]);
    expect(enid.tags).toEqual(new Set(["tornado", "ef4"]));
    expect(String(await p("2021-12-30 12:05pm Boulder, CO"))).toBe("2021-12-30 12:05pm Boulder, CO");
    expect(String(await p("2021-12-30 12am Boulder, CO"))).toBe("2021-12-30 12am Boulder, CO");
  });

  test("hash and line breaks in name are escaped; an empty name falls back to coords", () => {
    expect(new TimePlace({ place: new Place(1, 2, "A#B\nC") }).format()).toBe("A_B C");
    expect(new TimePlace({ place: new Place(1, 2, " "), comment: "#x" }).format()).toBe("1,2 #x");
  });

  const boulder = known["Boulder, CO"]!;
  const instant = new Date("2026-01-01T05:00:00Z");

  test("display writes a zone that differs from the place's so the line parses back", async () => {
    const tp = new TimePlace({ time: { kind: "datetime", instant, timeZone: "America/New_York" }, place: boulder });
    expect(tp.format()).toBe("2026-01-01 12am[America/New_York] Boulder, CO");
    expect(at(await p(tp.format()))[0]).toBe(instant.toISOString());
  });

  test("display without a place writes the time's zone", () => {
    const tp = new TimePlace({ time: { kind: "datetime", instant, timeZone: "America/New_York" } });
    expect(tp.format()).toBe("2026-01-01 12am[America/New_York]");
    const fixed = new TimePlace({ time: { kind: "datetime", instant, timeZone: "+05:30" } });
    expect(fixed.format()).toBe("2026-01-01 10:30am[UTC+5:30]");
  });

  test("abbreviations are accepted over North American waters", async () => {
    // Boundary datasets disagree on Gulf waters (America/Chicago or Etc/GMT+6); both are accepted.
    expect((await p("2026-04-23 8pm[CDT] 27,-90")).format({ canonical: true })).toBe("2026-04-24 01z 27,-90");
  });

  test("an abbreviation that contradicts the place names its offsets", async () => {
    const riyadh = new Place(24.7136, 46.6753);
    await expect(parse("2026-04-23 8pm[AST] 24.7136,46.6753", { geocoder: () => riyadh })).rejects.toThrow(
      "AST (UTC-4) is not used in Asia/Riyadh (UTC+3); write the offset, e.g. [UTC-4]",
    );
  });

  test("milliseconds are kept", () => {
    const ms = new Date("2026-01-01T05:00:00.120Z");
    expect(new TimePlace({ time: { kind: "datetime", instant: ms, timeZone: "UTC" } }).format()).toBe(
      "2026-01-01 05:00:00.12z",
    );
  });

  test("UTC zone aliases display as z", () => {
    for (const timeZone of ["UTC", "Etc/UTC", "Etc/Zulu", "utc"]) {
      const tp = new TimePlace({ time: { kind: "datetime", instant, timeZone }, place: boulder });
      expect(tp.format()).toBe("2026-01-01 05z Boulder, CO");
    }
  });

  test("years outside 0001-9999 cannot be formatted", () => {
    const bc = new Date(0);
    bc.setUTCFullYear(0, 0, 1);
    expect(() => new TimePlace({ time: { kind: "datetime", instant: bc, timeZone: "UTC" } }).format()).toThrow(
      TimePlaceError,
    );
    expect(() => new TimePlace({ time: { kind: "date", year: 0, month: 1, day: 1 } }).format()).toThrow(
      TimePlaceError,
    );
  });
});

describe("TimePlace.with", () => {
  test("undefined keeps a field and null clears it", () => {
    const tp = new TimePlace({ place: new Place(1, 2), comment: "#x" });
    expect(tp.with({ place: undefined, comment: "#y" })).toEqual(new TimePlace({ place: new Place(1, 2), comment: "#y" }));
    expect(tp.with({ place: null }).place).toBeNull();
  });
});

describe("Place", () => {
  test("validation", () => {
    expect(() => new Place(91, 0)).toThrow(TimePlaceError);
    expect(() => new Place(0, -181)).toThrow(TimePlaceError);
    new Place(-90, 180);
  });

  test("coords and time zone", () => {
    expect(new Place(1.123456, -2).coords).toBe("1.12346,-2");
    expect(new Place(-0.000001, 0).coords).toBe("0,0");
    expect(new Place(40.015, -105.27).timeZone()).toBe("America/Denver");
    expect(new Place(36.4, -97.9).timeZone()).toBe("America/Chicago");
    expect(new Place(31.69, -106.42).timeZone()).toBe("America/Ciudad_Juarez");
    expect(new Place(50.45, 30.52).timeZone()).toBe("Europe/Kyiv");
  });
});
