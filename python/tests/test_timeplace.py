import datetime as dt
from zoneinfo import ZoneInfo

import pytest

from timeplace import Place, TimePlace, parse

DENVER = ZoneInfo("America/Denver")


def fake_geocoder(query: str) -> Place | None:
    known = {
        "Boulder, CO": Place(40.01499, -105.27055, "Boulder, CO"),
        "Arnett, OK": Place(36.135, -99.77, "Arnett, OK"),
        "Enid, OK": Place(36.3956, -97.8784, "Enid, OK"),
        "Monette, AR": Place(35.8906, -90.3448, "Monette, AR"),
        "Bremen, KY": Place(37.3595, -87.2189, "Bremen, KY"),
    }
    return known.get(query)


def p(text: str, **kw: object) -> TimePlace:
    return parse(text, geocoder=fake_geocoder, **kw)  # type: ignore[arg-type]


def test_name_local_time() -> None:
    tp = p("2021-12-30 2pm Boulder, CO # Marshall Fire downslope wind, 100mph")
    assert tp.time == dt.datetime(2021, 12, 30, 14, tzinfo=DENVER)
    assert tp.place == Place(40.01499, -105.27055, "Boulder, CO")
    assert tp.comment == "# Marshall Fire downslope wind, 100mph"
    assert tp.tags == frozenset()


def test_utc_and_coords() -> None:
    tp = p("2022-12-02 05z Boulder, CO # Downslope")
    assert tp.time == dt.datetime(2022, 12, 2, 5, tzinfo=dt.UTC)
    tp = p("2022-12-02 05Z Boulder, CO # Downslope")
    assert tp.time == dt.datetime(2022, 12, 2, 5, tzinfo=dt.UTC)
    tp = p("2018-05-28 5pm 39.62261,-102.97337 # Flagler, multiple landspouts")
    assert tp.place == Place(39.62261, -102.97337)
    assert tp.time == dt.datetime(2018, 5, 28, 17, tzinfo=DENVER)


def test_am_pm_edges() -> None:
    assert p("2026-01-01 12am 1,1", tz=dt.UTC).time == dt.datetime(2026, 1, 1, 0, tzinfo=dt.UTC)
    assert p("2026-01-01 12pm 1,1", tz=dt.UTC).time == dt.datetime(2026, 1, 1, 12, tzinfo=dt.UTC)
    assert p("2026-01-01 6:30 PM 1,1", tz=dt.UTC).time == dt.datetime(
        2026, 1, 1, 18, 30, tzinfo=dt.UTC
    )


def test_date_only_and_unresolvable_local() -> None:
    assert p("2026-1-2").time == dt.date(2026, 1, 2)
    assert p("2026-01-12 10am Nowhere").time == dt.date(2026, 1, 12)
    assert p("2026-01-12 10am Nowhere").place is None


def test_place_name_starting_like_suffix() -> None:
    tp = p("2026-01-12 10 amherst")
    assert tp.time == dt.date(2026, 1, 12)


def test_comment_only() -> None:
    tp = p("#rotorcloud")
    assert tp == TimePlace(None, None, "#rotorcloud")
    assert p("").time is None


def test_tags() -> None:
    tp = p("2026-10-21 1,1 #Photogenic #supercell https://x.com/a#frag #a-b # no #photogenic")
    assert tp.tags == {"photogenic", "supercell", "a-b"}


def test_invalid_values() -> None:
    with pytest.raises(ValueError):
        p("2026-13-01")
    with pytest.raises(ValueError):
        p("2026-01-01 13pm 1,1")
    with pytest.raises(ValueError):
        p("2026-01-01 25z")
    with pytest.raises(ValueError):
        p("2026-02-29")
    with pytest.raises(ValueError):
        p("2026-01-01 10:60z 1,1")
    with pytest.raises(ValueError):
        p("100,0")


def test_strict() -> None:
    tp = parse("2022-12-02 05z 40.01499,-105.27055 # hi", strict=True)
    assert tp.place == Place(40.01499, -105.27055)
    tp = parse("2022-12-02 05Z 40.01499,-105.27055 # hi", strict=True)
    assert tp.place == Place(40.01499, -105.27055)
    for bad in ("Boulder, CO", "2022-12-02 5pm 1,1", "2022-12-02 1,1", "# x"):
        with pytest.raises(ValueError):
            parse(bad, strict=True)


def test_format_canonical() -> None:
    tp = p("2022-12-02 5am Boulder, CO # Downslope")
    assert tp.format(canonical=True) == "2022-12-02 12z 40.01499,-105.27055 # Downslope"
    assert p("2022-12-02 05z 1.123456,-2.0").format(canonical=True) == "2022-12-02 05z 1.12346,-2"
    assert p("2022-12-02 05:30z 1,1").format(canonical=True) == "2022-12-02 05:30z 1,1"


def test_format_display_roundtrip() -> None:
    line = "2025-05-18 5:30pm Arnett, OK # Several tornadoes"
    assert str(p(line)) == line
    enid = p("2026-04-23 8pm Enid, OK #tornado #ef4")
    assert enid.time == dt.datetime(2026, 4, 23, 20, tzinfo=ZoneInfo("America/Chicago"))
    assert enid.tags == {"tornado", "ef4"}
    assert str(p("2021-12-30 12:05pm Boulder, CO")) == "2021-12-30 12:05pm Boulder, CO"
    assert str(p("2021-12-30 12am Boulder, CO")) == "2021-12-30 12am Boulder, CO"


def test_name_hash_escaped() -> None:
    tp = TimePlace(None, Place(1, 2, "A#B"))
    assert tp.format() == "A_B"


def test_naive_time_rejected() -> None:
    with pytest.raises(ValueError):
        TimePlace(dt.datetime(2026, 1, 1))


def test_zoneinfo_utc_displays_as_z() -> None:
    event = TimePlace(
        dt.datetime(2026, 1, 1, 5, tzinfo=ZoneInfo("UTC")),
        Place(1, 1),
    )
    assert event.format() == "2026-01-01 05z 1,1"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (
            "2021-12-10 7pm Monette, AR -- 2021-12-11 12:15am Bremen, KY #quad-state",
            "2021-12-11 01z 35.8906,-90.3448 -- 06:15z 37.3595,-87.2189 #quad-state",
        ),
        ("2026-05-01 10am Enid, OK -- 11am", "2026-05-01 15z 36.3956,-97.8784 -- 16z"),
        (
            "2026-05-01 10am Enid, OK -- Boulder, CO",
            "2026-05-01 15z 36.3956,-97.8784 -- 40.01499,-105.27055",
        ),
        ("2026-05-01 11pm Enid, OK -- 1am", "2026-05-02 04z 36.3956,-97.8784 -- 06z"),
        ("2026-05-01 23z 1,1 -- 2026-05-02 01z", "2026-05-01 23z 1,1 -- 01z"),
        (
            "2026-05-01 10am Boulder, CO -- 2026-05-02 10am Enid, OK",
            "2026-05-01 16z 40.01499,-105.27055 -- 15z 36.3956,-97.8784",
        ),
        (
            "2026-05-01 Enid, OK -- 2026-05-02",
            "2026-05-01 05z 36.3956,-97.8784 -- 2026-05-02 05z",
        ),
        ("2026 Enid, OK -- 2026", "2026-01-01 06z 36.3956,-97.8784 -- 06z"),
        ("2026 Enid, OK -- 2027", "2026-01-01 06z 36.3956,-97.8784 -- 2027-01-01 06z"),
        (
            "2024-02 Enid, OK -- 2024-03",
            "2024-02-01 06z 36.3956,-97.8784 -- 2024-03-01 06z",
        ),
        (
            "2026-03-08 Enid, OK -- 2026-03-09",
            "2026-03-08 06z 36.3956,-97.8784 -- 05z",
        ),
        ("2026-05-01 10z -- 2026-05-02", "2026-05-01 10z -- 00z"),
        ("2026-- Enid, OK", "2026-01-01 06z 36.3956,-97.8784 -- 2027-01-01 06z"),
        ("2024-02-- Enid, OK", "2024-02-01 06z 36.3956,-97.8784 -- 2024-03-01 06z"),
        (
            "2026-03-08-- Enid, OK #all-day",
            "2026-03-08 06z 36.3956,-97.8784 -- 05z #all-day",
        ),
        ("2026-05-01 10z 1,1 -- 10z 1,1", "2026-05-01 10z 1,1 -- 10z"),
        ("2026-2027 Enid, OK", "2026-01-01 06z 36.3956,-97.8784 -- 2027-01-01 06z"),
        ("2026--2027 Enid, OK", "2026-01-01 06z 36.3956,-97.8784 -- 2027-01-01 06z"),
        (
            "2026-01--2026-12 Enid, OK",
            "2026-01-01 06z 36.3956,-97.8784 -- 2026-12-01 06z",
        ),
        (
            "2026-01 Enid, OK--2026-12",
            "2026-01-01 06z 36.3956,-97.8784 -- 2026-12-01 06z",
        ),
        ("2026-05-01 12z-14z 1,1", "2026-05-01 12z 1,1 -- 14z"),
        ("2026-05-01 12z--14z", "2026-05-01 12z -- 14z"),
        ("2026-05-01 -- 10am Enid, OK", "2026-05-01 05z 36.3956,-97.8784 -- 15z"),
    ],
)
def test_range_canonical_roundtrip(text: str, expected: str) -> None:
    assert p(text).format(canonical=True) == expected
    assert p(expected).format(canonical=True) == expected


def test_range_endpoint_resolution() -> None:
    event = p("2026-05-01 10am Boulder, CO -- 2026-05-01 11am Enid, OK #test")
    assert event.time == dt.datetime(2026, 5, 1, 16, tzinfo=dt.UTC)
    assert event.end_time == dt.datetime(2026, 5, 1, 16, tzinfo=dt.UTC)
    assert event.end_place == fake_geocoder("Enid, OK")
    assert event.comment == "#test"


def test_equal_range_and_z_fallback() -> None:
    event = p("2026-05-01 10z 1,1 -- 10z 1,1")
    assert event.end_time == event.time
    assert event.format(canonical=True) == "2026-05-01 10z 1,1 -- 10z"

    fallback = p("2026-05-01 10z -- 11am")
    assert fallback.end_time == dt.datetime(2026, 5, 1, 11, tzinfo=dt.UTC)


@pytest.mark.parametrize(
    "text",
    [
        "2026-05-02 10z -- 2026-05-01 10z",
        "2026-05-01 10am Boulder, CO -- 10:30am Enid, OK",
        "2026-05-01 -- 2026-05-02",
        "2026-13 -- 2026-14",
        "2026-05-01 10z -- 25z",
        "2026-05-01 10am Boulder, CO -- 11am Enid, OK",
        "2026-05-01 10z 1,1 -- 11am",
        "2026-- Enid, OK -- 2027",
        "9999-- 1,1",
        "2026-05-01--10am Enid, OK",
        "2026-05-01-- 10am Enid, OK",
    ],
)
def test_invalid_ranges(text: str) -> None:
    with pytest.raises(ValueError):
        p(text)


def test_strict_range() -> None:
    assert parse("2026-05-01 10z 1,1 -- 11z 2,2", strict=True).end_place == Place(2, 2)
    place_only = parse("2026-05-01 10z 1,1 -- 2,2", strict=True)
    assert place_only.end_place == Place(2, 2)
    assert place_only.end_time is None
    with pytest.raises(ValueError):
        parse("2026-05-01 10z 1,1 -- 11am 2,2", strict=True)


def test_range_display_across_zones() -> None:
    event = p("2026-05-01 10am Enid, OK -- 2026-05-01 9:30am Boulder, CO")
    assert str(event) == "2026-05-01 10am Enid, OK -- 2026-05-01 9:30am Boulder, CO"
    assert p(str(event)).format(canonical=True) == event.format(canonical=True)


def test_whole_period_without_place() -> None:
    event = p("2026-05-01--", tz=DENVER)
    assert event.format(canonical=True) == "2026-05-01 06z -- 2026-05-02 06z"
    assert p("2026--", tz=dt.UTC).format(canonical=True) == "2026-01-01 00z -- 2027-01-01 00z"
    assert p("2026-01--2026-12", tz=dt.UTC).format(canonical=True) == (
        "2026-01-01 00z -- 2026-12-01 00z"
    )
    with pytest.raises(ValueError, match="time zone"):
        p("2026--")


def test_place_name_containing_to() -> None:
    place = Place(33.1, -107.2, "Truth to Consequences")
    event = parse("Truth to Consequences", geocoder=lambda query: place)
    assert event.place == place
