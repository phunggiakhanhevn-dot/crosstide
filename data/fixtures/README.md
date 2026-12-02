# Fixtures

Jupiter payloads captured 2026-11-30 00:07 ICT from the official source `https://perps-api.jup.ag/v2`.

`velocity_markets.json` is an official Velocity Data API payload (`https://data.velocity.exchange/stats/markets`) captured later the same day. CrossTide uses it only when both the legacy Drift Data API and the live Velocity endpoint fail. The desk must label those rows as a cached sample, not live data.
