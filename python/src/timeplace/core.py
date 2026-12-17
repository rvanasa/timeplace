"""Parsing and formatting of timeplace lines."""

from __future__ import annotations

import datetime as dt
import re
import unicodedata
from dataclasses import dataclass, replace
from functools import cache
from types import MappingProxyType
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

from .geo import Geocoder, NominatimGeocoder, Place

ZONE_ABBREVIATIONS = MappingProxyType(
    {
        "EST": -300, "EDT": -240,
        "CST": -360, "CDT": -300,
        "MST": -420, "MDT": -360,
        "PST": -480, "PDT": -420,
        "AKST": -540, "AKDT": -480,
        "HST": -600,
        "AST": -240, "ADT": -180,
        "NST": -210, "NDT": -150,
    }
)  # fmt: skip
"""North American abbreviations, as fixed offsets in minutes east of UTC (CDT is always UTC-5)."""
_MAX_OFFSET_MINUTES = 14 * 60

# Digits are written [0-9]: `\d` would also accept non-ASCII digits such as "٢٠٢٦".
_DATE_RE = re.compile(r"([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?=\s|$)")
"""A date followed by whitespace or the end of the place text."""
_DATE_LIKE_RE = re.compile(r"[0-9]{4}-[0-9]")
"""Text that starts like a date but does not match `_DATE_RE` (e.g. `2026-01-011,1`)."""
_CLOCK_RE = re.compile(
    r"([0-9]{1,2})(?::([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{1,3}))?)?)?"  # hour, min, sec, fraction
    r"(z|[ ]?am|[ ]?pm)?"  # suffix
    r"(?:[ ]?\[([^\]\s]*)\])?"  # [CDT], [UTC-5], [America/Chicago]
    r"(?=\s|$)",
    re.IGNORECASE,
)
"""A clock with an optional suffix and `[zone]`, then whitespace or the end of the place text."""
_UTC_OFFSET_RE = re.compile(r"(?:utc|gmt)(?:([+-])([0-9]{1,2})(?::([0-9]{2}))?)?", re.IGNORECASE)
"""The contents of `[UTC]`, `[UTC-5]`, `[GMT+5:30]`."""
_CLOCK_LIKE_RES = (
    re.compile(r"[0-9]+:"),  # 20:00, 5:5pm
    re.compile(r"[0-9]+(?::[0-9]*)*(?:\.[0-9]*)?(?:z|am|pm)", re.IGNORECASE),  # 1830z, 5pmBoulder
    re.compile(r"[0-9]+\s+(?:z|am|pm)(?=\s|$)", re.IGNORECASE),  # 5 z, 123 pm
)
"""Text after a date that is meant as a clock but does not match `_CLOCK_RE`."""
_ZONE_LIKE_RE = re.compile(r"\s*\[|\s+(?:utc|gmt)(?=[+-]|\s|$)", re.IGNORECASE)
"""Text after a clock that is meant as a zone but is not a valid `[zone]`."""
_BARE_ABBREVIATION_RE = re.compile(rf"\s+({'|'.join(ZONE_ABBREVIATIONS)})(?=\s|$)", re.IGNORECASE)
"""A bare abbreviation after a clock (`8pm CDT`): part of the place, but likely meant as `[CDT]`."""
_NORTH_AMERICA_RE = re.compile(
    r"America/|Pacific/Honolulu$|Atlantic/Bermuda$|Etc/GMT\+(?:[3-9]|1[0-2])$"
)
"""Zones where the North American abbreviations are used: see `_check_abbreviation`."""
_NUM = r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)"
_COORDS_RE = re.compile(rf"({_NUM})\s*,\s*({_NUM})")
_TAG_START_RE = re.compile(r"(?:^|(?<=\s))#")
_UTC_NAMES = frozenset({"UTC", "Z", "ZULU", "UCT", "UNIVERSAL", "ETC/UTC", "ETC/UCT", "ETC/ZULU"})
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

    `time` is a timezone-aware `datetime` (millisecond precision is written out;
    microseconds are truncated), a plain `date` (no clock time, or an unresolvable
    local time), or `None`.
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
class _Clock:
    hour: int
    minute: int
    second: int
    millisecond: int
    has_minute: bool
    suffix: str | None  # "z", "am", "pm", or None for a 24-hour clock with an explicit zone
    zone: dt.tzinfo | None  # the zone written after the clock, if any
    abbreviation: str | None  # the abbreviation the zone was written as ("CDT"), if any


@dataclass(slots=True)
class _Scanned:
    place_text: str
    comment: str | None
    date: tuple[int, int, int] | None = None
    clock: _Clock | None = None
    bare_abbreviation: str | None = None  # "8pm CDT ...": starts the place text


def _first_token(text: str) -> str:
    return text.split(maxsplit=1)[0] if text.strip() else text


@cache
def _zone_names() -> dict[str, str]:
    return {name.lower(): name for name in available_timezones()}


def _iana_zone(name: str) -> dt.tzinfo:
    key = _zone_names().get(name.lower()) if not name.startswith(("+", "-")) else None
    if key is None:
        raise ValueError(f"unknown time zone: {name!r}")
    try:
        zone = ZoneInfo(key)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError(f"unknown time zone: {name!r}") from None
    return dt.UTC if key.upper() in _UTC_NAMES else zone


def _offset_zone(minutes: int) -> dt.tzinfo:
    return dt.UTC if minutes == 0 else dt.timezone(dt.timedelta(minutes=minutes))


def _bracket_zone(text: str) -> tuple[dt.tzinfo, str | None]:
    """The zone named inside brackets, and the abbreviation used, if any."""
    abbreviation = text.upper()
    if abbreviation in ZONE_ABBREVIATIONS:
        return _offset_zone(ZONE_ABBREVIATIONS[abbreviation]), abbreviation
    if u := _UTC_OFFSET_RE.fullmatch(text):
        if u[1] is None:
            return dt.UTC, None
        minutes = int(u[2]) * 60 + int(u[3] or 0)
        if int(u[3] or 0) > 59 or minutes > _MAX_OFFSET_MINUTES:
            raise ValueError(f"UTC offset out of range: {text}")
        return _offset_zone(-minutes if u[1] == "-" else minutes), None
    return _iana_zone(text), None


def _scan_clock(rest: str) -> tuple[_Clock, str] | None:
    c = _CLOCK_RE.match(rest)
    suffix = c[5].strip().lower() if c and c[5] else None
    bracket = c[6] if c else None
    if c is None or (suffix is None and bracket is None):
        # Not a clock: a place name such as "10 Downing St", unless it is clearly a broken clock.
        if any(r.match(rest) for r in _CLOCK_LIKE_RES):
            if re.match(r"\S*\[", rest):
                bad = rest[rest.index("[") :].split("]")[0] + "]"
                raise ValueError(f"invalid time zone: {bad!r}")
            token = _first_token(rest)
            hint = (
                f" (a 24-hour clock needs z or a time zone in brackets, e.g. {token}[CDT])"
                if re.match(r"[0-9]+:[0-9]{2}(?=\s|$)", rest)
                else ""
            )
            raise ValueError(f"invalid clock time: {token!r}{hint}")
        return None
    after = rest[c.end() :]
    if bracket is None and _ZONE_LIKE_RE.match(after):
        raise ValueError(
            f"invalid time zone: {_first_token(after)!r} (write zones in brackets, e.g. [UTC-5])"
        )
    zone, abbreviation = _bracket_zone(bracket) if bracket is not None else (None, None)
    clock = _Clock(
        hour=int(c[1]),
        minute=int(c[2] or 0),
        second=int(c[3] or 0),
        millisecond=int((c[4] or "").ljust(3, "0")),
        has_minute=c[2] is not None,
        suffix=suffix,
        zone=zone,
        abbreviation=abbreviation,
    )
    return clock, after


def _scan(text: str) -> _Scanned:
    line = text.removeprefix("\ufeff").strip("\r\n")
    if "\r" in line or "\n" in line:
        raise ValueError("a timeplace must be a single line")
    head, hash_, tail = line.partition("#")
    rest = head.lstrip()
    s = _Scanned(place_text="", comment=hash_ + tail if hash_ else None)

    if d := _DATE_RE.match(rest):
        s.date = (int(d[1]), int(d[2]), int(d[3]))
        rest = rest[d.end() :].lstrip()
        if scanned := _scan_clock(rest):
            s.clock, rest = scanned
            if s.clock.zone is None and (bare := _BARE_ABBREVIATION_RE.match(rest)):
                s.bare_abbreviation = bare[1].upper()
    elif _DATE_LIKE_RE.match(rest):
        raise ValueError(f"invalid date: {_first_token(rest)!r}")
    s.place_text = rest.strip()
    return s


def _check_year(year: int) -> None:
    if not 1 <= year <= 9999:
        raise ValueError(f"year out of range 0001-9999: {year}")


def _wall_time(c: _Clock) -> dt.time:
    """The 24-hour wall time a clock names, after range checks."""
    if c.minute > 59:
        raise ValueError(f"invalid minute: {c.minute}")
    if c.second > 59:
        raise ValueError(f"invalid second: {c.second}")
    hour = c.hour
    if c.suffix in ("am", "pm"):
        if not 1 <= hour <= 12:
            raise ValueError(f"invalid 12-hour clock hour: {hour}")
        hour = hour % 12 + (12 if c.suffix == "pm" else 0)
    else:
        if hour > 23:
            raise ValueError(f"invalid hour: {hour}")
        if c.suffix == "z" and c.zone is not None:
            raise ValueError("z cannot be combined with another time zone")
        if c.suffix is None and not c.has_minute:
            raise ValueError(f"a 24-hour clock needs minutes: {hour}:00, not {hour}")
    return dt.time(hour, c.minute, c.second, c.millisecond * 1000)


def _check_abbreviation(abbreviation: str, instant: dt.datetime, place: Place) -> None:
    """The North American abbreviations are accepted for places in the Americas (and nearby
    oceans), whatever their local zone, since US weather products give times in CDT nationwide.
    Elsewhere the abbreviation's offset must be one the place's zone uses within a half-year of
    the time, which catches other meanings such as Arabia Standard Time for `[AST]` in Riyadh."""
    zone = place.timezone()
    if zone is None or _NORTH_AMERICA_RE.match(zone.key):
        return
    offset = dt.timedelta(minutes=ZONE_ABBREVIATIONS[abbreviation])
    used = set()
    for week in range(-26, 27, 2):
        try:
            used.add((instant + dt.timedelta(weeks=week)).astimezone(zone).utcoffset())
        except OverflowError:
            continue
    if offset not in used:
        names = ", ".join(_offset_text(o) for o in sorted(o for o in used if o is not None))
        raise ValueError(
            f"{abbreviation} ({_offset_text(offset)}) is not used in {zone.key} ({names}); "
            f"write the offset, e.g. [{_offset_text(offset)}]"
        )


def _to_utc(time: dt.datetime) -> dt.datetime:
    try:
        return time.astimezone(dt.UTC)
    except OverflowError:
        raise ValueError(f"time out of range 0001-9999 in UTC: {time}") from None


def parse(
    text: str,
    *,
    geocoder: Geocoder | None = None,
    tz: dt.tzinfo | None = None,
    strict: bool = False,
) -> TimePlace:
    """Parse a timeplace line.

    Names are geocoded with `geocoder` (Nominatim by default); failures leave the
    place unresolved. Local clock times use the zone written after the clock, else
    the place's time zone, else `tz`. With `strict=True`, no geocoding happens and
    `ValueError` is raised for anything outside the strict subset.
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
            if place is None and s.bare_abbreviation:
                abbr = s.bare_abbreviation
                raise ValueError(
                    f"unknown place {s.place_text!r}; if {abbr} is a time zone, "
                    f"write it in brackets after the clock, e.g. 8pm[{abbr}]"
                )

    if strict:
        if place is None:
            raise ValueError("strict form requires a place")
        if s.date is not None and s.clock is None:
            raise ValueError("strict form requires date and clock together")
        if s.clock is not None and (s.clock.suffix != "z" or s.clock.zone is not None):
            raise ValueError("strict form requires UTC (z) clock time")

    time: dt.datetime | dt.date | None = None
    if s.date is not None:
        _check_year(s.date[0])
        date = dt.date(*s.date)
        time = date
        if s.clock is not None:
            wall = _wall_time(s.clock)
            if s.clock.suffix == "z":
                zone: dt.tzinfo | None = dt.UTC
            else:
                zone = s.clock.zone or (place.timezone() if place else None) or tz
            if zone is not None:
                # fold=0 gives the RFC 9557 "compatible" rule: the earlier of a repeated wall
                # time, and a skipped wall time moved forward by the gap (normalized here).
                instant = _to_utc(dt.datetime.combine(date, wall, zone))
                time = instant.astimezone(zone)
                if s.clock.abbreviation and place is not None:
                    _check_abbreviation(s.clock.abbreviation, instant, place)

    return TimePlace(time, place, s.comment)


def _is_utc(time: dt.datetime) -> bool:
    if time.tzinfo is dt.UTC:
        return True
    name = getattr(time.tzinfo, "key", None) or time.tzname()
    return time.utcoffset() == dt.timedelta(0) and name is not None and name.upper() in _UTC_NAMES


def _clock_tail(t: dt.datetime) -> str:
    """`:MM[:SS[.fff]]` for the parts that are not zero (microseconds truncated to ms)."""
    ms = t.microsecond // 1000
    tail = ""
    if t.minute or t.second or ms:
        tail += f":{t.minute:02d}"
    if t.second or ms:
        tail += f":{t.second:02d}"
    if ms:
        tail += "." + f"{ms:03d}".rstrip("0")
    return tail


def _date_text(t: dt.date) -> str:
    return f"{t.year:04d}-{t.month:02d}-{t.day:02d}"


def _utc_text(instant: dt.datetime) -> str:
    t = _to_utc(instant)
    return f"{_date_text(t)} {t.hour:02d}{_clock_tail(t)}z"


def _am_pm_text(t: dt.datetime) -> str:
    hour12 = (t.hour - 1) % 12 + 1
    return f"{_date_text(t)} {hour12}{_clock_tail(t)}{'pm' if t.hour >= 12 else 'am'}"


def _reads_back(wall: dt.datetime, zone: dt.tzinfo, instant: dt.datetime) -> bool:
    """True if the naive `wall` in `zone` resolves (fold=0) to `instant`."""
    try:
        return wall.replace(tzinfo=zone, fold=0).astimezone(dt.UTC) == instant
    except OverflowError:
        return False


def _offset_text(offset: dt.timedelta) -> str:
    """`UTC-5`, `UTC+5:30`"""
    minutes = abs(offset) // dt.timedelta(minutes=1)
    sign = "-" if offset < dt.timedelta(0) else "+"
    return f"UTC{sign}{minutes // 60}" + (f":{minutes % 60:02d}" if minutes % 60 else "")


def _display_time(time: dt.datetime, place: Place | None) -> str:
    """A bare am/pm clock when it reads back to the same instant in the place's zone;
    otherwise the clock in the time's own zone with that zone written out."""
    if _is_utc(time):
        return _utc_text(time)
    tz = time.tzinfo
    assert tz is not None
    instant = _to_utc(time)
    own = instant.astimezone(tz)  # also turns a nonexistent wall time into a real one
    wall = own.replace(tzinfo=None)
    if place is not None and (place_zone := place.timezone()) is not None:
        in_place = instant.astimezone(place_zone)
        if in_place.replace(tzinfo=None) == wall and _reads_back(wall, place_zone, instant):
            return _am_pm_text(own)
    if isinstance(tz, ZoneInfo) and _reads_back(wall, tz, instant):
        return f"{_am_pm_text(own)}[{tz.key}]"
    # A fixed offset, or the later of a repeated hour: write the offset in force at the instant.
    offset = own.utcoffset()
    assert offset is not None
    if offset % dt.timedelta(minutes=1):
        return _utc_text(instant)  # historical offsets with seconds
    return f"{_am_pm_text(own)}[{_offset_text(offset)}]"


def format_timeplace(tp: TimePlace, *, canonical: bool = False) -> str:
    """Format a timeplace as one line.

    Display form (default): a UTC time is written with `z`. Any other time is written
    as an `am`/`pm` clock; the zone is left implicit when the clock reads back to the
    same instant in the place's zone, and written out (`[America/Chicago]` or `[UTC-5]`)
    otherwise. The place is its name, or `lat,lon` when it has no name.

    Canonical form: UTC time and `lat,lon` rounded to 5 decimals.

    Times are written to the millisecond; finer precision is truncated.
    """
    parts: list[str] = []
    time = tp.time
    if isinstance(time, dt.datetime):
        time = time.replace(microsecond=time.microsecond // 1000 * 1000)
        parts.append(_utc_text(time) if canonical else _display_time(time, tp.place))
    elif time is not None:
        parts.append(_date_text(time))
    if tp.place is not None:
        name = tp.place.name
        if name is not None:
            name = name.replace("#", "_").replace("\r", " ").replace("\n", " ").strip()
        parts.append(tp.place.coords if canonical or not name else name)
    if tp.comment is not None:
        parts.append(tp.comment)
    return " ".join(parts)
