import { describe, expect, test } from "vitest";
import { floorHour, utcClock } from "./fmt";

describe("format helpers", () => {
  test("UTC clock omits zero minutes per the canonical format", () => {
    expect(utcClock(new Date("2026-01-01T12:00:00Z"))).toBe("12z");
    expect(utcClock(new Date("2026-01-01T12:30:00Z"))).toBe("12:30z");
  });

  test("floorHour rounds down to the UTC hour", () => {
    expect(floorHour(new Date("2026-01-01T12:59:59Z")).toISOString()).toBe(
      "2026-01-01T12:00:00.000Z",
    );
  });
});
