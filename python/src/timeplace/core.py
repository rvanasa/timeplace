"""Parsing and formatting of timeplace lines."""

from __future__ import annotations

import datetime as dt
import re
from dataclasses import dataclass, replace

from .geo import Geocoder, NominatimGeocoder, Place

_LINE_RE = re.compile(
    r"""
    \s*
    (?:
        (?P<year>\d{4})-(?P<month>\d{1,2})-(?P<day>\d{1,2})
        (?:[ ](?P<hour>\d{1,2})(?::(?P<minute>\d{2}))?(?P<zone>z|am|pm|[ ]am|[ ]pm)(?![a-z]))?
    )?
    \s*
    (?P<place>[^#]*)
    (?P<comment>\#.*)?
    """,
    re.IGNORECASE | re.VERBOSE | re.DOTALL,
)
_NUM = r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)"
_COORDS_RE = re.compile(rf"({_NUM})\s*,\s*({_NUM})")
_TAG_RE = re.compile(r"(?:^|(?<=\s))#(\w[\w\-]*)")
_ENDPOINT_RE = re.compile(
    r"(?:(?P<year>\d{4})(?:-(?P<month>\d{1,2})(?:-(?P<day>\d{1,2}))?)?"
    r"(?=\s|$)\s*)?"
    r"(?:(?P<hour>\d{1,2})(?::(?P<minute>\d{2}))?"
    r"(?P<zone>z|am|pm| am| pm)(?![a-z])(?=\s|$)\s*)?"
    r"(?P<place>.*)",
    re.IGNORECASE | re.DOTALL,
)

_default_geocoder: Geocoder | None = None


def _get_default_geocoder() -> Geocoder:
    global _default_geocoder
    if _default_geocoder is None:
        _default_geocoder = NominatimGeocoder()
    return _default_geocoder


@dataclass(frozen=True, slots=True)
class TimePlace:
    """A moment, a place, and a comment; every part is optional.

    `time` is a timezone-aware `datetime`, a plain `date` (no clock time, or an
    unresolvable local time), or `None`.
    """

    time: dt.datetime | dt.date | None = None
    place: Place | None = None
    comment: str | None = None
    end_time: dt.datetime | dt.date | None = None
    end_place: Place | None = None

    def __post_init__(self) -> None:
        for value in (self.time, self.end_time):
            if isinstance(value, dt.datetime) and (
                value.tzinfo is None or value.utcoffset() is None
            ):
                raise ValueError("time must be timezone-aware")
        if (
            isinstance(self.time, dt.datetime)
            and isinstance(self.end_time, dt.datetime)
            and self.end_time.astimezone(dt.UTC) < self.time.astimezone(dt.UTC)
        ):
            raise ValueError("end time precedes start time")

    @property
    def tags(self) -> frozenset[str]:
        return frozenset(t.lower() for t in _TAG_RE.findall(self.comment or ""))

    def replace(self, **changes: object) -> TimePlace:
        return replace(self, **changes)  # type: ignore[arg-type]

    @staticmethod
    def parse(
        text: str,
        *,
        geocoder: Geocoder | None = None,
        tz: dt.tzinfo | None = None,
        strict: bool = False,
    ) -> TimePlace:
        return parse(text, geocoder=geocoder, tz=tz, strict=strict)

    def format(self, *, canonical: bool = False) -> str:
        return format_timeplace(self, canonical=canonical)

    def __str__(self) -> str:
        return self.format()


def parse(
    text: str,
    *,
    geocoder: Geocoder | None = None,
    tz: dt.tzinfo | None = None,
    strict: bool = False,
) -> TimePlace:
    """Parse a timeplace line.

    Names are geocoded with `geocoder` (Nominatim by default); failures leave the
    place unresolved. Local clock times use the place's time zone, else `tz`.
    With `strict=True`, no geocoding happens and `ValueError` is raised for
    anything outside the strict subset.
    """
    body, separator, comment_text = text.partition("#")
    body = body.strip()
    if re.match(
        r"^\d{4}(?:-\d{1,2}(?:-\d{1,2})?)?--\s*"
        r"\d{1,2}(?::\d{2})?(?:z|am|pm| am| pm)(?![a-z])(?=\s|$)",
        body,
        re.I,
    ):
        raise ValueError("put whitespace before -- to start a range from midnight")
    period = re.fullmatch(r"(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?--\s*(.*)", body, re.DOTALL)
    if period and not re.match(
        r"(?:\d{4}(?:-|(?=\s|$))|\d{1,2}(?::\d{2})?(?:z|am|pm| am| pm)(?=\s|$))",
        period[4],
        re.I,
    ):
        year, month, day = int(period[1]), int(period[2] or 1), int(period[3] or 1)
        date = dt.date(year, month, day)
        if "--" in period[4]:
            raise ValueError("whole period cannot have an endpoint")
        try:
            if period[2] is None:
                next_date = dt.date(year + 1, 1, 1)
            elif period[3] is None:
                next_date = dt.date(year + (month == 12), month % 12 + 1, 1)
            else:
                next_date = date + dt.timedelta(days=1)
        except (OverflowError, ValueError) as exc:
            raise ValueError("range end exceeds supported dates") from exc
        date_text = f"{year:04d}" + (f"-{month:02d}" if period[2] else "")
        date_text += f"-{day:02d}" if period[3] else ""
        body = f"{date_text} {period[4]} -- {next_date.isoformat()}"
    halves = [part.strip() for part in body.split("--")]
    if len(halves) == 1:
        years = re.fullmatch(r"(\d{4})\s*-\s*(\d{4})(?=\s|$)(.*)", body, re.DOTALL)
        clocks = re.search(
            r"(\d{1,2}(?::\d{2})?(?:z|am|pm| am| pm))\s*-\s*"
            r"(?=\d{1,2}(?::\d{2})?(?:z|am|pm| am| pm)(?=\s|$))",
            body,
            re.I,
        )
        if years:
            halves = [f"{years[1]}{years[3]}".strip(), years[2]]
        elif clocks:
            halves = [body[:clocks.end(1)].strip(), body[clocks.end():].strip()]
    if len(halves) > 1:
        if len(halves) != 2 or not all(halves):
            raise ValueError("invalid range")
        start = _ENDPOINT_RE.fullmatch(halves[0])
        end = _ENDPOINT_RE.fullmatch(halves[1])
        assert start is not None and end is not None

        def resolve(value: str) -> Place | None:
            value = value.strip()
            if not value:
                return None
            coords = _COORDS_RE.fullmatch(value)
            if coords:
                return Place(float(coords[1]), float(coords[2]))
            if strict:
                raise ValueError(f"strict form requires lat,lon place: {value!r}")
            return (geocoder or _get_default_geocoder())(value)

        start_place = resolve(start["place"])
        end_place = resolve(end["place"])
        if (
            (end["year"] is not None or end["hour"] is not None)
            and not start["place"].strip()
            and end["place"].strip()
            and end_place is not None
        ):
            start_place, end_place = end_place, None
        comment = f"#{comment_text}" if separator else None
        start_zone = start["zone"].strip().lower() if start["zone"] else None
        end_zone = end["zone"].strip().lower() if end["zone"] else None
        if strict and (
            start_place is None
            or (start["year"] is not None and start_zone != "z")
            or ((end["year"] is not None or end["hour"] is not None) and end_zone != "z")
        ):
            raise ValueError("strict ranges require coordinates and UTC clocks")
        if end["year"] is None and end["hour"] is None:
            if not end["place"].strip() or (
                start["year"] is not None and (start["month"] is None or start["day"] is None)
            ):
                raise ValueError("invalid range")
            base = parse(halves[0], geocoder=lambda _: start_place, tz=tz, strict=strict)
            return base.replace(end_place=end_place, comment=comment)
        if start["year"] is None:
            raise ValueError("time range requires a start date")
        start_date = dt.date(int(start["year"]), int(start["month"] or 1), int(start["day"] or 1))
        end_date = (
            dt.date(int(end["year"]), int(end["month"] or 1), int(end["day"] or 1))
            if end["year"] is not None else start_date
        )

        def wall(endpoint: re.Match[str]) -> int:
            hour = int(endpoint["hour"])
            zone = endpoint["zone"].strip().lower()
            if zone != "z":
                hour = hour % 12 + (12 if zone == "pm" else 0)
            return hour * 60 + int(endpoint["minute"] or 0)

        fallback = tz or (dt.UTC if start_zone == "z" or end_zone == "z" else None)
        time_end_place = (
            None if end["place"].strip() and end_place is None and start["place"].strip()
            else end_place or start_place
        )

        def clock_zone(endpoint: re.Match[str], endpoint_place: Place | None) -> dt.tzinfo | None:
            zone = endpoint["zone"].strip().lower() if endpoint["zone"] else None
            return dt.UTC if zone == "z" else (
                (endpoint_place.timezone() if endpoint_place else None) or fallback
            )

        if end["year"] is None and start["hour"] is not None and end["hour"] is not None:
            start_tz = clock_zone(start, start_place)
            end_tz = clock_zone(end, time_end_place)
            if start_tz != end_tz:
                raise ValueError("end date required for different clock time zones")
        if (
            end["year"] is None
            and start["hour"] is not None
            and end["hour"] is not None
            and wall(end) < wall(start)
        ):
            try:
                end_date += dt.timedelta(days=1)
            except OverflowError as exc:
                raise ValueError("range end exceeds supported dates") from exc

        def resolve_time(
            endpoint: re.Match[str], date: dt.date, endpoint_place: Place | None
        ) -> dt.datetime:
            zone = endpoint["zone"].strip().lower() if endpoint["zone"] else None
            hour, minute = int(endpoint["hour"] or 0), int(endpoint["minute"] or 0)
            if minute > 59:
                raise ValueError(f"invalid minute: {minute}")
            if zone == "z":
                if hour > 23:
                    raise ValueError(f"invalid hour: {hour}")
            elif endpoint["hour"] is not None:
                if not 1 <= hour <= 12:
                    raise ValueError(f"invalid 12-hour clock hour: {hour}")
                hour = hour % 12 + (12 if zone == "pm" else 0)
            tzinfo = clock_zone(endpoint, endpoint_place)
            if tzinfo is None:
                raise ValueError("time range requires a time zone")
            return dt.datetime.combine(date, dt.time(hour, minute), tzinfo)

        start_time = resolve_time(start, start_date, start_place)
        end_time = resolve_time(end, end_date, time_end_place)
        return TimePlace(start_time, start_place, comment, end_time, end_place)

    m = _LINE_RE.fullmatch(text.strip("\r\n"))
    assert m is not None  # every group is optional and the tail matches anything
    place_text = m["place"].strip()
    comment = m["comment"]

    place: Place | None = None
    if place_text:
        coords = _COORDS_RE.fullmatch(place_text)
        if coords:
            place = Place(float(coords[1]), float(coords[2]))
        elif strict:
            raise ValueError(f"strict form requires lat,lon place: {place_text!r}")
        else:
            place = (geocoder or _get_default_geocoder())(place_text)

    zone = m["zone"].strip().lower() if m["zone"] else None
    if strict:
        if place is None:
            raise ValueError("strict form requires a place")
        if m["year"] is not None and zone is None:
            raise ValueError("strict form requires date and clock together")
        if zone not in (None, "z"):
            raise ValueError("strict form requires UTC (z) clock time")

    time: dt.datetime | dt.date | None = None
    if m["year"] is not None:
        date = dt.date(int(m["year"]), int(m["month"]), int(m["day"]))
        time = date
        if m["hour"] is not None:
            assert zone is not None
            hour, minute = int(m["hour"]), int(m["minute"] or 0)
            if minute > 59:
                raise ValueError(f"invalid minute: {minute}")
            if zone == "z":
                if hour > 23:
                    raise ValueError(f"invalid hour: {hour}")
                tzinfo: dt.tzinfo | None = dt.UTC
            else:
                if not 1 <= hour <= 12:
                    raise ValueError(f"invalid 12-hour clock hour: {hour}")
                hour = hour % 12 + (12 if zone == "pm" else 0)
                tzinfo = (place.timezone() if place else None) or tz
            if tzinfo is not None:
                time = dt.datetime.combine(date, dt.time(hour, minute), tzinfo)

    return TimePlace(time, place, comment)


def format_timeplace(tp: TimePlace, *, canonical: bool = False) -> str:
    parts: list[str] = []

    def time_text(time: dt.datetime | dt.date | None) -> tuple[str, str, int | None] | None:
        if isinstance(time, dt.datetime):
            if canonical:
                time = time.astimezone(dt.UTC)
            minutes = f":{time.minute:02d}" if time.minute else ""
            if time.tzinfo is dt.UTC or time.tzname() == "UTC":
                clock = f"{time.hour:02d}{minutes}z"
            else:
                clock = f"{(time.hour - 1) % 12 + 1}{minutes}{'pm' if time.hour >= 12 else 'am'}"
            date = f"{time.year:04d}-{time.month:02d}-{time.day:02d}"
            return date, clock, time.hour * 60 + time.minute
        if time is not None:
            return f"{time.year:04d}-{time.month:02d}-{time.day:02d}", "", None
        return None

    def place_text(place: Place) -> str:
        return place.coords if canonical or place.name is None else place.name.replace("#", "_")

    start = time_text(tp.time)
    if start:
        parts.append(" ".join(filter(None, (start[0], start[1]))))
    if tp.place:
        parts.append(place_text(tp.place))
    if tp.end_time is not None or tp.end_place is not None:
        end = time_text(tp.end_time)
        parts.append("--")
        if end:
            same_zone = canonical or (
                isinstance(tp.time, dt.datetime)
                and isinstance(tp.end_time, dt.datetime)
                and tp.time.tzinfo == tp.end_time.tzinfo
            )
            rolls_over = (
                start is not None
                and start[2] is not None
                and end[2] is not None
                and end[2] < start[2]
                and same_zone
                and dt.date.fromisoformat(end[0]) - dt.date.fromisoformat(start[0])
                == dt.timedelta(days=1)
            )
            if (
                start is None
                or not end[1]
                or not same_zone
                or (end[0] != start[0] and not rolls_over)
                or (
                    end[0] == start[0]
                    and end[2] is not None and start[2] is not None and end[2] < start[2]
                )
            ):
                parts.append(end[0])
            if end[1]:
                parts.append(end[1])
        if tp.end_place and (
            not tp.place or place_text(tp.end_place) != place_text(tp.place) or not end
        ):
            parts.append(place_text(tp.end_place))
    if tp.comment is not None:
        parts.append(tp.comment)
    return " ".join(parts)
