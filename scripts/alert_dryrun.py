#!/usr/bin/env python3
"""Print the alerts a Telegram bot would send. Does not send anything."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from history import load_points  # noqa: E402
from trend_alerts import trend_alerts  # noqa: E402


def main() -> int:
    path = ROOT / "data" / "snapshot.json"
    if not path.exists():
        print("No data/snapshot.json — run scripts/fetch_snapshot.py first.")
        return 1
    snap = json.loads(path.read_text())
    print(f"CrossTide dry-run alerts @ {snap.get('fetched_at_ict')}")
    print("Nothing is sent. A later bot will use a local TELEGRAM_BOT_TOKEN env var, never a key in chat.")
    for alert in (snap.get("alerts") or []) + trend_alerts(load_points()):
        print(f"[{alert.get('severity')}] {alert.get('title')}")
        print(f"    {alert.get('detail')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
