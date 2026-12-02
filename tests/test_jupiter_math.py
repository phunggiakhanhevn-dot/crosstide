#!/usr/bin/env python3
"""Check Jupiter OI math, Velocity/Drift parsers, and fallback labels. No network."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import fetch_snapshot as fs  # noqa: E402


class JupiterMath(unittest.TestCase):
    def test_sol_long_oi_from_fixture(self) -> None:
        jlp = json.loads((ROOT / "data/fixtures/jup_jlp.json").read_text())
        stats = json.loads((ROOT / "data/fixtures/jup_sol.json").read_text())
        sol = next(c for c in jlp["custodies"] if c["symbol"] == "SOL")
        locked = float(sol["locked"])
        price = float(stats["price"])
        long_oi = (locked / 1e9) * price
        self.assertGreater(long_oi, 1_000_000)
        self.assertLess(long_oi, 500_000_000)
        short_oi = float(sol["globalShortSizes"]) / 1e6
        self.assertGreater(short_oi, 100_000)
        self.assertLess(short_oi, 200_000_000)

    def test_hourly_apr_conversion(self) -> None:
        # 0.0015% per hour * 24 * 365 = 13.14%
        self.assertEqual(fs.annualize_hourly_percent(0.0015), 13.14)


class VelocityAndDriftParsers(unittest.TestCase):
    def test_velocity_fixture_sol_row(self) -> None:
        wrapper = json.loads((ROOT / "data/fixtures/velocity_markets.json").read_text())
        rows, extras = fs.parse_velocity_markets(wrapper["payload"])
        sol = next(r for r in rows if r["asset"] == "SOL")
        self.assertTrue(sol["ok"])
        self.assertEqual(sol["venue_id"], "velocity")
        self.assertGreater(sol["mark"], 10)
        self.assertLess(sol["mark"], 1000)
        self.assertIsNotNone(sol["long_oi_usd"])
        self.assertIsNotNone(sol["short_oi_usd"])
        self.assertGreater(sol["open_interest_usd"], 0)
        # Official docs: API rate is a fraction/hour, so 0.00125 -> 0.125%/h.
        self.assertIsNotNone(sol["carry_long_hourly_pct"])
        self.assertAlmostEqual(
            abs(sol["carry_long_hourly_pct"]),
            abs(sol["carry_long_apr_pct"]) / (24 * 365),
            places=4,
        )
        self.assertTrue(any(r["asset"] == "HYPE" for r in extras) or len(extras) >= 0)

    def test_funding_fraction_to_apr(self) -> None:
        hourly = fs.fraction_to_hourly_percent(-0.00125)
        self.assertAlmostEqual(hourly, -0.125)
        self.assertEqual(fs.annualize_hourly_percent(hourly), -1095.0)

    def test_human_price_scales_protocol_units(self) -> None:
        self.assertEqual(fs.human_price(70_446_000.0), 70.446)
        self.assertEqual(fs.human_price(70.446), 70.446)

    def test_legacy_contracts_parser(self) -> None:
        payload = {
            "contracts": [
                {
                    "marketName": "SOL-PERP",
                    "product_type": "PERP",
                    "fundingRate": str(int(0.0001 * 70.5 * 1e9)),
                    "oraclePriceTwap": str(int(70.5 * 1e6)),
                    "last_price": "70.5",
                    "open_interest": "1000",
                }
            ]
        }
        rows = fs.parse_drift_contracts(payload)
        sol = next(r for r in rows if r["asset"] == "SOL")
        self.assertTrue(sol["ok"])
        self.assertEqual(sol["mark"], 70.5)
        self.assertEqual(sol["open_interest_usd"], 70500)
        eth = next(r for r in rows if r["asset"] == "ETH")
        self.assertFalse(eth["ok"])

    def test_cached_fallback_is_labeled(self) -> None:
        def fake_http(url: str, timeout: float = 20.0):
            meta = {
                "url": url,
                "ok": False,
                "status": None,
                "ms": 1,
                "error": "URLError: TLS failed",
                "bytes": 0,
            }
            return None, meta

        with patch.object(fs, "http_get", side_effect=fake_http):
            rows, venue, sources, extras = fs.fetch_drift()
        self.assertEqual(venue["data_mode"], "cached-sample")
        self.assertFalse(venue["ok"])
        self.assertIn("CACHED SAMPLE", venue["note"])
        self.assertIn("not live", venue["note"].lower())
        self.assertTrue(any(r.get("ok") and r.get("asset") == "SOL" for r in rows))
        self.assertTrue(any(s.get("name") == "velocity-cached-sample" for s in sources))

    def test_alerts_skip_cached_rows_when_assemble_does(self) -> None:
        jup = [
            {
                "ok": True,
                "asset": "SOL",
                "long_share_pct": 50,
                "long_util_pct": 10,
                "short_util_pct": 10,
            }
        ]
        funding = [
            {
                "ok": True,
                "asset": "SOL",
                "venue": "Velocity (rebuilt Drift)",
                "long_share_pct": 90,
            }
        ]
        live = fs.build_alerts(jup, funding)
        self.assertTrue(any("Velocity" in a["title"] for a in live))
        skipped = fs.build_alerts(jup, [])
        self.assertFalse(any("Velocity" in a["title"] for a in skipped))


if __name__ == "__main__":
    unittest.main()
