#!/usr/bin/env python3
"""Local snapshot history (JSON files, no database) and chart series for the web desk."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
HISTORY_DIR = ROOT / "data" / "history"
MAX_POINTS = 288


def _row_point(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "mark": row.get("mark"),
        "oi": (row.get("long_oi_usd") or 0) + (row.get("short_oi_usd") or 0) if row.get("ok", True) else None,
        "carry_long": row.get("carry_long_hourly_pct"),
        "carry_short": row.get("carry_short_hourly_pct"),
    }


def compact(snapshot: dict[str, Any]) -> dict[str, Any]:
    mode = snapshot["venues"][1].get("data_mode")
    return {
        "t": snapshot.get("fetched_at_utc") or snapshot.get("fetched_at_ict"),
        "t_ict": snapshot.get("fetched_at_ict"),
        "funding_mode": mode,
        "jup": {r["asset"]: _row_point(r) for r in snapshot.get("jupiter_markets", []) if r.get("ok", True)},
        # a cached sample is never charted as if it were live
        "fund": {} if mode == "cached-sample" else {
            r["asset"]: _row_point(r) for r in snapshot.get("drift_markets", []) if r.get("ok")
        },
    }


def append_history(snapshot: dict[str, Any], directory: Path = HISTORY_DIR) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    point = compact(snapshot)
    day = str(point["t_ict"] or "unknown")[:10]
    path = directory / f"{day}.json"
    points = json.loads(path.read_text()) if path.exists() else []
    if not points or points[-1].get("t") != point["t"]:
        points.append(point)
    path.write_text(json.dumps(points[-MAX_POINTS:], indent=1) + "\n")
    return path


def load_points(directory: Path = HISTORY_DIR) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for p in sorted(directory.glob("*.json")) if directory.exists() else []:
        try:
            out.extend(json.loads(p.read_text()))
        except (OSError, ValueError):
            continue
    return out[-MAX_POINTS:]


def build_series(points: list[dict[str, Any]]) -> dict[str, Any]:
    series: dict[str, dict[str, list[Any]]] = {}
    for pt in points:
        for venue in ("jup", "fund"):
            for asset, v in pt.get(venue, {}).items():
                s = series.setdefault(f"{venue}:{asset}", {"t": [], "mark": [], "oi": [], "carry_long": []})
                s["t"].append(pt["t"])
                s["mark"].append(v.get("mark"))
                s["oi"].append(v.get("oi"))
                s["carry_long"].append(v.get("carry_long"))
    return {"count": len(points), "series": series}


def write_series(directory: Path = HISTORY_DIR) -> Path:
    out = ROOT / "web" / "history.json"
    out.write_text(json.dumps(build_series(load_points(directory)), indent=1) + "\n")
    return out
