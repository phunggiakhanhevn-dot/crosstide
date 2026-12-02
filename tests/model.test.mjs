// node --test tests/  — offline tests for the odds model (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const M = require("../web/model.js");
const close = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("normal CDF", () => { close(M.N(0), 0.5, 1e-7); close(M.N(1.96), 0.975, 1e-4); close(M.N(-1), 0.158655, 1e-5); });

test("pAbove matches Black-Scholes N(d2)", () => {
  // S=100 K=110 sigma=0.6 tau=0.25 -> d2 = (ln(100/110) - 0.045)/0.3 = -0.46770 -> 0.31999
  close(M.pAbove(100, 110, 0.6, 0.25), 0.31999, 2e-4);
  assert.equal(M.pAbove(100, 90, 0.6, 0), 1);
  assert.equal(M.pAbove(100, 110, 0.6, 0), 0);
});

test("range buckets sum to 1", () => {
  const edges = [null, 60, 70, 80, 90, null];
  let s = 0;
  for (let i = 0; i + 1 < edges.length; i++) s += M.pRange(72, edges[i], edges[i + 1], 0.6, 3 / 365);
  close(s, 1, 1e-9);
});

test("touch >= terminal, ~2x for driftless small-vol limit, 1 when already crossed", () => {
  const up = M.pTouch(100, 110, "up", 0.8, 7 / 365), term = M.pAbove(100, 110, 0.8, 7 / 365);
  assert.ok(up > term && up < 2.15 * term);
  const dn = M.pTouch(100, 90, "down", 0.8, 7 / 365), termDn = 1 - M.pAbove(100, 90, 0.8, 7 / 365);
  assert.ok(dn > termDn && dn < 2.15 * termDn);
  assert.equal(M.pTouch(100, 95, "up", 0.5, 0.1), 1);
  assert.equal(M.pTouch(100, 105, "down", 0.5, 0.1), 1);
});

test("touch matches a Monte Carlo estimate", () => {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const S = 100, H = 108, sigma = 0.7, tau = 10 / 365, steps = 400, paths = 4000, dt = tau / steps;
  let hit = 0;
  for (let p = 0; p < paths; p++) { let x = Math.log(S); for (let i = 0; i < steps; i++) { x += -0.5 * sigma * sigma * dt + sigma * Math.sqrt(dt) * gauss(); if (x >= Math.log(H)) { hit++; break; } } }
  const mc = hit / paths, an = M.pTouch(S, H, "up", sigma, tau);
  assert.ok(Math.abs(mc - an) < 0.035, `mc ${mc} vs analytic ${an}`); // discrete monitoring biases MC slightly low
});

test("classify and parse Jupiter Prediction titles", () => {
  const c = (t) => M.classifyEvent({ metadata: { title: t } });
  assert.deepEqual(c("Solana above ___ on December 5?"), { asset: "SOL", kind: "above" });
  assert.deepEqual(c("Bitcoin price on December 4?"), { asset: "BTC", kind: "range" });
  assert.deepEqual(c("What price will Ethereum hit in December?"), { asset: "ETH", kind: "touch" });
  assert.deepEqual(c("How high will Solana get in 2026?"), { asset: "SOL", kind: "touch", dir: "up" });
  assert.deepEqual(c("How low will Ethereum get in 2026?"), { asset: "ETH", kind: "touch", dir: "down" });
  assert.deepEqual(c("Price of Solana by end of 2026?"), { asset: "SOL", kind: "above" });
  assert.equal(c("Bitcoin Up or Down on December 2?"), null);
  assert.equal(c("What price will XRP hit in 2026?"), null);
  assert.deepEqual(M.parseMarket("touch", "↓ 1,500"), { strike: 1500, dir: "down" });
  assert.deepEqual(M.parseMarket("touch", "Above $150.00", "up"), { strike: 150, dir: "up" });
  assert.deepEqual(M.parseMarket("range", "58,000-60,000"), { lo: 58000, hi: 60000 });
  assert.deepEqual(M.parseMarket("range", "<30"), { lo: null, hi: 30 });
  assert.deepEqual(M.parseMarket("range", ">120"), { lo: 120, hi: null });
  assert.deepEqual(M.parseMarket("above", "$50 or above"), { strike: 50 });
});

test("quotes are micro-USD", () => {
  assert.deepEqual(M.quote({ buyYesPriceUsd: 720000, sellYesPriceUsd: 690000 }), { bid: 0.69, ask: 0.72, mid: 0.705, spread: 0.030000000000000027 });
  assert.equal(M.quote({ buyYesPriceUsd: 0, sellYesPriceUsd: 0 }), null);
});

test("implied vol recovers the sigma used to generate prices", () => {
  const S = 72, tau = 3 / 365, sigma = 0.55;
  const rows = [60, 65, 70, 75, 80, 85].map((k) => { const p = M.pAbove(S, k, sigma, tau); return { strike: k, mid: p, spread: 0.01 }; });
  const iv = M.impliedVol("above", rows, S, tau);
  close(iv.sigma, sigma, 0.002);
  close(M.impliedMedian(rows), S * Math.exp(-0.5 * sigma * sigma * tau), 0.6);
});

test("realized vol of a constant-return series is ~0", () => {
  assert.ok(M.realizedVol([1, 1.01, 1.0201, 1.030301], 365) < 1e-9);
  assert.equal(M.realizedVol([1, 2], 365), null);
});

test("fixture end-to-end: every analysed row is a probability and gaps are consistent", () => {
  const fx = JSON.parse(readFileSync(new URL("../data/fixtures/jup_prediction_sol.json", import.meta.url)));
  const out = M.buildOdds(fx.inputs, { now: Date.parse(fx.generated_at_utc), spot: fx.spot, vol: fx.vol });
  assert.ok(out.length >= 3);
  for (const e of out) for (const r of e.markets) {
    assert.ok(r.model >= 0 && r.model <= 1 && r.bid <= r.ask);
    close(r.gap, r.mid - r.model, 1e-12);
    if (r.model >= r.bid && r.model <= r.ask) assert.equal(r.outside_spread, 0);
  }
  const custom = M.buildOdds(fx.inputs, { now: Date.parse(fx.generated_at_utc), spot: fx.spot, vol: fx.vol, sigmaFn: () => 1.2 });
  assert.equal(custom[0].sigma_model, 1.2);
});
