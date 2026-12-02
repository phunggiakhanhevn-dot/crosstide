#!/usr/bin/env node
// Pull live public data, run the odds model, write web/odds.json and append a summary line
// to data/odds_history.jsonl. Read-only: no keys, no wallet, no orders.
import { createRequire } from "node:module";
import { writeFileSync, appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const M = require(join(ROOT, "web/model.js"));
const S = require(join(ROOT, "web/sources.js"));

const out = await S.pullOdds(M);
out.mode = "snapshot";
writeFileSync(join(ROOT, "web/odds.json"), JSON.stringify(out));
mkdirSync(join(ROOT, "data"), { recursive: true });
const line = { t: out.generated_at_utc, assets: Object.fromEntries(Object.entries(out.assets).map(([a, v]) => [a, {
  spot: v.spot, realized30d: v.realized30d ?? null, dvol: v.dvol ?? null, odds_iv: v.odds_implied_vol_median ?? null, events: v.events,
}])) };
appendFileSync(join(ROOT, "data/odds_history.jsonl"), JSON.stringify(line) + "\n");
console.log(`odds: ${out.events.length} analysed of ${out.raw_event_count} raw events, ${out.top_gaps.length} gaps, ${out.errors.length} errors, ${out.fetch_ms} ms`);
for (const [a, v] of Object.entries(out.assets)) console.log(a, "spot", v.spot, "rv30", v.realized30d?.toFixed(3), "dvol", v.dvol ?? "-", "oddsIV", v.odds_implied_vol_median?.toFixed(3), "events", v.events);
if (out.errors.length) console.log("errors:", out.errors);
