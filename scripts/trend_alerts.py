#!/usr/bin/env python3
"""History-aware alert rules: compare the latest live point with the previous one. Read-only."""

from __future__ import annotations

from typing import Any

OI_JUMP_PCT = 10.0      # total OI moved more than this between snapshots
MARK_MOVE_PCT = 2.0     # mark price moved more than this
CARRY_SHIFT = 0.005     # hourly carry (percent points) shifted more than this


def _pct(new: float | None, old: float | None) -> float | None:
    if new is None or old in (None, 0):
        return None
    return (new - old) / abs(old) * 100.0


def trend_alerts(points: list[dict[str, Any]]) -> list[dict[str, str]]:
    """Return alerts from the last two history points (cached samples are never charted, so never alerted)."""
    if len(points) < 2:
        return []
    prev, cur = points[-2], points[-1]
    out: list[dict[str, str]] = []
    for venue, label in (("jup", "Jupiter"), ("fund", "Funding venue")):
        for asset, now in (cur.get(venue) or {}).items():
            old = (prev.get(venue) or {}).get(asset)
            if not old:
                continue
            oi = _pct(now.get("oi"), old.get("oi"))
            if oi is not None and abs(oi) >= OI_JUMP_PCT:
                out.append({"severity": "watch", "title": f"{label} {asset}: OI {oi:+.1f}%",
                            "detail": "Total open interest moved between the last two snapshots."})
            mk = _pct(now.get("mark"), old.get("mark"))
            if mk is not None and abs(mk) >= MARK_MOVE_PCT:
                out.append({"severity": "watch", "title": f"{label} {asset}: mark {mk:+.1f}%",
                            "detail": "Mark price moved between the last two snapshots."})
            a, b = now.get("carry_long"), old.get("carry_long")
            if a is not None and b is not None and abs(a - b) >= CARRY_SHIFT:
                out.append({"severity": "info", "title": f"{label} {asset}: carry shifted {b:.4f}% -> {a:.4f}%/h",
                            "detail": "Hourly long carry changed between the last two snapshots."})
    return out
