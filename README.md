# CrossTide — prediction odds × perps, on Solana

**Live app:** https://crosstide.surge.sh · **Read-only.** No wallet, no keys, no orders.

Crypto prediction markets on Solana (Jupiter Prediction routes Polymarket and Kalshi books) list dozens of ladders every day: *"SOL above $75 on Dec 5?"*, *"SOL price bucket on Dec 6?"*, *"What price will BTC hit this week?"*. Each strike is a binary option. The perp market already prices the same underlying. **CrossTide asks one question per strike: is this price consistent with the perp market?**

It takes the **Jupiter Perps mark** as spot, a volatility (30-day realized, Deribit DVOL, a per-event fitted σ, or your own slider), prices every open crypto strike with a closed-form lognormal model, and shows:

- **Odds-implied volatility** for SOL, ETH and BTC: the σ that best fits each prediction ladder, plotted as a term structure against realized vol and options-implied DVOL.
- **Odds-implied median vs perp mark**: where the "above ___" ladder crosses 50%, compared to the Jupiter Perps mark.
- **Disagreements**: strikes where the model probability is *outside* the live bid/ask (not just different from the mid), ranked, filtered for spread.
- **Ladder charts** per event: bid–ask bars, mid, the model curve, the perp mark, and the implied median; plus the full strike table with a link to trade it on Jupiter.
- **Perp carry desk** (the existing part of the project): Jupiter Perps hourly borrow, open interest, long/short crowding and utilization, a Velocity (rebuilt Drift) funding comparison, history sparklines and dry-run alerts.

Who it is for: a trader who uses Jupiter Perps and wants to know whether a prediction-market strike is rich or cheap relative to what perps and vol imply, and a prediction-market trader who wants a fair-value reference before buying a strike. It is a reference tool, not a signal service.

![Odds × Perps overview](docs/screenshots/01-odds-overview.png)

| Odds-implied vol term structure | Where odds and the model disagree |
|---|---|
| ![term structure](docs/screenshots/02-odds-implied-vol.png) | ![disagreements](docs/screenshots/03-disagreements.png) |
| **Above-strike ladder vs model** | **Touch ("what price will it hit") ladder** |
| ![ladder](docs/screenshots/04-ladder-above.png) | ![touch](docs/screenshots/05-ladder-touch.png) |
| **Price-bucket event** | **Perp carry desk** |
| ![range](docs/screenshots/06-ladder-range.png) | ![perps](docs/screenshots/07-perp-carry-desk.png) |

Dark mode and a mobile layout are included (`docs/screenshots/08-dark.png`, `09-mobile.png`).

## What a snapshot showed (2 Dec 2026, 22:18 ICT)

Numbers from `web/odds.json` at that time; the live app recomputes them. 58 crypto events analysed out of 411 listed on Jupiter Prediction (Polymarket: 21 above-ladders, 19 price-bucket events, 12 touch events; Kalshi: 4 touch, 2 above).

| Asset | Jupiter Perps mark | Odds-implied vol (median, events ≤45d) | Realized vol 30d | Deribit DVOL |
|---|---|---|---|---|
| SOL | 71.86 | 59.5% (15 events) | 62.8% | n/a |
| ETH | 1,662.73 | 56.6% (16 events) | 64.7% | 60.1% |
| BTC | 59,338.99 | 46.9% (17 events) | 52.8% | 49.9% |

In that snapshot the volatility the prediction ladders imply sat a few points below both realized vol and DVOL for every asset, and the largest disagreements were "what price will it hit" (touch) strikes priced *below* the lognormal touch probability. That is an observation from one day of data, not a claim that it persists.

## Why it belongs on Solana

- The prediction-market data is the **Jupiter Prediction API** (`api.jup.ag/prediction/v1`), the Solana venue where these Polymarket and Kalshi markets are traded; every event links to its `jup.ag/prediction/<eventId>` page.
- Spot is the **Jupiter Perps** mark (`perps-api.jup.ag/v2`), so the comparison is "Solana perps vs Solana prediction markets".
- The carry desk reads Jupiter Perps and Velocity (the rebuilt Drift venue).

## How the model works

S = Jupiter Perps mark, σ = chosen volatility, τ = years to each market's close (the market's own `closeTime`).

- **Above K at close:** P = N(d₂), d₂ = (ln(S/K) − σ²τ/2) / (σ√τ).
- **Bucket [lo, hi):** N(d₂(lo)) − N(d₂(hi)); open-ended buckets (`<30`, `>120`) use one side.
- **Touch H before close:** exact first-passage probability of a lognormal path (reflection principle with log-drift −σ²/2). Already-crossed barriers return 1.
- **Fitted σ per event:** least-squares fit of the model to liquid strikes only (spread ≤ 6 pts, mid between 3% and 97%), grid 5%–400% then refined. Events with fewer than two liquid strikes get no fit.
- **Disagreement:** distance from the model probability to the nearest side of the bid/ask; 0 when the model is inside the spread.
- Quotes: Jupiter returns `buyYesPriceUsd` / `sellYesPriceUsd` in micro-USD per $1 contract; ask = buy, bid = sell, mid = average.

**Caveats (also shown in the app).** Polymarket crypto ladders resolve on Binance spot 1-minute candles and Kalshi on CF Benchmarks indices, while the model uses the Jupiter Perps mark, so a small basis exists. Real returns have jumps, skew and fat tails, so far strikes usually trade richer than a lognormal says. The volume figure is the one the Jupiter API reports. Nothing here is advice; CrossTide never trades.

## Architecture

```
public, keyless APIs                         shared code (browser + Node)        outputs
--------------------                         ----------------------------        -------
Jupiter Prediction  /prediction/v1/events -> web/sources.js  (fetch + paginate) -> web/odds.json (snapshot)
Jupiter Perps       /v2/market-stats      ->        |                              in-browser "Pull live"
Coinbase candles    (30d realized vol)    -> web/model.js    (pricing, fits,     -> Odds × Perps view
Deribit DVOL        (BTC, ETH)            ->                  gaps; pure, tested)    (web/odds.js, SVG charts)

Jupiter Perps  /v2 (pool, OI, borrow)     -> scripts/fetch_snapshot.py (Python) -> web/snapshot.json, history.json
Velocity / Drift data API (fallback chain)                                       -> Perp carry desk (web/app.js)

GitHub Actions (every 30 min): run both fetchers -> redeploy static site to Surge
```

- Static site, no backend, no database. The browser can pull everything live itself (all four odds sources allow CORS); the page does this automatically when the baked snapshot is older than 20 minutes, or with the **Pull live from Jupiter** button.
- `web/model.js` has no network code and is used unchanged by the browser and by `scripts/build_odds.mjs`.

## Run it

Requirements: Python 3.10+ and Node 18+. No API keys.

```bash
git clone https://github.com/phunggiakhanhevn-dot/crosstide && cd crosstide
python3 scripts/fetch_snapshot.py     # perps snapshot -> web/snapshot.json, web/history.json
node scripts/build_odds.mjs           # odds snapshot  -> web/odds.json
python3 scripts/serve.py              # http://127.0.0.1:4173/
```

Tests (offline, fixtures in `data/fixtures/`):

```bash
node --test tests/*.test.mjs              # odds model: N(d2), buckets sum to 1, touch vs Monte Carlo, parsers, implied-vol recovery
python3 -m unittest discover -s tests     # perps: Jupiter OI math, Velocity/Drift parsers, history, trend alerts
```

## What was built when (honest changelog)

The hackathon launched **1 Dec 2026 20:30 ICT** (13:30 UTC). Part of the perp desk existed before that; it is listed here so judges can score only the new work. Times are ICT (UTC+7).

**Before launch — 30 Nov 2026 (pre-existing scaffold):**
- Jupiter Perps fetcher and OI/borrow math (`scripts/fetch_snapshot.py`), Drift Data API attempt with a Velocity live fallback and a labelled cached sample, the first version of the perp carry desk (`web/app.js`, `index.html`, `styles.css`), Telegram command sketch (`docs/telegram-commands.md`), parser/math unit tests.

**During the hackathon (after 1 Dec 20:30 ICT):**
- 1 Dec ~21:07 — local snapshot history (`scripts/history.py`, `web/history.json`) and SVG sparklines in the desk; `tests/test_history.py`.
- 2 Dec ~21:10 — trend alerts versus the previous snapshot (`scripts/trend_alerts.py`), wired into the dry-run alerts; `tests/test_trend_alerts.py`.
- 2 Dec ~22:00 onward — **the whole Odds × Perps product**:
  - `web/model.js`: lognormal above / bucket / touch pricing, per-event volatility fit, implied median, realized vol, disagreement ranking.
  - `web/sources.js` + `scripts/build_odds.mjs`: Jupiter Prediction (Polymarket + Kalshi) pagination and classification, Jupiter Perps spot, Coinbase realized vol, Deribit DVOL.
  - `web/odds.js` + new view in `index.html`/`styles.css`: asset and σ controls, KPI row, odds-implied vol term structure, disagreement table, per-event ladder charts (above, bucket, touch) with full strike tables and Jupiter links, in-browser live pull, auto-refresh of stale snapshots, tabs, dark/mobile layouts.
  - `tests/model.test.mjs` (10 tests incl. a Monte Carlo check of the touch formula) and the `data/fixtures/jup_prediction_sol.json` fixture.
  - Public deployment (Surge), GitHub Actions test + 30-minute refresh/deploy, this README and screenshots, demo video.

The git history of this repository starts on 2 Dec 2026, when it was first published, so it does not show the 30 Nov scaffold as separate commits; the list above is the record.

## Limits and what is not here

- Not a trading bot, not a signal service, no wallet connection, no transaction signing.
- Only SOL, ETH and BTC (the assets with a Jupiter Perps mark). Other crypto events are listed by Jupiter but skipped.
- One volatility per event (no skew or jump model yet). A skew-aware fit and an alert feed for large disagreements are the natural next steps.
- The PREDICT pm-AMM sponsor bounty is not entered: it judges real on-chain traction, which a read-only tool cannot generate.

## Data sources

Jupiter Prediction API · Jupiter Perps API · Coinbase Exchange public candles · Deribit public API (DVOL) · Velocity Data API · Drift Data API / status file. All public and unauthenticated; please respect their rate limits.

## License

MIT, see `LICENSE`. Open-source components: none beyond the platform (no npm runtime dependencies; Google Fonts Inter for typography).
