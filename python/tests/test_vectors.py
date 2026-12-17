"""Run the shared test inputs in tests/vectors.json at the repository root."""

import datetime as dt
import json
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from timeplace import Place, TimePlace, parse

VECTORS = json.loads(
    (Path(__file__).parents[2] / "tests" / "vectors.json").read_text(encoding="utf-8")
)


def geocoder(query: str) -> Place | None:
    hit = VECTORS["geocoder"].get(query)
    return Place(hit[0], hit[1], query) if hit else None


def zone(name: str) -> dt.tzinfo:
    """An IANA name, or a fixed offset such as "-05:00"."""
    if name[0] in "+-":
        hours, minutes = name[1:].split(":")
        offset = dt.timedelta(hours=int(hours), minutes=int(minutes))
        return dt.timezone(-offset if name[0] == "-" else offset)
    return ZoneInfo(name)


def run(case: dict[str, Any]) -> TimePlace:
    tz = zone(case["tz"]) if "tz" in case else None
    return parse(case["input"], geocoder=geocoder, tz=tz, strict=case.get("strict", False))


def case_id(case: dict[str, Any]) -> str:
    return (
        json.dumps(case["input"], ensure_ascii=True)
        + (" strict" if case.get("strict") else "")
        + (f" tz={case['tz']}" if "tz" in case else "")
    )


@pytest.mark.parametrize("case", VECTORS["cases"], ids=case_id)
def test_vector(case: dict[str, Any]) -> None:
    if case.get("error"):
        with pytest.raises(ValueError):
            run(case)
        return
    tp = run(case)
    assert tp.format(canonical=True) == case["canonical"]
    assert tp.format() == case["display"]
    assert sorted(tp.tags) == case["tags"]
    if not case.get("strict") and isinstance(tp.time, dt.datetime):
        # The display form names whatever zone it needs, so it reads back to the same instant.
        again = parse(tp.format(), geocoder=geocoder)
        assert again.format(canonical=True) == case["canonical"]
