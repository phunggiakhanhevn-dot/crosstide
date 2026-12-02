/*
 * CrossTide odds model — pure functions, no network, no keys.
 * Shared by the browser (window.CTModel) and Node (require / createRequire).
 *
 * Model: driftless-in-price lognormal (GBM with log drift -sigma^2/2).
 *   above  P(S_T > K)            = N(d2),  d2 = (ln(S/K) - sigma^2 tau / 2) / (sigma sqrt(tau))
 *   range  P(lo <= S_T < hi)     = N(d2(lo)) - N(d2(hi))
 *   touch  P(max/min crosses H)  = reflection principle with drift (exact for GBM)
 * This is a reference curve, not a forecast and not trading advice.
 */
(function (root) {
  "use strict";
  const YEAR_MS = 365 * 24 * 3600 * 1000;
  const ASSETS = { bitcoin: "BTC", ethereum: "ETH", solana: "SOL" };

  // Abramowitz-Stegun 7.1.26 erf; |error| < 1.5e-7.
  function erf(x) {
    const s = x < 0 ? -1 : 1; x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  const N = (x) => 0.5 * (1 + erf(x / Math.SQRT2));

  function pAbove(S, K, sigma, tau) {
    if (!(S > 0 && K > 0)) return null;
    if (tau <= 0 || sigma <= 0) return S > K ? 1 : 0;
    const v = sigma * Math.sqrt(tau);
    return N((Math.log(S / K) - 0.5 * sigma * sigma * tau) / v);
  }
  function pRange(S, lo, hi, sigma, tau) {
    const a = lo == null ? 1 : pAbove(S, lo, sigma, tau);
    const b = hi == null ? 0 : pAbove(S, hi, sigma, tau);
    if (a == null || b == null) return null;
    return Math.max(0, a - b);
  }
  // P(path touches barrier H before tau). dir "up": max >= H, "down": min <= H.
  function pTouch(S, H, dir, sigma, tau) {
    if (!(S > 0 && H > 0)) return null;
    if (dir === "up" && S >= H) return 1;
    if (dir === "down" && S <= H) return 1;
    if (tau <= 0 || sigma <= 0) return 0;
    const mu = -0.5 * sigma * sigma;
    const v = sigma * Math.sqrt(tau);
    const b = Math.log(H / S);
    const k = Math.exp((2 * mu * b) / (sigma * sigma));
    if (dir === "up") return Math.min(1, N((-b + mu * tau) / v) + k * N((-b - mu * tau) / v));
    return Math.min(1, N((b - mu * tau) / v) + k * N((b + mu * tau) / v));
  }

  function num(s) {
    if (s == null) return null;
    const m = String(s).replace(/,/g, "").match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : null;
  }
  function assetOf(title) {
    const t = String(title || "").toLowerCase();
    for (const k of Object.keys(ASSETS)) if (t.includes(k)) return ASSETS[k];
    return null;
  }

  // Classify a Jupiter Prediction event into above | range | touch, or null (skipped).
  function classifyEvent(ev) {
    const title = (ev.metadata && ev.metadata.title) || "";
    const asset = assetOf(title);
    if (!asset) return null;
    const t = title.toLowerCase();
    if (/up or down/.test(t)) return null;
    if (/ above ___ on /.test(t) || /price of .* by end of/.test(t) || /end \d{4} over/.test(t)) return { asset, kind: "above" };
    if (/ price on /.test(t)) return { asset, kind: "range" };
    if (/what price will .* hit/.test(t)) return { asset, kind: "touch" };
    if (/how high will/.test(t)) return { asset, kind: "touch", dir: "up" };
    if (/how low will/.test(t)) return { asset, kind: "touch", dir: "down" };
    return null;
  }

  // Parse one outcome label into strike info for the event kind.
  function parseMarket(kind, label, evDir) {
    const raw = String(label || "").trim();
    if (kind === "above") { const k = num(raw); return k ? { strike: k } : null; }
    if (kind === "touch") {
      let dir = evDir || null;
      if (raw.includes("↑") || /^above/i.test(raw)) dir = "up";
      if (raw.includes("↓") || /^below/i.test(raw)) dir = "down";
      const k = num(raw.replace(/[↑↓]/g, ""));
      return k && dir ? { strike: k, dir } : null;
    }
    if (kind === "range") {
      const s = raw.replace(/[$,\s]/g, "");
      let m;
      if ((m = s.match(/^<(\d+(\.\d+)?)$/))) return { lo: null, hi: Number(m[1]) };
      if ((m = s.match(/^>(\d+(\.\d+)?)$/))) return { lo: Number(m[1]), hi: null };
      if ((m = s.match(/^(\d+(\.\d+)?)-(\d+(\.\d+)?)$/))) return { lo: Number(m[1]), hi: Number(m[3]) };
      return null;
    }
    return null;
  }

  function quote(pricing) {
    if (!pricing) return null;
    const ask = pricing.buyYesPriceUsd != null ? pricing.buyYesPriceUsd / 1e6 : null;
    const bid = pricing.sellYesPriceUsd != null ? pricing.sellYesPriceUsd / 1e6 : null;
    if (ask == null || bid == null || ask <= 0) return null;
    return { bid, ask, mid: (bid + ask) / 2, spread: ask - bid };
  }

  function modelP(kind, m, S, sigma, tau) {
    if (kind === "above") return pAbove(S, m.strike, sigma, tau);
    if (kind === "range") return pRange(S, m.lo, m.hi, sigma, tau);
    if (kind === "touch") return pTouch(S, m.strike, m.dir, sigma, tau);
    return null;
  }

  // Least-squares sigma that best matches liquid mids (grid 5%..400%, then refine).
  function impliedVol(kind, rows, S, tau) {
    const use = rows.filter((r) => r.spread <= 0.06 && r.mid >= 0.03 && r.mid <= 0.97);
    if (use.length < 2 || tau <= 0) return null;
    const err = (sg) => use.reduce((a, r) => { const p = modelP(kind, r, S, sg, tau); return a + (p - r.mid) * (p - r.mid); }, 0);
    let best = 0.05, be = Infinity;
    for (let sg = 0.05; sg <= 4.0001; sg += 0.01) { const e = err(sg); if (e < be) { be = e; best = sg; } }
    for (let sg = best - 0.01; sg <= best + 0.01; sg += 0.0005) { const e = err(sg); if (e < be) { be = e; best = sg; } }
    if (best <= 0.051 || best >= 3.99) return null;
    return { sigma: best, rmse: Math.sqrt(be / use.length), n: use.length };
  }

  // Strike where the "above" ladder crosses 50% (linear interpolation on mids).
  function impliedMedian(rows) {
    const r = rows.filter((x) => x.strike != null).slice().sort((a, b) => a.strike - b.strike);
    for (let i = 0; i + 1 < r.length; i++) {
      const a = r[i], b = r[i + 1];
      if (a.mid >= 0.5 && b.mid <= 0.5 && a.mid !== b.mid) return a.strike + ((a.mid - 0.5) / (a.mid - b.mid)) * (b.strike - a.strike);
    }
    return null;
  }

  /*
   * events: raw Jupiter Prediction events. ctx: { now(ms), spot:{SOL,..}, vol:{SOL:{realized30d, dvol}} }
   * Returns analysed events, each market with bid/ask/mid, model probability and "gap outside spread".
   */
  function buildOdds(events, ctx) {
    const out = [];
    for (const ev of events || []) {
      if (!ev || ev.isActive === false) continue;
      const c = classifyEvent(ev);
      if (!c) continue;
      const S = ctx.spot[c.asset];
      const volInfo = ctx.vol[c.asset] || {};
      const sigma = ctx.sigmaFn ? ctx.sigmaFn(c.asset, volInfo, ev) : volInfo.realized30d;
      if (!(S > 0) || !(sigma > 0)) continue;
      const rows = [];
      let closeMs = null;
      for (const m of ev.markets || []) {
        if (m.status !== "open") continue;
        const p = parseMarket(c.kind, m.title, c.dir);
        const q = quote(m.pricing);
        if (!p || !q) continue;
        const cm = (m.closeTime ? m.closeTime * 1000 : Date.parse(ev.metadata.closeTime));
        if (!(cm > ctx.now)) continue;
        closeMs = closeMs == null ? cm : Math.max(closeMs, cm);
        const tau = (cm - ctx.now) / YEAR_MS;
        const model = modelP(c.kind, p, S, sigma, tau);
        if (model == null) continue;
        const gap = q.mid - model;
        const outside = model < q.bid ? q.bid - model : model > q.ask ? model - q.ask : 0;
        rows.push(Object.assign({ label: m.title, market_id: m.marketId, provider: m.provider, volume: m.pricing.volume || 0, tau }, p, q, {
          model, gap, outside_spread: outside,
        }));
      }
      if (!rows.length || closeMs == null) continue;
      const tau = (closeMs - ctx.now) / YEAR_MS;
      if (c.kind === "above" || c.kind === "touch") rows.sort((a, b) => (a.strike - b.strike) || String(a.dir).localeCompare(String(b.dir)));
      if (c.kind === "range") rows.sort((a, b) => (a.lo == null ? -1 : a.lo) - (b.lo == null ? -1 : b.lo));
      const iv = impliedVol(c.kind, rows, S, tau);
      const provider = (rows[0] && rows[0].provider) || (ev.metadata && ev.metadata.series) || "";
      out.push({
        event_id: ev.eventId,
        title: ev.metadata.title,
        asset: c.asset,
        kind: c.kind,
        provider,
        close_utc: new Date(closeMs).toISOString(),
        days_left: (closeMs - ctx.now) / 86400000,
        volume_usd: ev.volumeUsd != null ? Number(ev.volumeUsd) / 1e6 : null,
        volume_24h_usd: ev.volume24hr != null ? Number(ev.volume24hr) / 1e6 : null,
        jupiter_url: "https://jup.ag/prediction/" + encodeURIComponent(ev.eventId),
        spot: S,
        sigma_model: sigma,
        implied_vol: iv ? iv.sigma : null,
        implied_vol_rmse: iv ? iv.rmse : null,
        implied_median: c.kind === "above" ? impliedMedian(rows) : null,
        max_outside_spread: rows.reduce((a, r) => Math.max(a, r.outside_spread), 0),
        markets: rows,
      });
    }
    out.sort((a, b) => a.asset.localeCompare(b.asset) || a.days_left - b.days_left);
    return out;
  }

  function realizedVol(closes, periodsPerYear) {
    const c = (closes || []).filter((x) => x > 0);
    if (c.length < 3) return null;
    const r = [];
    for (let i = 1; i < c.length; i++) r.push(Math.log(c[i] / c[i - 1]));
    const m = r.reduce((a, b) => a + b, 0) / r.length;
    const v = r.reduce((a, b) => a + (b - m) * (b - m), 0) / (r.length - 1);
    return Math.sqrt(v * periodsPerYear);
  }

  // Top disagreements across all events: model outside the bid/ask, with liquidity filters.
  function topGaps(analysed, limit) {
    const rows = [];
    for (const e of analysed) for (const m of e.markets) {
      if (m.outside_spread <= 0 || m.spread > 0.08) continue;
      rows.push({ event_id: e.event_id, title: e.title, asset: e.asset, kind: e.kind, label: m.label, mid: m.mid, bid: m.bid, ask: m.ask, model: m.model, gap: m.gap, outside_spread: m.outside_spread, days_left: e.days_left, jupiter_url: e.jupiter_url });
    }
    rows.sort((a, b) => b.outside_spread - a.outside_spread);
    return rows.slice(0, limit || 10);
  }

  const M = { N, modelP, pAbove, pRange, pTouch, classifyEvent, parseMarket, quote, impliedVol, impliedMedian, buildOdds, realizedVol, topGaps, YEAR_MS };
  if (typeof module !== "undefined" && module.exports) module.exports = M; else root.CTModel = M;
})(typeof window !== "undefined" ? window : globalThis);
