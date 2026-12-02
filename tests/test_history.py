#!/usr/bin/env python3
"""History tests. No network."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import history as h  # noqa: E402


def snap(t: str, mark: float, mode: str = "live-fallback") -> dict:
    return {
        "fetched_at_utc": t,
        "fetched_at_ict": "2026-12-01T21:00:00+07:00",
        "venues": [{}, {"data_mode": mode}],
        "jupiter_markets": [{"asset": "SOL", "ok": True, "mark": mark, "long_oi_usd": 10, "short_oi_usd": 5, "carry_long_hourly_pct": 0.01}],
        "drift_markets": [{"asset": "SOL", "ok": True, "mark": mark, "long_oi_usd": 1, "short_oi_usd": 2}],
    }


class History(unittest.TestCase):
    def test_append_dedupe_and_series(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            h.append_history(snap("a", 100.0), d)
            h.append_history(snap("a", 100.0), d)
            h.append_history(snap("b", 101.0), d)
            pts = h.load_points(d)
            self.assertEqual(len(pts), 2)
            s = h.build_series(pts)["series"]
            self.assertEqual(s["jup:SOL"]["mark"], [100.0, 101.0])
            self.assertEqual(s["jup:SOL"]["oi"], [15, 15])

    def test_cached_sample_not_charted(self) -> None:
        self.assertEqual(h.compact(snap("a", 1.0, "cached-sample"))["fund"], {})


if __name__ == "__main__":
    unittest.main()
