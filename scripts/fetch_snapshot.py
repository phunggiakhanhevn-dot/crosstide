#!/usr/bin/env python3
"""Pull a read-only market snapshot from public venue APIs.

No API keys, no wallets, no orders. Safe to run on a machine with $0.
"""

from __future__ import annotations

import argparse
import json
import ssl
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any

ICT = timezone(timedelta(hours=7))
USER_AGENT = "crosstide/0.1 (read-only hackathon prototype; no keys)"
SSL_CTX = ssl.create_default_context()

ROOT = Path(__file__).resolve().parents[1]

JUPITER_BASE = "https://perps-api.jup.ag/v2"
DRIFT_CONTRACTS = "https://data.api.drift.trade/contracts"
DRIFT_CONTRACTS_ALTS = [
    "https://data-master.api.drift.trade/contracts",
    "https://data-staging.api.drift.trade/contracts",
]
DRIFT_STATUS = "https://mainnet-beta-params.s3.eu-west-1.amazonaws.com/params.txt"
VELOCITY_MARKETS = "https://data.velocity.exchange/stats/markets"
VELOCITY_FIXTURE = ROOT / "data" / "fixtures" / "velocity_markets.json"

JUPITER_MARKETS = [
    {
        "asset": "SOL",
        "mint": "So11111111111111111111111111111111111111112",
        "decimals": 9,
    },
    {
        "asset": "ETH",
        "mint": "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
        "decimals": 8,
    },
    {
        "asset": "BTC",
        "mint": "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh",
        "decimals": 8,
    },
]

# Desk comparison set. Velocity also lists HYPE and ZEC; those stay in extras.
CORE_ASSETS = ("SOL", "ETH", "BTC")

TELEGRAM_COMMANDS = [
    {
        "command": "/start",
        "summary": "Introduce CrossTide, the read-only rule, and the disclaimer. No keys, no orders.",
    },
    {
        "command": "/status",
        "summary": "Latest snapshot time, venue health, and marks for SOL, ETH, and BTC.",
    },
    {
        "command": "/carry",
        "summary": "Compare Jupiter hourly borrow with Velocity/Drift hourly funding, plus the 24×365 APR view.",
    },
    {
        "command": "/alerts",
        "summary": "Print the current dry-run crowding and utilization alerts.",
    },
    {
        "command": "/venues",
        "summary": "Show which public APIs are live, on a fallback, on a cached sample, or down.",
    },
    {
        "command": "/help",
        "summary": "List these commands and remind the user that nothing is sent until a local bot token exists.",
    },
]


def now_ict() -> datetime:
    return datetime.now(ICT)


def iso_ict(dt: datetime | None = None) -> str:
    return (dt or now_ict()).strftime("%Y-%m-%d %H:%M:%S ICT")


def http_get(url: str, timeout: float = 20.0) -> tuple[Any | None, dict[str, Any]]:
    meta: dict[str, Any] = {
        "url": url,
        "ok": False,
        "status": None,
        "ms": None,
        "error": None,
        "bytes": 0,
    }
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/json, text/plain;q=0.9, */*;q=0.8",
        },
    )
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
            body = resp.read()
            meta["ms"] = round((time.perf_counter() - t0) * 1000)
            meta["status"] = resp.status
            meta["bytes"] = len(body)
            meta["ok"] = 200 <= resp.status < 300
            if not meta["ok"]:
                meta["error"] = f"HTTP {resp.status}"
                return None, meta
            text = body.decode("utf-8")
            try:
                return json.loads(text), meta
            except json.JSONDecodeError:
                meta["error"] = "Response was not JSON"
                return None, meta
    except Exception as exc:  # noqa: BLE001 — surface any transport failure honestly
        meta["ms"] = round((time.perf_counter() - t0) * 1000)
        meta["error"] = f"{type(exc).__name__}: {exc}"
        return None, meta


def fnum(value: Any, default: float | None = None) -> float | None:
    if value is None or value == "":
        return default
    if isinstance(value, dict):
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def usd(value: float | None, digits: int = 0) -> float | None:
    if value is None:
        return None
    return round(value, digits)


def annualize_hourly_percent(hourly: float | None) -> float | None:
    """Turn a percent-per-hour borrow or funding figure into a 365-day APR.

    This is a mechanical conversion for comparison only. Jupiter's hourly
    borrow fee is not the same instrument as Velocity/Drift funding.
    """
    if hourly is None:
        return None
    return round(hourly * 24 * 365, 2)


def fraction_to_hourly_percent(fraction: float | None) -> float | None:
    """Velocity Data API funding values are fractions per hour (docs: APR = rate × 24 × 365.25)."""
    if fraction is None:
        return None
    return fraction * 100.0


def human_price(value: float | None) -> float | None:
    """Scale protocol-precision prices (1e6) down to a human USD figure when needed."""
    if value is None:
        return None
    if abs(value) >= 1e6:
        return value / 1e6
    return value


def long_share(long_oi: float | None, short_oi: float | None) -> float | None:
    if long_oi is None or short_oi is None:
        return None
    total = abs(long_oi) + abs(short_oi)
    if total <= 0:
        return None
    return round(100 * abs(long_oi) / total, 1)


def _drift_field(row: dict[str, Any], *names: str) -> Any:
    for name in names:
        if name in row and row[name] not in (None, ""):
            return row[name]
    lower = {k.lower(): v for k, v in row.items()}
    for name in names:
        if name.lower() in lower and lower[name.lower()] not in (None, ""):
            return lower[name.lower()]
    return None


def parse_drift_contracts(payload: Any) -> list[dict[str, Any]]:
    """Parse the official Drift Data API /contracts shape. No network."""
    wanted = {"SOL-PERP": "SOL", "ETH-PERP": "ETH", "BTC-PERP": "BTC"}
    contracts: list[Any] = []
    if isinstance(payload, dict):
        contracts = payload.get("contracts") or payload.get("data") or []
    elif isinstance(payload, list):
        contracts = payload

    by_name: dict[str, dict[str, Any]] = {}
    for item in contracts if isinstance(contracts, list) else []:
        if not isinstance(item, dict):
            continue
        name = str(_drift_field(item, "marketName", "market_name", "symbol") or "")
        if name in wanted:
            by_name[name] = item

    rows: list[dict[str, Any]] = []
    for market_name, asset in wanted.items():
        item = by_name.get(market_name)
        if not item:
            rows.append(
                {
                    "asset": asset,
                    "venue": "Drift",
                    "venue_id": "drift",
                    "mechanism": "funding",
                    "ok": False,
                    "error": f"{market_name} missing from payload",
                }
            )
            continue
        raw_funding = fnum(_drift_field(item, "fundingRate", "funding_rate"))
        oracle = fnum(
            _drift_field(
                item,
                "oraclePriceTwap",
                "oracle_price_twap",
                "oraclePrice",
                "last_price",
                "lastPrice",
            )
        )
        hourly_pct = None
        if raw_funding is not None and oracle:
            oracle_px = human_price(oracle) or 0.0
            funding_frac = (raw_funding / 1e9) / oracle_px if oracle_px else None
            if funding_frac is not None:
                hourly_pct = funding_frac * 100
        mark = human_price(
            fnum(_drift_field(item, "last_price", "lastPrice", "oraclePrice", "indexPrice"))
        )
        oi_raw = fnum(_drift_field(item, "openInterest", "open_interest"))
        oi_usd = None
        if oi_raw is not None and mark:
            # DefiLlama treats open_interest as a base size and multiplies by last_price.
            oi_usd = usd(abs(oi_raw) * mark, 0)
        rows.append(
            {
                "asset": asset,
                "venue": "Drift",
                "venue_id": "drift",
                "mechanism": "funding",
                "mark": usd(mark, 4 if asset != "BTC" else 2),
                "open_interest_raw": oi_raw,
                "open_interest_usd": oi_usd,
                "long_oi_usd": None,
                "short_oi_usd": None,
                "long_share_pct": None,
                "carry_long_hourly_pct": usd(hourly_pct, 6) if hourly_pct is not None else None,
                "carry_short_hourly_pct": usd(-hourly_pct, 6) if hourly_pct is not None else None,
                "carry_long_apr_pct": annualize_hourly_percent(hourly_pct) if hourly_pct is not None else None,
                "carry_short_apr_pct": annualize_hourly_percent(-hourly_pct) if hourly_pct is not None else None,
                "ok": True,
                "raw_market_name": market_name,
            }
        )
    return rows


def parse_velocity_markets(payload: Any) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse Velocity /stats/markets. Returns (core SOL/ETH/BTC rows, extra perp rows)."""
    markets = []
    if isinstance(payload, dict):
        markets = payload.get("markets") or []
    core: list[dict[str, Any]] = []
    extra: list[dict[str, Any]] = []
    found: set[str] = set()

    for item in markets if isinstance(markets, list) else []:
        if not isinstance(item, dict):
            continue
        if str(item.get("marketType") or "").lower() != "perp":
            continue
        symbol = str(item.get("symbol") or "")
        asset = str(item.get("baseAsset") or symbol.replace("-PERP", "")).upper()
        mark = fnum(item.get("markPrice")) or fnum(item.get("oraclePrice")) or fnum(item.get("price"))
        oi = item.get("openInterest") if isinstance(item.get("openInterest"), dict) else {}
        long_base = fnum((oi or {}).get("long"))
        short_base = fnum((oi or {}).get("short"))
        long_oi = usd(abs(long_base) * mark, 0) if long_base is not None and mark else None
        short_oi = usd(abs(short_base) * mark, 0) if short_base is not None and mark else None
        rates = item.get("fundingRate") if isinstance(item.get("fundingRate"), dict) else {}
        long_frac = fnum((rates or {}).get("long"))
        short_frac = fnum((rates or {}).get("short"))
        long_hourly = fraction_to_hourly_percent(long_frac)
        short_hourly = fraction_to_hourly_percent(short_frac)
        avg_24h_frac = fnum(item.get("fundingRate24h"))
        row = {
            "asset": asset,
            "venue": "Velocity (rebuilt Drift)",
            "venue_id": "velocity",
            "mechanism": "funding",
            "mark": usd(mark, 4 if asset != "BTC" else 2),
            "change_24h_pct": usd(fnum(item.get("priceChange24hPercent")), 2),
            "volume_24h_usd": usd(fnum(item.get("quoteVolume")), 0),
            "long_oi_usd": long_oi,
            "short_oi_usd": short_oi,
            "long_share_pct": long_share(long_oi, short_oi),
            "open_interest_usd": usd((long_oi or 0) + (short_oi or 0), 0)
            if long_oi is not None or short_oi is not None
            else None,
            "carry_long_hourly_pct": usd(long_hourly, 6) if long_hourly is not None else None,
            "carry_short_hourly_pct": usd(short_hourly, 6) if short_hourly is not None else None,
            "carry_long_apr_pct": annualize_hourly_percent(long_hourly),
            "carry_short_apr_pct": annualize_hourly_percent(short_hourly),
            "funding_24h_hourly_pct": usd(fraction_to_hourly_percent(avg_24h_frac), 6)
            if avg_24h_frac is not None
            else None,
            "funding_updated_ts": item.get("fundingRateUpdateTs"),
            "ok": mark is not None,
            "raw_market_name": symbol,
        }
        if asset in CORE_ASSETS:
            core.append(row)
            found.add(asset)
        else:
            extra.append(row)

    # Keep a stable SOL, ETH, BTC order even if a market is missing.
    by_asset = {r["asset"]: r for r in core}
    ordered = []
    for asset in CORE_ASSETS:
        if asset in by_asset:
            ordered.append(by_asset[asset])
        else:
            ordered.append(
                {
                    "asset": asset,
                    "venue": "Velocity (rebuilt Drift)",
                    "venue_id": "velocity",
                    "mechanism": "funding",
                    "ok": False,
                    "error": f"{asset}-PERP missing from payload",
                }
            )
    return ordered, extra


def load_velocity_fixture() -> tuple[Any | None, dict[str, Any]]:
    meta: dict[str, Any] = {
        "url": str(VELOCITY_FIXTURE.relative_to(ROOT)),
        "ok": False,
        "status": None,
        "ms": 0,
        "error": None,
        "bytes": 0,
        "cached": True,
    }
    if not VELOCITY_FIXTURE.exists():
        meta["error"] = "Cached Velocity fixture is missing"
        return None, meta
    raw = VELOCITY_FIXTURE.read_text()
    meta["bytes"] = len(raw.encode("utf-8"))
    try:
        wrapper = json.loads(raw)
    except json.JSONDecodeError as exc:
        meta["error"] = f"Invalid fixture JSON: {exc}"
        return None, meta
    payload = wrapper.get("payload") if isinstance(wrapper, dict) else None
    if not isinstance(payload, dict):
        meta["error"] = "Fixture is missing the official payload object"
        return None, meta
    meta["ok"] = True
    meta["captured_at_ict"] = wrapper.get("captured_at_ict")
    meta["note"] = wrapper.get("note")
    return wrapper, meta


def fetch_legacy_drift_status() -> tuple[dict[str, Any] | None, dict[str, Any]]:
    payload, meta = http_get(DRIFT_STATUS, timeout=15.0)
    meta["name"] = "drift-legacy-params"
    if not isinstance(payload, dict):
        return None, meta
    bar = payload.get("statusBar") if isinstance(payload.get("statusBar"), dict) else {}
    status = {
        "ok": True,
        "level": (bar or {}).get("status") or payload.get("status") or "unknown",
        "message": (bar or {}).get("message") or payload.get("message") or "",
        "source": DRIFT_STATUS,
    }
    return status, meta


def fetch_drift() -> tuple[list[dict[str, Any]], dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    """Try official Drift Data API, then Velocity, then a clearly labeled cached sample."""
    sources: list[dict[str, Any]] = []
    extras: list[dict[str, Any]] = []

    payload, meta = http_get(DRIFT_CONTRACTS, timeout=12.0)
    sources.append({"name": "drift-contracts", **meta})
    if not meta["ok"]:
        for alt in DRIFT_CONTRACTS_ALTS:
            alt_payload, alt_meta = http_get(alt, timeout=8.0)
            sources.append({"name": "drift-contracts-alt", **alt_meta})
            if alt_meta["ok"]:
                payload, meta = alt_payload, alt_meta
                break

    legacy_status, legacy_meta = fetch_legacy_drift_status()
    sources.append(legacy_meta)

    if meta["ok"] and payload is not None:
        rows = parse_drift_contracts(payload)
        ok = any(r.get("ok") for r in rows)
        venue = {
            "id": "drift",
            "name": "Drift",
            "ok": ok,
            "data_mode": "live-official" if ok else "down",
            "source": "legacy-drift-data-api",
            "source_url": meta.get("url") or DRIFT_CONTRACTS,
            "docs": "https://data.api.drift.trade/contracts",
            "note": "Live official Drift Data API. No key required.",
            "error": None if ok else "Contracts payload was missing SOL, ETH, or BTC.",
            "legacy_status": legacy_status,
        }
        return rows, venue, sources, extras

    drift_error = meta.get("error")
    vel_payload, vel_meta = http_get(VELOCITY_MARKETS, timeout=20.0)
    sources.append({"name": "velocity-stats-markets", **vel_meta})
    if vel_meta["ok"] and vel_payload is not None:
        rows, extras = parse_velocity_markets(vel_payload)
        venue = {
            "id": "velocity",
            "name": "Velocity (rebuilt Drift)",
            "ok": any(r.get("ok") for r in rows),
            "data_mode": "live-fallback",
            "source": "velocity-data-api",
            "source_url": VELOCITY_MARKETS,
            "docs": "https://data.velocity.exchange/stats/markets",
            "note": (
                "Live official Velocity Data API, the rebuilt Drift venue. "
                "This is a fallback, not the legacy Drift Data API. "
                f"Legacy https://data.api.drift.trade/contracts failed: {drift_error}. "
                "Funding APR uses rate × 24 × 365 for comparison (Velocity docs use 365.25)."
            ),
            "error": drift_error,
            "legacy_status": legacy_status,
        }
        return rows, venue, sources, extras

    wrapper, fix_meta = load_velocity_fixture()
    sources.append({"name": "velocity-cached-sample", **fix_meta})
    if fix_meta["ok"] and wrapper is not None:
        rows, extras = parse_velocity_markets(wrapper.get("payload"))
        captured = wrapper.get("captured_at_ict") or "unknown time"
        venue = {
            "id": "velocity",
            "name": "Velocity (rebuilt Drift)",
            "ok": False,
            "data_mode": "cached-sample",
            "source": "cached-sample",
            "source_url": wrapper.get("source_url") or str(VELOCITY_FIXTURE),
            "docs": "https://data.velocity.exchange/stats/markets",
            "cached_at_ict": captured,
            "note": (
                f"CACHED SAMPLE — not live. Captured {captured} from the official Velocity Data API. "
                f"Legacy Drift Data API failed: {drift_error}. "
                f"Live Velocity endpoint failed: {vel_meta.get('error')}. "
                "Do not treat these marks or funding rates as current."
            ),
            "error": drift_error,
            "legacy_status": legacy_status,
        }
        return rows, venue, sources, extras

    empty = [
        {
            "asset": asset,
            "venue": "Drift",
            "venue_id": "drift",
            "mechanism": "funding",
            "ok": False,
            "error": drift_error,
        }
        for asset in CORE_ASSETS
    ]
    venue = {
        "id": "drift",
        "name": "Drift",
        "ok": False,
        "data_mode": "down",
        "source": "none",
        "source_url": DRIFT_CONTRACTS,
        "docs": "https://data.api.drift.trade/contracts",
        "note": (
            "Official public Data API. No key required. The rest of the desk still loads if this venue is down."
        ),
        "error": drift_error,
        "legacy_status": legacy_status,
    }
    return empty, venue, sources, extras


def fetch_jupiter() -> tuple[list[dict[str, Any]], dict[str, Any], list[dict[str, Any]]]:
    sources: list[dict[str, Any]] = []
    jlp, jlp_meta = http_get(f"{JUPITER_BASE}/jlp-info")
    sources.append({"name": "jupiter-jlp-info", **jlp_meta})

    custodies = {}
    if isinstance(jlp, dict):
        for c in jlp.get("custodies") or []:
            mint = c.get("mint")
            if mint:
                custodies[mint] = c

    rows: list[dict[str, Any]] = []
    for market in JUPITER_MARKETS:
        mint = market["mint"]
        stats, stats_meta = http_get(f"{JUPITER_BASE}/market-stats?mint={mint}")
        pool, pool_meta = http_get(f"{JUPITER_BASE}/pool-info?mint={mint}")
        sources.append({"name": f"jupiter-market-stats-{market['asset']}", **stats_meta})
        sources.append({"name": f"jupiter-pool-info-{market['asset']}", **pool_meta})

        price = fnum((stats or {}).get("price")) if stats else None
        custody = custodies.get(mint) or {}
        locked = fnum(custody.get("locked"))
        decimals = market["decimals"]
        long_oi = None
        if locked is not None and price is not None:
            long_oi = (locked / (10 ** decimals)) * price
        short_oi = fnum(custody.get("globalShortSizes"))
        if short_oi is not None:
            # Official JLP payload stores short size in 6-decimal USD units.
            short_oi = short_oi / 1e6

        long_borrow = fnum((pool or {}).get("longBorrowRatePercent")) if pool else None
        short_borrow = fnum((pool or {}).get("shortBorrowRatePercent")) if pool else None

        rows.append(
            {
                "asset": market["asset"],
                "venue": "Jupiter Perps",
                "venue_id": "jupiter",
                "mechanism": "hourly_borrow",
                "mark": usd(price, 4 if market["asset"] != "BTC" else 2),
                "change_24h_pct": usd(fnum((stats or {}).get("priceChange24H")) if stats else None, 2),
                "volume_24h_usd": usd(fnum((stats or {}).get("volume")) if stats else None, 0),
                "long_oi_usd": usd(long_oi, 0),
                "short_oi_usd": usd(short_oi, 0),
                "long_share_pct": long_share(long_oi, short_oi),
                "carry_long_hourly_pct": long_borrow,
                "carry_short_hourly_pct": short_borrow,
                "carry_long_apr_pct": annualize_hourly_percent(long_borrow),
                "carry_short_apr_pct": annualize_hourly_percent(short_borrow),
                "long_util_pct": fnum((pool or {}).get("longUtilizationPercent")) if pool else None,
                "short_util_pct": fnum((pool or {}).get("shortUtilizationPercent")) if pool else None,
                "available_long_usd": usd(fnum((pool or {}).get("longAvailableLiquidity")) if pool else None, 0),
                "available_short_usd": usd(fnum((pool or {}).get("shortAvailableLiquidity")) if pool else None, 0),
                "ok": bool(stats and pool),
            }
        )

    venue = {
        "id": "jupiter",
        "name": "Jupiter Perps",
        "ok": bool(jlp) and all(r["ok"] for r in rows),
        "data_mode": "live-official" if (bool(jlp) and all(r["ok"] for r in rows)) else "down",
        "source": "jupiter-perps-api",
        "source_url": JUPITER_BASE,
        "aum_usd": usd(fnum((jlp or {}).get("aumUsdFormatted")) if jlp else None, 0),
        "jlp_apr_pct": fnum((jlp or {}).get("jlpAprPct")) if jlp else None,
        "note": "Jupiter has no funding rate. Open positions pay an hourly borrow fee to the JLP pool.",
        "docs": "https://perps-api.jup.ag/v2/docs",
    }
    return rows, venue, sources


def build_compare(
    jup_rows: list[dict[str, Any]], funding_rows: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    funding_by = {r.get("asset"): r for r in funding_rows}
    out: list[dict[str, Any]] = []
    for row in jup_rows:
        other = funding_by.get(row.get("asset")) or {}
        out.append(
            {
                "asset": row.get("asset"),
                "jupiter_mark": row.get("mark"),
                "funding_mark": other.get("mark"),
                "jupiter_long_apr_pct": row.get("carry_long_apr_pct"),
                "jupiter_short_apr_pct": row.get("carry_short_apr_pct"),
                "funding_long_apr_pct": other.get("carry_long_apr_pct"),
                "funding_short_apr_pct": other.get("carry_short_apr_pct"),
                "funding_venue": other.get("venue"),
                "funding_ok": bool(other.get("ok")),
            }
        )
    return out


def build_alerts(
    jup_rows: list[dict[str, Any]], funding_rows: list[dict[str, Any]] | None = None
) -> list[dict[str, Any]]:
    """Heuristic alerts that a Telegram bot can later send. No secrets used."""
    alerts: list[dict[str, Any]] = []
    for row in jup_rows:
        if not row.get("ok"):
            continue
        asset = row["asset"]
        share = row.get("long_share_pct")
        if share is not None and share >= 75:
            alerts.append(
                {
                    "severity": "info",
                    "asset": asset,
                    "title": f"{asset} Jupiter book is crowded long",
                    "detail": f"Longs are {share}% of long+short OI.",
                }
            )
        elif share is not None and share <= 25:
            alerts.append(
                {
                    "severity": "info",
                    "asset": asset,
                    "title": f"{asset} Jupiter book is crowded short",
                    "detail": f"Longs are only {share}% of long+short OI.",
                }
            )
        short_util = row.get("short_util_pct")
        long_util = row.get("long_util_pct")
        if short_util is not None and short_util >= 70:
            alerts.append(
                {
                    "severity": "watch",
                    "asset": asset,
                    "title": f"{asset} short utilization is elevated",
                    "detail": f"Short utilization {short_util}% — borrow can jump if it stays this tight.",
                }
            )
        if long_util is not None and long_util >= 70:
            alerts.append(
                {
                    "severity": "watch",
                    "asset": asset,
                    "title": f"{asset} long utilization is elevated",
                    "detail": f"Long utilization {long_util}%.",
                }
            )
    for row in funding_rows or []:
        if not row.get("ok") or row.get("asset") not in CORE_ASSETS:
            continue
        share = row.get("long_share_pct")
        venue = row.get("venue") or "funding venue"
        if share is not None and share >= 75:
            alerts.append(
                {
                    "severity": "info",
                    "asset": row["asset"],
                    "title": f"{row['asset']} {venue} book is crowded long",
                    "detail": f"Longs are {share}% of long+short OI.",
                }
            )
        elif share is not None and share <= 25:
            alerts.append(
                {
                    "severity": "info",
                    "asset": row["asset"],
                    "title": f"{row['asset']} {venue} book is crowded short",
                    "detail": f"Longs are only {share}% of long+short OI.",
                }
            )
    if not alerts:
        alerts.append(
            {
                "severity": "ok",
                "asset": None,
                "title": "No carry or crowding alerts on this snapshot",
                "detail": "Rules are conservative on purpose. They will tighten once we have a short history.",
            }
        )
    return alerts


def assemble() -> dict[str, Any]:
    jup_rows, jup_venue, jup_sources = fetch_jupiter()
    drift_rows, drift_venue, drift_sources, drift_extras = fetch_drift()
    taken = now_ict()
    snapshot = {
        "name": "CrossTide",
        "fetched_at_ict": iso_ict(taken),
        "fetched_at_utc": taken.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
        "disclaimer": (
            "Read-only public data. Not financial advice. CrossTide does not place orders, "
            "promise returns, or ask for keys. Carry APR is a mechanical 24×365 conversion "
            "for comparison, not an expected yield. Jupiter borrow and Velocity/Drift funding "
            "are different mechanisms."
        ),
        "venues": [jup_venue, drift_venue],
        "jupiter_markets": jup_rows,
        "drift_markets": drift_rows,
        "velocity_extra_markets": drift_extras,
        "carry_compare": build_compare(jup_rows, drift_rows),
        "prediction_markets": {
            "status": "live",
            "source": "Jupiter Prediction API (api.jup.ag/prediction/v1), read-only",
            "note": (
                "Prediction-market odds live in the Odds x Perps view (web/odds.json, "
                "built by scripts/build_odds.mjs). Read-only; no orders."
            ),
        },
        "telegram": {
            "status": "sketched",
            "sends": False,
            "note": (
                "Command list only. Nothing is sent. A later bot will read TELEGRAM_BOT_TOKEN "
                "from a local gitignored .env. Never paste that token, a seed phrase, or a key in chat."
            ),
            "commands": TELEGRAM_COMMANDS,
        },
        "alerts": build_alerts(jup_rows, drift_rows if drift_venue.get("data_mode") != "cached-sample" else []),
        "sources": jup_sources + drift_sources,
    }
    return snapshot


def write_snapshot(snapshot: dict[str, Any]) -> list[Path]:
    written: list[Path] = []
    for path in (ROOT / "data" / "snapshot.json", ROOT / "web" / "snapshot.json"):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(snapshot, indent=2) + "\n")
        written.append(path)
    try:
        import history
        history.append_history(snapshot)
        written.append(history.write_series())
    except Exception as exc:  # history must never break the snapshot
        print(f"  history skipped: {exc}", file=sys.stderr)
    return written


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch a CrossTide market snapshot")
    parser.add_argument("--print", action="store_true", dest="dump", help="Print JSON to stdout")
    args = parser.parse_args()
    snapshot = assemble()
    paths = write_snapshot(snapshot)
    jup_ok = snapshot["venues"][0]["ok"]
    funding_venue = snapshot["venues"][1]
    mode = funding_venue.get("data_mode")
    print(f"CrossTide snapshot {snapshot['fetched_at_ict']}")
    print(f"  Jupiter: {'ok' if jup_ok else 'FAILED'}  Funding venue: {funding_venue.get('name')} ({mode})")
    if funding_venue.get("error") and mode != "live-official":
        print(f"  Legacy Drift error: {funding_venue.get('error')}")
    if funding_venue.get("data_mode") == "cached-sample":
        print(f"  WARNING: funding rows are a cached sample, not live ({funding_venue.get('cached_at_ict')})")
    if funding_venue.get("legacy_status") and funding_venue["legacy_status"].get("message"):
        print(f"  Legacy Drift status: {funding_venue['legacy_status']['message']}")
    for row in snapshot["jupiter_markets"]:
        print(
            f"  JUP {row['asset']}: mark={row.get('mark')}  "
            f"long_oi={row.get('long_oi_usd')}  short_oi={row.get('short_oi_usd')}  "
            f"borrow_L/S={row.get('carry_long_hourly_pct')}/{row.get('carry_short_hourly_pct')} %/h"
        )
    for row in snapshot["drift_markets"]:
        if not row.get("ok"):
            print(f"  FUND {row['asset']}: down ({row.get('error')})")
            continue
        print(
            f"  FUND {row['asset']}: mark={row.get('mark')}  "
            f"long_oi={row.get('long_oi_usd')}  short_oi={row.get('short_oi_usd')}  "
            f"funding_L/S={row.get('carry_long_hourly_pct')}/{row.get('carry_short_hourly_pct')} %/h"
        )
    print("  wrote " + ", ".join(str(p.relative_to(ROOT)) for p in paths))
    if args.dump:
        json.dump(snapshot, sys.stdout, indent=2)
        sys.stdout.write("\n")
    return 0 if jup_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
