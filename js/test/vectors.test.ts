import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { Place, TimePlaceError, parse, parseStrict, type Geocoder, type TimePlace } from "../src/index.js";

interface Case {
  note?: string;
  input: string;
  tz?: string;
  strict?: boolean;
  canonical?: string;
  display?: string;
  tags?: string[];
  error?: boolean;
}

const vectors = JSON.parse(readFileSync(new URL("../../tests/vectors.json", import.meta.url), "utf8")) as {
  geocoder: Record<string, [number, number]>;
  cases: Case[];
};

const geocoder: Geocoder = (q) => {
  const hit = vectors.geocoder[q];
  return hit ? new Place(hit[0], hit[1], q) : null;
};

const run = (c: Case): Promise<TimePlace> =>
  c.strict ? Promise.resolve().then(() => parseStrict(c.input)) : parse(c.input, { geocoder, tz: c.tz });

describe("shared vectors (tests/vectors.json)", () => {
  test.each(vectors.cases.map((c) => [JSON.stringify(c.input) + (c.strict ? " strict" : "") + (c.tz ? ` tz=${c.tz}` : ""), c] as const))(
    "%s",
    async (_name, c) => {
      if (c.error) {
        await expect(run(c)).rejects.toThrow(TimePlaceError);
        return;
      }
      const tp = await run(c);
      expect(tp.format({ canonical: true })).toBe(c.canonical);
      expect(tp.format()).toBe(c.display);
      expect([...tp.tags].sort()).toEqual(c.tags);
      if (!c.strict && tp.time?.kind === "datetime") {
        // The display form names whatever zone it needs, so it reads back to the same instant.
        const again = await parse(tp.format(), { geocoder });
        expect(again.format({ canonical: true })).toBe(c.canonical);
      }
    },
  );
});
