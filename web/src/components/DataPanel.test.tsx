// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Place, TimePlace } from "timeplace";
import { afterEach, describe, expect, test, vi } from "vitest";
import DataPanel, { reportOf } from "./DataPanel";

function tp(): TimePlace {
  return new TimePlace({
    time: { kind: "datetime", instant: new Date("2026-01-01T12:00:00Z"), timeZone: "UTC" },
    place: new Place(36.3956, -97.8784, "Enid, OK"),
  });
}

describe("DataPanel", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  test("does not show storm reports for future events", () => {
    render(
      <DataPanel
        tp={tp()}
        instant={new Date("2099-01-01T12:00:00Z")}
        timeZone="UTC"
        state="OK"
        onPickReport={() => undefined}
      />,
    );

    expect(screen.queryByText("Storm reports")).toBeNull();
    expect(screen.getByText("SPC mesoanalysis is not available this far ahead.")).not.toBeNull();
  });

  test("surface forecast toggle adds the national forecast image", () => {
    render(
      <DataPanel
        tp={tp()}
        instant={new Date("2026-01-01T12:00:00Z")}
        timeZone="UTC"
        state="OK"
        onPickReport={() => undefined}
      />,
    );

    expect(screen.queryByAltText("WPC national forecast")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "WPC forecast" }));
    expect(screen.getByAltText("WPC national forecast")).not.toBeNull();
  });

  test("past reports load and expose no-report state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response("Time,Speed,Location,County,State,Lat,Lon,Comments\n", {
          status: 200,
        }),
      ),
    );

    render(
      <DataPanel
        tp={tp()}
        instant={new Date("2020-01-01T12:00:00Z")}
        timeZone="UTC"
        state="OK"
        onPickReport={() => undefined}
      />,
    );

    await waitFor(() => expect(screen.getByText("No reports.")).not.toBeNull());
  });

  test("formats hail, wind, tornado, and unknown magnitudes", () => {
    const base = { time: new Date("2026-01-01T12:00:00Z"), location: "Enid", state: "OK", lat: 36.4, lon: -97.9 };
    expect(reportOf({ ...base, kind: "hail", magnitude: "175", comments: "" }).comment).toContain("Hail 1.75 in");
    expect(reportOf({ ...base, kind: "hail", magnitude: "UNK", comments: "" }).comment).toContain("Hail");
    expect(reportOf({ ...base, kind: "wind", magnitude: "57", comments: "" }).comment).toContain("Wind 57 mph");
    expect(reportOf({ ...base, kind: "torn", magnitude: "", comments: "" }).comment).toContain("Tornado");
  });
});
