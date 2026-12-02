/* CrossTide — Odds × Perps view. Read-only. Uses window.CTModel and window.CTSources. */
(function () {
  "use strict";
  const M = window.CTModel, SRC = window.CTSources;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const p100 = (x, d = 1) => (x == null || isNaN(x) ? "—" : (x * 100).toFixed(d) + "%");
  const pp = (x) => (x == null || isNaN(x) ? "—" : (x > 0 ? "+" : "") + (x * 100).toFixed(1) + " pts");
  const usd = (n) => {
    if (n == null || isNaN(n)) return "—";
    const a = Math.abs(n);
    if (a >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
    if (a >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
    return "$" + n.toFixed(0);
  };
  const px = (n) => (n == null || isNaN(n) ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : 2 }));
  const KIND = { above: "Above strike at close", range: "Price bucket at close", touch: "Touches level before close" };
  const KIND_SHORT = { above: "Above", range: "Range", touch: "Touch" };
  const ICT = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Saigon", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " ICT";
  const left = (d) => (d < 1 ? Math.max(1, Math.round(d * 24)) + "h" : d.toFixed(d < 10 ? 1 : 0) + "d");

  const st = { data: null, perps: null, asset: "SOL", sigma: "realized", custom: null, kind: "all", open: new Set(), analysed: [], live: false };

  function sigmaFn() {
    if (st.sigma === "dvol") return (a, v) => v.dvol || v.realized30d;
    if (st.sigma === "custom") return (a, v) => (a === st.asset && st.custom ? st.custom : v.realized30d);
    if (st.sigma === "implied") {
      const base = M.buildOdds(st.data.inputs, ctx());
      const iv = Object.fromEntries(base.map((e) => [e.event_id, e.implied_vol]));
      return (a, v, ev) => iv[ev.eventId] || v.realized30d;
    }
    return (a, v) => v.realized30d;
  }
  function ctx(fn) {
    return { now: Date.parse(st.data.generated_at_utc), spot: st.data.spot, vol: st.data.vol, sigmaFn: fn };
  }
  function recompute() {
    st.analysed = M.buildOdds(st.data.inputs, ctx(sigmaFn()));
    // implied vols always come from the market fit, independent of the chosen sigma
    const base = M.buildOdds(st.data.inputs, ctx());
    const iv = Object.fromEntries(base.map((e) => [e.event_id, e]));
    for (const e of st.analysed) { e.implied_vol = iv[e.event_id] ? iv[e.event_id].implied_vol : null; }
  }

  function perpRow(a) {
    const s = st.perps;
    if (!s) return null;
    return (s.jupiter_markets || []).find((r) => r.asset === a) || null;
  }

  function renderSummary() {
    const a = st.asset, info = st.data.assets[a] || {}, v = st.data.vol[a] || {};
    const jr = perpRow(a);
    const evs = st.analysed.filter((e) => e.asset === a);
    const near = evs.filter((e) => e.kind === "above" && e.implied_median != null && e.days_left >= 0.5).sort((x, y) => x.days_left - y.days_left)[0];
    const sigmaUsed = st.sigma === "dvol" ? (v.dvol || v.realized30d) : st.sigma === "custom" && st.custom ? st.custom : v.realized30d;
    const cards = [
      ["Jupiter Perps mark", px(info.spot), info.change_24h_pct != null ? `<span class="${info.change_24h_pct >= 0 ? "pos" : "neg"}">${info.change_24h_pct >= 0 ? "+" : ""}${info.change_24h_pct.toFixed(2)}% 24h</span>` : "Spot S for the model"],
      ["Odds-implied vol", p100(info.odds_implied_vol_median), `median of ${info.odds_implied_vol_n || 0} event fits ≤45d`],
      ["Realized vol 30d", p100(v.realized30d), "Coinbase daily closes"],
      ["Deribit DVOL", v.dvol ? p100(v.dvol) : "n/a", v.dvol ? "options-implied 30d" : "no DVOL index for " + a],
      ["Odds median vs mark", near ? px(near.implied_median) : "—", near ? `${((near.implied_median / info.spot - 1) * 100).toFixed(2)}% vs mark · ${left(near.days_left)}` : "needs an 'above' ladder"],
      ["Perp crowding", jr && jr.long_share_pct != null ? jr.long_share_pct + "% long" : "—", jr ? `borrow APR L ${jr.carry_long_apr_pct}% · S ${jr.carry_short_apr_pct}%` : "Jupiter Perps snapshot"],
    ];
    $("oddsKpis").innerHTML = cards.map(([l, v2, s]) => `<article class="kpi"><span>${esc(l)}</span><b class="num">${v2}</b><small>${s}</small></article>`).join("");
    $("sigmaNow").textContent = `Model σ for ${a}: ${p100(sigmaUsed)}${st.sigma === "implied" ? " (each event uses its own fitted σ)" : ""}`;
    const sl = $("sigmaSlider");
    if (st.sigma !== "custom") sl.value = Math.round((v.realized30d || 0.6) * 100);
    $("sigmaVal").textContent = sl.value + "%";
  }

  function termChart() {
    const a = st.asset, v = st.data.vol[a] || {};
    const pts = st.analysed.filter((e) => e.asset === a && e.implied_vol != null && e.days_left > 0.25);
    const W = 760, H = 220, L = 46, R = 14, T = 14, B = 30;
    const xs = (d) => L + (Math.sqrt(d) / Math.sqrt(32)) * (W - L - R);
    const vals = pts.map((p) => p.implied_vol).concat([v.realized30d, v.dvol].filter(Boolean));
    const hi = Math.min(2, Math.max(0.8, ...vals) * 1.1), lo = Math.max(0, Math.min(...vals, 0.3) * 0.8);
    const ys = (s) => T + (1 - (s - lo) / (hi - lo)) * (H - T - B);
    let g = "";
    for (let s = Math.ceil(lo * 10) / 10; s <= hi; s += 0.1) g += `<line x1="${L}" x2="${W - R}" y1="${ys(s)}" y2="${ys(s)}" class="grid"/><text x="${L - 6}" y="${ys(s) + 4}" class="ax" text-anchor="end">${Math.round(s * 100)}%</text>`;
    for (const d of [1, 2, 4, 7, 14, 30]) g += `<line x1="${xs(d)}" x2="${xs(d)}" y1="${T}" y2="${H - B}" class="grid"/><text x="${xs(d)}" y="${H - B + 16}" class="ax" text-anchor="middle">${d}d</text>`;
    if (v.realized30d) g += `<line x1="${L}" x2="${W - R}" y1="${ys(v.realized30d)}" y2="${ys(v.realized30d)}" class="ref rv"/><text x="${W - R - 4}" y="${ys(v.realized30d) - 5}" class="lbl rv" text-anchor="end">realized 30d ${p100(v.realized30d)}</text>`;
    if (v.dvol) g += `<line x1="${L}" x2="${W - R}" y1="${ys(v.dvol)}" y2="${ys(v.dvol)}" class="ref dv"/><text x="${L + 6}" y="${ys(v.dvol) - 5}" class="lbl dv">Deribit DVOL ${p100(v.dvol)}</text>`;
    for (const p of pts) g += `<circle cx="${xs(p.days_left)}" cy="${ys(p.implied_vol)}" r="5" class="pt k-${p.kind}"><title>${esc(p.title)} — fitted σ ${p100(p.implied_vol)} (rmse ${(p.implied_vol_rmse * 100).toFixed(1)} pts)</title></circle>`;
    $("termChart").innerHTML = pts.length
      ? `<svg viewBox="0 0 ${W} ${H}" class="term">${g}</svg>`
      : `<p class="sub">Not enough liquid ladders to fit a volatility for ${a} right now.</p>`;
  }

  function ladderSvg(e) {
    const W = 680, H = 210, L = 44, R = 12, T = 12, B = 28;
    const rows = e.markets;
    const S = e.spot, sigma = e.sigma_model, tau = Math.max(1e-6, e.markets[0].tau);
    let xmin, xmax;
    if (e.kind === "range") {
      const edges = rows.flatMap((r) => [r.lo, r.hi]).filter((x) => x != null);
      xmin = Math.min(...edges); xmax = Math.max(...edges);
    } else { xmin = Math.min(...rows.map((r) => r.strike)); xmax = Math.max(...rows.map((r) => r.strike)); }
    xmin = Math.min(xmin, S); xmax = Math.max(xmax, S);
    const pad = (xmax - xmin) * 0.06 || 1; xmin -= pad; xmax += pad;
    const xs = (x) => L + ((x - xmin) / (xmax - xmin)) * (W - L - R);
    const ys = (p) => T + (1 - p) * (H - T - B);
    let g = "";
    for (const p of [0, 0.25, 0.5, 0.75, 1]) g += `<line x1="${L}" x2="${W - R}" y1="${ys(p)}" y2="${ys(p)}" class="grid"/><text x="${L - 6}" y="${ys(p) + 4}" class="ax" text-anchor="end">${p * 100}%</text>`;
    if (e.kind === "range") {
      const bw = Math.max(6, ((W - L - R) / rows.length) * 0.32);
      for (const r of rows) {
        const loE = r.lo == null ? xmin + pad * 0.5 : r.lo, hiE = r.hi == null ? xmax - pad * 0.5 : r.hi;
        const cx = xs((loE + hiE) / 2);
        g += `<rect x="${cx - bw - 1}" y="${ys(r.mid)}" width="${bw}" height="${ys(0) - ys(r.mid)}" class="bk mkt"><title>${esc(r.label)} market mid ${p100(r.mid)}</title></rect>`;
        g += `<rect x="${cx + 1}" y="${ys(r.model)}" width="${bw}" height="${ys(0) - ys(r.model)}" class="bk mdl"><title>${esc(r.label)} model ${p100(r.model)}</title></rect>`;
        g += `<text x="${cx}" y="${H - B + 16}" class="ax" text-anchor="middle">${esc(r.label.replace(/,000/g, "k"))}</text>`;
      }
    } else {
      const ups = e.kind === "touch" ? ["down", "up"] : [null];
      for (const dir of ups) {
        const sub = rows.filter((r) => (dir ? r.dir === dir : true));
        if (!sub.length) continue;
        const a = dir === "up" ? Math.max(S, xmin) : xmin, b = dir === "down" ? Math.min(S, xmax) : xmax;
        let d = "";
        for (let i = 0; i <= 80; i++) {
          const k = a + ((b - a) * i) / 80;
          const p = e.kind === "above" ? M.pAbove(S, k, sigma, tau) : M.pTouch(S, k, dir, sigma, tau);
          d += (i ? "L" : "M") + xs(k).toFixed(1) + "," + ys(p).toFixed(1);
        }
        g += `<path d="${d}" class="curve"/>`;
      }
      for (const r of rows) {
        const x = xs(r.strike);
        g += `<line x1="${x}" x2="${x}" y1="${ys(r.ask)}" y2="${ys(r.bid)}" class="spread"/><circle cx="${x}" cy="${ys(r.mid)}" r="4" class="mid ${r.outside_spread > 0 ? "off" : ""}"><title>${esc(r.label)}: bid ${p100(r.bid)} / ask ${p100(r.ask)}, model ${p100(r.model)}</title></circle>`;
      }
      const ticks = rows.length > 12 ? rows.filter((_, i) => i % 2 === 0) : rows;
      for (const r of ticks) g += `<text x="${xs(r.strike)}" y="${H - B + 16}" class="ax" text-anchor="middle">${px(r.strike)}</text>`;
    }
    g += `<line x1="${xs(S)}" x2="${xs(S)}" y1="${T}" y2="${H - B}" class="spot"/><text x="${xs(S) + 4}" y="${T + 10}" class="lbl">perp mark ${px(S)}</text>`;
    if (e.implied_median) g += `<line x1="${xs(e.implied_median)}" x2="${xs(e.implied_median)}" y1="${T + 16}" y2="${H - B}" class="med"/>`;
    return `<svg viewBox="0 0 ${W} ${H}" class="ladder">${g}</svg>`;
  }

  function eventCard(e) {
    const open = st.open.has(e.event_id);
    const prov = e.provider === "kalshi" ? "Kalshi" : "Polymarket";
    const flag = e.max_outside_spread > 0.02 ? `<span class="tag warn">model outside spread by ${(e.max_outside_spread * 100).toFixed(1)} pts</span>` : `<span class="tag ok">odds ≈ model</span>`;
    const table = open ? `
      <div class="ladder-wrap">${ladderSvg(e)}
        <p class="legend"><i class="lg mkt"></i>${e.kind === "range" ? "market mid" : "market bid–ask (dot = mid, red = model outside spread)"} <i class="lg mdl"></i>model at σ ${p100(e.sigma_model)} <i class="lg spot"></i>Jupiter Perps mark${e.implied_median ? ' <i class="lg med"></i>odds-implied median ' + px(e.implied_median) : ""}</p>
      </div>
      <div class="table-wrap"><table class="otable"><thead><tr><th>Outcome</th><th class="r">Bid</th><th class="r">Ask</th><th class="r">Mid</th><th class="r">Model</th><th class="r">Mid − model</th><th class="r">Outside spread</th></tr></thead><tbody>
      ${e.markets.map((r) => `<tr><td>${esc(r.label)}</td><td class="r num">${p100(r.bid)}</td><td class="r num">${p100(r.ask)}</td><td class="r num">${p100(r.mid)}</td><td class="r num">${p100(r.model)}</td><td class="r num ${r.gap > 0 ? "pos" : r.gap < 0 ? "neg" : ""}">${pp(r.gap)}</td><td class="r num">${r.outside_spread > 0 ? (r.outside_spread * 100).toFixed(1) + " pts" : "—"}</td></tr>`).join("")}
      </tbody></table></div>` : "";
    return `<article class="ev ${open ? "open" : ""}" data-id="${esc(e.event_id)}">
      <button class="ev-head" type="button" data-toggle="${esc(e.event_id)}">
        <div class="ev-title"><b>${esc(e.title)}</b>
          <div class="ev-tags"><span class="tag k-${e.kind}">${KIND_SHORT[e.kind]}</span><span class="tag">${prov} via Jupiter</span>${flag}</div></div>
        <div class="ev-meta">
          <span><small>Closes</small><b>${left(e.days_left)}</b></span>
          <span><small>Fitted σ</small><b class="num">${p100(e.implied_vol)}</b></span>
          <span><small>Volume (Jupiter API)</small><b class="num">${usd(e.volume_usd)}</b></span>
        </div>
      </button>
      ${open ? `<div class="ev-body"><p class="sub">${KIND[e.kind]} · closes ${ICT(e.close_utc)} · <a href="${esc(e.jupiter_url)}" target="_blank" rel="noopener">Open on Jupiter Prediction ↗</a></p>${table}</div>` : ""}
    </article>`;
  }

  function renderEvents() {
    const evs = st.analysed.filter((e) => e.asset === st.asset && (st.kind === "all" || e.kind === st.kind));
    $("evList").innerHTML = evs.length ? evs.map(eventCard).join("") : `<p class="sub">No open ${st.asset} events of this type.</p>`;
  }

  function renderGaps() {
    const gaps = M.topGaps(st.analysed, 10);
    $("gapBody").innerHTML = gaps.length ? gaps.map((g) => `<tr data-jump="${esc(g.event_id)}" data-asset="${g.asset}">
      <td class="asset">${g.asset}</td><td>${esc(g.title)}<div class="muted">${esc(g.label)} · ${KIND_SHORT[g.kind]} · ${left(g.days_left)}</div></td>
      <td class="r num">${p100(g.bid)} / ${p100(g.ask)}</td><td class="r num">${p100(g.model)}</td>
      <td class="r num">${g.model > g.ask ? "odds below model" : "odds above model"}<div class="muted">${(g.outside_spread * 100).toFixed(1)} pts</div></td></tr>`).join("")
      : `<tr><td colspan="5" class="muted">With this σ the model sits inside every liquid bid/ask.</td></tr>`;
  }

  function renderStatus() {
    const d = st.data;
    $("oddsStamp").innerHTML = `${st.live ? "Live pull" : "Snapshot"} <b>${ICT(d.generated_at_utc)}</b> · ${d.events.length} crypto events analysed of ${d.raw_event_count} listed${d.errors && d.errors.length ? ` · <span class="neg">${d.errors.length} source error(s)</span>` : ""}`;
  }

  function renderAll() {
    recompute();
    document.querySelectorAll("[data-asset-btn]").forEach((b) => b.classList.toggle("on", b.dataset.assetBtn === st.asset));
    document.querySelectorAll("[data-sigma]").forEach((b) => b.classList.toggle("on", b.dataset.sigma === st.sigma));
    document.querySelectorAll("[data-kind]").forEach((b) => b.classList.toggle("on", b.dataset.kind === st.kind));
    renderStatus(); renderSummary(); termChart(); renderEvents(); renderGaps();
  }

  async function loadSnapshot() {
    const [o, s] = await Promise.all([
      fetch("./odds.json?t=" + Date.now(), { cache: "no-store" }).then((r) => r.json()),
      fetch("./snapshot.json?t=" + Date.now(), { cache: "no-store" }).then((r) => r.json()).catch(() => null),
    ]);
    st.data = o; st.perps = s; st.live = false;
    const firstNear = o.events.find((e) => e.asset === st.asset && e.kind === "above" && e.days_left > 0.5);
    if (firstNear && !st.open.size) st.open.add(firstNear.event_id);
    renderAll();
    // Snapshot older than 20 minutes (or ?live=1): pull fresh quotes straight from the public APIs.
    const ageMin = (Date.now() - Date.parse(o.generated_at_utc)) / 60000;
    if (ageMin > 20 || /[?&]live=1/.test(location.search)) liveRefresh();
  }

  async function liveRefresh() {
    const btn = $("liveBtn"); btn.disabled = true; btn.textContent = "Pulling live…";
    try {
      const d = await SRC.pullOdds(M);
      if (!d.events.length) throw new Error("no events returned");
      st.data = d; st.live = true; renderAll();
      btn.textContent = "Live ✓ refresh again";
    } catch (e) {
      btn.textContent = "Live pull failed — showing snapshot";
      console.warn(e);
    } finally { btn.disabled = false; }
  }

  document.addEventListener("click", (ev) => {
    const t = ev.target.closest("[data-toggle],[data-asset-btn],[data-sigma],[data-kind],[data-jump],[data-view]");
    if (!t) return;
    if (t.dataset.view) {
      document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("on", b === t));
      $("oddsView").hidden = t.dataset.view !== "odds"; $("perpsView").hidden = t.dataset.view !== "perps";
      history.replaceState(null, "", t.dataset.view === "perps" ? "#perps" : "#odds");
      return;
    }
    if (!st.data) return;
    if (t.dataset.toggle) { st.open.has(t.dataset.toggle) ? st.open.delete(t.dataset.toggle) : st.open.add(t.dataset.toggle); renderEvents(); return; }
    if (t.dataset.assetBtn) { st.asset = t.dataset.assetBtn; if (st.sigma === "custom") st.custom = null, st.sigma = "realized"; }
    if (t.dataset.sigma) st.sigma = t.dataset.sigma;
    if (t.dataset.kind) st.kind = t.dataset.kind;
    if (t.dataset.jump) { st.asset = t.dataset.asset; st.kind = "all"; st.open.add(t.dataset.jump); renderAll(); const el = document.querySelector(`.ev[data-id="${CSS.escape(t.dataset.jump)}"]`); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    renderAll();
  });
  $("sigmaSlider").addEventListener("input", (e) => { st.sigma = "custom"; st.custom = Number(e.target.value) / 100; renderAll(); });
  $("liveBtn").addEventListener("click", liveRefresh);
  if (location.hash === "#perps") document.querySelector('[data-view="perps"]').click();
  loadSnapshot().catch((e) => { $("oddsStamp").textContent = "Could not load odds.json: " + e.message; });
})();
