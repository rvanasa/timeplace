"""Parsing and formatting of timeplace lines."""

from __future__ import annotations

import datetime as dt
import re
import unicodedata
from dataclasses import dataclass, replace

from .geo import Geocoder, NominatimGeocoder, Place

# Digits are written [0-9]: `\d` would also accept non-ASCII digits such as "٢٠٢٦".
_DATE_RE = re.compile(r"([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?=\s|$)")
"""A date followed by whitespace or the end of the place text."""
_DATE_LIKE_RE = re.compile(r"[0-9]{4}-[0-9]")
"""Text that starts like a date but does not match `_DATE_RE` (e.g. `2026-01-011,1`)."""
_CLOCK_RE = re.compile(r"([0-9]{1,2})(?::([0-9]{2}))?(z|[ ]?am|[ ]?pm)(?=\s|$)", re.IGNORECASE)
"""A clock followed by whitespace or the end of the place text."""
_CLOCK_LIKE_RES = (
    re.compile(r"[0-9]+:"),  # 20:00, 5:5pm
    re.compile(r"[0-9]+(?::[0-9]*)?(?:z|am|pm)", re.IGNORECASE),  # 1830z, 5pmBoulder
    re.compile(r"[0-9]+\s+(?:z|am|pm)(?=\s|$)", re.IGNORECASE),  # 5 z, 123 pm
)
"""Text after a date that is meant as a clock but does not match `_CLOCK_RE`."""
_NUM = r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)"
_COORDS_RE = re.compile(rf"({_NUM})\s*,\s*({_NUM})")
_TAG_START_RE = re.compile(r"(?:^|(?<=\s))#")
_UTC_NAMES = frozenset({"UTC", "Z", "ZULU", "UCT", "UNIVERSAL"})
"""Zone names written with `z` rather than `am`/`pm` (ZoneInfo("Etc/UTC") is named "UTC")."""

_default_geocoder: Geocoder | None = None


def _get_default_geocoder() -> Geocoder:
    global _default_geocoder
    if _default_geocoder is None:
        _default_geocoder = NominatimGeocoder()
    return _default_geocoder


def _is_tag_char(ch: str, *, first: bool) -> bool:
    """Tag characters: a letter, digit or `_`, then letters, combining marks, digits, `_`, `-`."""
    if ch == "_" or (ch == "-" and not first):
        return True
    return unicodedata.category(ch)[0] in ("LN" if first else "LMN")


def _tags(comment: str) -> frozenset[str]:
    tags = set()
    for m in _TAG_START_RE.finditer(comment):
        start = end = m.end()
        while end < len(comment) and _is_tag_char(comment[end], first=end == start):
            end += 1
        if end > start:
            tags.add(comment[start:end].lower())
    return frozenset(tags)


@dataclass(frozen=True, slots=True)
class TimePlace:
    """A moment, a place, and a comment; every part is optional.

    `time` is a timezone-aware `datetime`, a plain `date` (no clock time, or an
    unresolvable local time), or `None`.
    """

    time: dt.datetime | dt.date | None = None
    place: Place | None = None
    comment: str | None = None

    def __post_init__(self) -> None:
        if isinstance(self.time, dt.datetime) and (
            self.time.tzinfo is None or self.time.utcoffset() is None
        ):
            raise ValueError("time must be timezone-aware")

    @property
    def tags(self) -> frozenset[str]:
        """Lowercased `#word` tags from the comment."""
        return _tags(self.comment or "")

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


@dataclass(slots=True)
class _Scanned:
    place_text: str
    comment: str | None
    date: tuple[str, str, str] | None = None
    clock: tuple[str, str | None, str] | None = None  # hour, minute, zone ("z", "am", "pm")


def _first_token(text: str) -> str:
    return text.split(maxsplit=1)[0] if text.strip() else text


def _scan(text: str) -> _Scanned:
    line = text.removeprefix("\ufeff").strip("\r\n")
    if "\r" in line or "\n" in line:
        raise ValueError("a timeplace must be a single line")
    head, hash_, tail = line.partition("#")
    rest = head.lstrip()
    s = _Scanned(place_text="", comment=hash_ + tail if hash_ else None)

    if d := _DATE_RE.match(rest):
        s.date = (d[1], d[2], d[3])
        rest = rest[d.end() :].lstrip()
        if c := _CLOCK_RE.match(rest):
            s.clock = (c[1], c[2], c[3].strip().lower())
            rest = rest[c.end() :]
        elif any(r.match(rest) for r in _CLOCK_LIKE_RES):
            raise ValueError(f"invalid clock time: {_first_token(rest)!r}")
    elif _DATE_LIKE_RE.match(rest):
        raise ValueError(f"invalid date: {_first_token(rest)!r}")
    s.place_text = rest.strip()
    return s


def _check_year(year: int) -> None:
    if not 1 <= year <= 9999:
        raise ValueError(f"year out of range 0001-9999: {year}")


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
    s = _scan(text)

    place: Place | None = None
    if s.place_text:
        coords = _COORDS_RE.fullmatch(s.place_text)
        if coords:
            place = Place(float(coords[1]), float(coords[2]))
        elif strict:
            raise ValueError(f"strict form requires lat,lon place: {s.place_text!r}")
        else:
            place = (geocoder or _get_default_geocoder())(s.place_text)

    zone = s.clock[2] if s.clock else None
    if strict:
        if place is None:
            raise ValueError("strict form requires a place")
        if s.date is not None and zone is None:
            raise ValueError("strict form requires date and clock together")
        if zone not in (None, "z"):
            raise ValueError("strict form requires UTC (z) clock time")

    time: dt.datetime | dt.date | None = None
    if s.date is not None:
        year = int(s.date[0])
        _check_year(year)
        date = dt.date(year, int(s.date[1]), int(s.date[2]))
        time = date
        if s.clock is not None:
            hour, minute = int(s.clock[0]), int(s.clock[1] or 0)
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
                # fold=0 gives the RFC 9557 "compatible" rule: the earlier of a repeated wall
                # time, and a skipped wall time moved forward by the gap (on conversion).
                time = dt.datetime.combine(date, dt.time(hour, minute), tzinfo)
                try:
                    time.astimezone(dt.UTC)
                except OverflowError:
                    raise ValueError(f"time out of range 0001-9999 in UTC: {time}") from None

    return TimePlace(time, place, s.comment)


def _is_utc(time: dt.datetime) -> bool:
    if time.tzinfo is dt.UTC:
        return True
    name = time.tzname()
    return time.utcoffset() == dt.timedelta(0) and name is not None and name.upper() in _UTC_NAMES


def format_timeplace(tp: TimePlace, *, canonical: bool = False) -> str:
    """Format a timeplace as one line.

    Display form (default): a UTC time is written with `z`; any other time is written as
    an `am`/`pm` clock in the place's time zone (or the time's own zone when there is no
    place), followed by the place name, or `lat,lon` when the place has no name.

    Canonical form: UTC time and `lat,lon` rounded to 5 decimals.
    """
    parts: list[str] = []
    time = tp.time
    if isinstance(time, dt.datetime):
        utc = canonical or _is_utc(time)
        # With a place, write the clock in the place's zone so the line parses back to the
        # same instant. Going through UTC also turns a nonexistent wall time into a real one.
        zone = dt.UTC if utc else (tp.place.timezone() if tp.place else None) or time.tzinfo
        try:
            time = time.astimezone(dt.UTC).astimezone(zone)
        except OverflowError:
            raise ValueError(f"time out of range 0001-9999: {tp.time}") from None
        minutes = f":{time.minute:02d}" if time.minute else ""
        if utc:
            clock = f"{time.hour:02d}{minutes}z"
        else:
            clock = f"{(time.hour - 1) % 12 + 1}{minutes}{'pm' if time.hour >= 12 else 'am'}"
        parts.append(f"{time.year:04d}-{time.month:02d}-{time.day:02d} {clock}")
    elif time is not None:
        parts.append(f"{time.year:04d}-{time.month:02d}-{time.day:02d}")
    if tp.place is not None:
        name = tp.place.name
        if name is not None:
            name = name.replace("#", "_").replace("\r", " ").replace("\n", " ").strip()
        parts.append(tp.place.coords if canonical or not name else name)
    if tp.comment is not None:
        parts.append(tp.comment)
    return " ".join(parts)
