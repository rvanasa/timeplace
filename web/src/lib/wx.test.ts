import { describe, expect, test } from "vitest";
import {
  mesoAvailable,
  mesoUrl,
  nearestSector,
  reportDate,
  reportsImageUrl,
  surfaceUrl,
  outlookFor,
  nationalForecastUrl,
} from "./wx";

describe("weather URL helpers", () => {
  test("meso availability only permits up to six forecast hours", () => {
    const now = new Date("2026-01-01T12:00:00Z");
    expect(mesoAvailable(new Date("2026-01-01T18:00:00Z"), now)).toBe(true);
    expect(mesoAvailable(new Date("2026-01-01T18:30:00Z"), now)).toBe(true);
    expect(mesoAvailable(new Date("2026-01-01T19:00:00Z"), now)).toBe(false);
    expect(mesoAvailable(new Date("2025-12-31T00:00:00Z"), now)).toBe(true);
  });

  test("nearest sector falls back to CONUS and excludes Atlantic", () => {
    expect(nearestSector(80, -170)).toBe(19);
    expect(nearestSector(36, -99)).not.toBe(19);
    expect(nearestSector(36, -99)).not.toBe(17);
  });

  test("meso URLs distinguish live, forecast, and archived times", () => {
    const now = new Date("2026-01-01T12:15:00Z");
    expect(mesoUrl(new Date("2026-01-01T13:45:00Z"), 15, "500mb", now)).toContain("/fcst/s15/500mb_13_trans.gif");
    expect(mesoUrl(now, 15, "500mb", now)).toBe(
      "https://www.spc.noaa.gov/exper/mesoanalysis/s15/500mb/500mb.gif",
    );
    expect(mesoUrl(new Date("2025-12-31T12:00:00Z"), 15, "500mb", now)).toContain("500mb_25123112.gif");
  });

  test("surface URLs use live and archive endpoints", () => {
    const now = new Date("2026-01-01T12:15:00Z");
    expect(surfaceUrl(new Date("2026-01-01T12:45:00Z"), "namussfc", now)).toBe(
      "https://www.wpc.ncep.noaa.gov/sfc/namussfcwbg.gif",
    );
    expect(surfaceUrl(new Date("2025-12-31T14:40:00Z"), "radsfcus_exp", now)).toContain(
      "/archives/sfc/2025/",
    );
  });

  test("storm report day key follows the 12z to 12z period", () => {
    expect(reportDate(new Date("2026-01-02T11:59:59Z"))).toBe("260101");
    expect(reportDate(new Date("2026-01-02T12:00:00Z"))).toBe("260102");
    expect(reportsImageUrl(new Date("2026-01-02T12:00:00Z"))).toBe(
      "https://www.spc.noaa.gov/climo/reports/260102_rpts.gif",
    );
  });

  test("outlook uses the latest issuance at or before the event", () => {
    const t = new Date("2026-01-02T10:00:00Z");
    const outlook = outlookFor(1, t);
    expect(outlook.issued.toISOString()).toBe("2026-01-02T06:00:00.000Z");
    expect(outlook.categorical).toContain("260102_0600");
    expect(outlook.probabilities.map(([name]) => name)).toEqual(["Tornado", "Wind", "Hail"]);
  });

  test("national forecast archives use a 12-hour run", () => {
    const now = new Date("2026-01-01T12:15:00Z");
    expect(nationalForecastUrl(new Date("2025-12-31T14:40:00Z"), now)).toContain(
      "/archives/noaa/2025/noaad1_2025123100",
    );
  });
});
