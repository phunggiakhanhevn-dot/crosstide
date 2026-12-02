/*
 * CrossTide public data sources (read-only, keyless). Works in the browser and in Node >= 18.
 * - Jupiter Prediction API (Solana): crypto events from Polymarket and Kalshi books routed via Jupiter
 * - Jupiter Perps API (Solana): mark price used as spot S
 * - Coinbase Exchange public candles: 30d realized volatility
 * - Deribit public DVOL index (BTC, ETH): options-implied 30d volatility, for reference only
 */
(function (root) {
  "use strict";
  const JUP_PRED = "https://api.jup.ag/prediction/v1/events";
  const JUP_PERPS = "https://perps-api.jup.ag/v2/market-stats?mint=";
  const MINTS = {
    SOL: "So11111111111111111111111111111111111111112",
    ETH: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
    BTC: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh",
  };
  const CB = { SOL: "SOL-USD", ETH: "ETH-USD", BTC: "BTC-USD" };

  async function getJson(url, timeoutMs) {
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), timeoutMs || 20000) : null;
    try {
      const res = await fetch(url, { signal: ctl ? ctl.signal : undefined, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error("HTTP " + res.status + " " + url.split("?")[0]);
      return await res.json();
    } finally { if (t) clearTimeout(t); }
  }

  async function fetchPredictionEvents(opts) {
    const pageSize = 50, maxPages = (opts && opts.maxPages) || 8;
    const all = [], errors = [];
    for (const provider of ["polymarket", "kalshi"]) {
      for (let p = 0; p < maxPages; p++) {
        const url = `${JUP_PRED}?category=crypto&provider=${provider}&start=${p * pageSize}&end=${(p + 1) * pageSize}`;
        try {
          const d = await getJson(url);
          all.push(...(d.data || []));
          if (!d.pagination || !d.pagination.hasNext) break;
        } catch (e) { errors.push(String(e.message || e)); break; }
      }
    }
    const seen = new Set();
    return { events: all.filter((e) => (seen.has(e.eventId) ? false : seen.add(e.eventId))), errors };
  }

  async function fetchSpots() {
    const spot = {}, perp = {}, errors = [];
    await Promise.all(Object.entries(MINTS).map(async ([a, mint]) => {
      try {
        const d = await getJson(JUP_PERPS + mint);
        spot[a] = Number(d.price);
        perp[a] = { mark: Number(d.price), change_24h_pct: Number(d.priceChange24H), volume_24h_usd: Number(d.volume) };
      } catch (e) { errors.push(a + ": " + (e.message || e)); }
    }));
    return { spot, perp, errors };
  }

  async function fetchVols(M) {
    const vol = {}, errors = [];
    await Promise.all(Object.entries(CB).map(async ([a, prod]) => {
      vol[a] = vol[a] || {};
      try {
        const c = await getJson(`https://api.exchange.coinbase.com/products/${prod}/candles?granularity=86400`);
        const closes = c.slice(0, 31).map((r) => r[4]).reverse(); // oldest -> newest
        vol[a].realized30d = M.realizedVol(closes, 365);
        vol[a].realized_source = "Coinbase " + prod + " daily closes, 30 log returns, x sqrt(365)";
      } catch (e) { errors.push("vol " + a + ": " + (e.message || e)); }
    }));
    const now = Date.now();
    await Promise.all(["BTC", "ETH"].map(async (a) => {
      try {
        const d = await getJson(`https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=${a}&resolution=3600&start_timestamp=${now - 6 * 3600e3}&end_timestamp=${now}`);
        const rows = (d.result && d.result.data) || [];
        if (rows.length) vol[a].dvol = rows[rows.length - 1][4] / 100;
      } catch (e) { errors.push("dvol " + a + ": " + (e.message || e)); }
    }));
    return { vol, errors };
  }

  function compactInputs(events, analysed) {
    const keep = new Set(analysed.map((e) => e.event_id));
    return events.filter((e) => keep.has(e.eventId)).map((e) => ({
      eventId: e.eventId, isActive: e.isActive, volumeUsd: e.volumeUsd, volume24hr: e.volume24hr,
      metadata: { title: e.metadata.title, closeTime: e.metadata.closeTime, series: e.metadata.series },
      markets: (e.markets || []).filter((m) => m.status === "open").map((m) => ({
        marketId: m.marketId, provider: m.provider, status: m.status, title: m.title, closeTime: m.closeTime,
        pricing: { buyYesPriceUsd: m.pricing.buyYesPriceUsd, sellYesPriceUsd: m.pricing.sellYesPriceUsd, volume: m.pricing.volume },
      })),
    }));
  }

  // One full live pull + analysis. Returns the same shape as web/odds.json.
  async function pullOdds(M) {
    const t0 = Date.now();
    const [ev, sp, vo] = await Promise.all([fetchPredictionEvents(), fetchSpots(), fetchVols(M)]);
    const now = Date.now();
    const analysed = M.buildOdds(ev.events, { now, spot: sp.spot, vol: vo.vol });
    const assets = {};
    for (const a of ["SOL", "ETH", "BTC"]) {
      const evs = analysed.filter((e) => e.asset === a);
      const ivs = evs.filter((e) => e.implied_vol != null && e.days_left <= 45).map((e) => e.implied_vol);
      assets[a] = Object.assign({ spot: sp.spot[a] || null }, sp.perp[a] || {}, vo.vol[a] || {}, {
        events: evs.length,
        odds_implied_vol_median: ivs.length ? ivs.slice().sort((x, y) => x - y)[Math.floor(ivs.length / 2)] : null,
        odds_implied_vol_n: ivs.length,
      });
    }
    return {
      generated_at_utc: new Date(now).toISOString(),
      fetch_ms: now - t0,
      mode: "live",
      raw_event_count: ev.events.length,
      assets,
      events: analysed,
      // Compact copy of the raw quotes so the browser can re-run the model with another sigma.
      inputs: compactInputs(ev.events, analysed),
      spot: sp.spot,
      vol: vo.vol,
      top_gaps: M.topGaps(analysed, 12),
      errors: [].concat(ev.errors, sp.errors, vo.errors),
      sources: {
        prediction: JUP_PRED + " (category=crypto, provider=polymarket|kalshi)",
        spot: "https://perps-api.jup.ag/v2/market-stats (Jupiter Perps mark)",
        realized_vol: "https://api.exchange.coinbase.com/products/<PAIR>/candles?granularity=86400",
        dvol: "https://www.deribit.com/api/v2/public/get_volatility_index_data (BTC, ETH)",
      },
    };
  }

  const S = { fetchPredictionEvents, fetchSpots, fetchVols, pullOdds, MINTS };
  if (typeof module !== "undefined" && module.exports) module.exports = S; else root.CTSources = S;
})(typeof window !== "undefined" ? window : globalThis);
