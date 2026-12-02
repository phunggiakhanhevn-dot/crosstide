const $ = (id) => document.getElementById(id);

const money = (n, digits = 0) => {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: digits })}`;
};

const px = (n) => {
  if (n === null || n === undefined) return "—";
  const digits = n >= 1000 ? 2 : 4;
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: digits });
};

const pct = (n, digits = 2) => {
  if (n === null || n === undefined) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${Number(n).toFixed(digits)}%`;
};

const signedClass = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "");

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $("themeBtn").textContent = theme === "dark" ? "Light" : "Dark";
  try { localStorage.setItem("crosstide-theme", theme); } catch {}
}

function modeLabel(mode) {
  if (mode === "live-official") return "Live";
  if (mode === "live-fallback") return "Live fallback";
  if (mode === "cached-sample") return "Cached sample";
  return "Down";
}

function shareBar(share) {
  const width = share == null ? 0 : share;
  return `<div class="num">${share == null ? "—" : share + "%"}</div><div class="bar"><i style="width:${width}%"></i></div>`;
}

function utilPair(longPct, shortPct) {
  const l = longPct == null ? "—" : `${Number(longPct).toFixed(1)}%`;
  const s = shortPct == null ? "—" : `${Number(shortPct).toFixed(1)}%`;
  const lw = longPct == null ? 0 : Math.max(0, Math.min(100, longPct));
  const sw = shortPct == null ? 0 : Math.max(0, Math.min(100, shortPct));
  return `<div class="util">
    <div class="util-line"><span>L ${l}</span><div class="ubar"><i style="width:${lw}%"></i></div></div>
    <div class="util-line"><span>S ${s}</span><div class="ubar short"><i style="width:${sw}%"></i></div></div>
  </div>`;
}

function render(data) {
  $("disclaimer").textContent = data.disclaimer;
  const utc = data.fetched_at_utc ? ` · ${data.fetched_at_utc}` : "";
  $("stamp").innerHTML = `Perps snapshot<br><strong>${data.fetched_at_ict}</strong><span class="stamp-utc">${utc}</span>`;

  const jup = (data.venues || []).find((v) => v.id === "jupiter") || {};
  const funding = (data.venues || []).find((v) => v.id === "velocity" || v.id === "drift") || {};
  const markets = data.jupiter_markets || [];
  const fundingRows = data.drift_markets || [];
  const vol = markets.reduce((s, r) => s + (r.volume_24h_usd || 0), 0);
  const longOi = markets.reduce((s, r) => s + (r.long_oi_usd || 0), 0);
  const shortOi = markets.reduce((s, r) => s + (r.short_oi_usd || 0), 0);
  const fundingOi = fundingRows.reduce((s, r) => s + (r.open_interest_usd || ((r.long_oi_usd || 0) + (r.short_oi_usd || 0))), 0);

  $("kpis").innerHTML = [
    kpi("JLP pool AUM", money(jup.aum_usd), jup.jlp_apr_pct != null ? `JLP APR ${jup.jlp_apr_pct}%` : "Jupiter Perps"),
    kpi("Jupiter 24h volume", money(vol), "SOL, ETH, BTC"),
    kpi("Jupiter long OI", money(longOi), "Token-locked × mark"),
    kpi("Jupiter short OI", money(shortOi), "Global short size"),
    kpi(funding.name ? `${funding.name} OI` : "Funding venue OI", money(fundingOi || null), modeLabel(funding.data_mode)),
  ].join("");

  $("banners").innerHTML = bannersFor(jup, funding);

  $("deskBody").innerHTML = markets.map((row) => `
    <tr>
      <td class="asset">${escapeHtml(row.asset)}</td>
      <td class="r num">${px(row.mark)}</td>
      <td class="r num ${signedClass(row.change_24h_pct)}">${pct(row.change_24h_pct)}</td>
      <td class="r num">${money(row.volume_24h_usd)}</td>
      <td class="r num">${money(row.long_oi_usd)}</td>
      <td class="r num">${money(row.short_oi_usd)}</td>
      <td>${shareBar(row.long_share_pct)}</td>
      <td>${utilPair(row.long_util_pct, row.short_util_pct)}</td>
      <td class="r num">${fmtCarry(row.carry_long_hourly_pct)} · ${fmtCarry(row.carry_short_hourly_pct)}</td>
      <td class="r num">${fmtApr(row.carry_long_apr_pct)} · ${fmtApr(row.carry_short_apr_pct)}</td>
    </tr>
  `).join("") || emptyRow(10, "Jupiter markets did not load.");

  $("mobileList").innerHTML = markets.map((row) => marketCard(row, true)).join("");

  $("fundingTitle").textContent = funding.name
    ? `${funding.name} — funding and open interest`
    : "Funding venue";
  $("fundingSub").textContent = funding.note
    || "Classic hourly funding, when a public endpoint is reachable.";
  $("fundingBanner").innerHTML = fundingBanner(funding);
  const fundingOkRows = fundingRows.filter((r) => r && (r.ok || r.asset));
  $("fundingBody").innerHTML = fundingOkRows.length
    ? fundingOkRows.map((row) => fundingDeskRow(row)).join("")
    : emptyRow(9, "No funding-venue rows in this snapshot.");
  $("fundingMobile").innerHTML = fundingOkRows.map((row) => marketCard(row, false)).join("");

  const compare = data.carry_compare || [];
  $("compareBody").innerHTML = compare.map((row) => `
    <tr>
      <td class="asset">${escapeHtml(row.asset)}</td>
      <td class="r num">${px(row.jupiter_mark)}</td>
      <td class="r num">${row.funding_ok ? px(row.funding_mark) : "—"}</td>
      <td class="r num">${fmtApr(row.jupiter_long_apr_pct)} · ${fmtApr(row.jupiter_short_apr_pct)}</td>
      <td class="r num">${row.funding_ok ? `${fmtApr(row.funding_long_apr_pct)} · ${fmtApr(row.funding_short_apr_pct)}` : "—"}</td>
    </tr>
  `).join("");
  $("compareMobile").innerHTML = compare.map((row) => `
    <article class="mcard">
      <div class="mhead">
        <div class="asset">${escapeHtml(row.asset)}</div>
        <div class="muted">${escapeHtml(row.funding_venue || "Funding venue")}</div>
      </div>
      <div class="mgrid">
        <div><span>Jupiter mark</span><b class="num">${px(row.jupiter_mark)}</b></div>
        <div><span>Funding mark</span><b class="num">${row.funding_ok ? px(row.funding_mark) : "—"}</b></div>
        <div><span>Jupiter APR L · S</span><b class="num">${fmtApr(row.jupiter_long_apr_pct)} · ${fmtApr(row.jupiter_short_apr_pct)}</b></div>
        <div><span>Funding APR L · S</span><b class="num">${row.funding_ok ? `${fmtApr(row.funding_long_apr_pct)} · ${fmtApr(row.funding_short_apr_pct)}` : "—"}</b></div>
      </div>
    </article>
  `).join("");

  $("alerts").innerHTML = (data.alerts || []).map((a) => `
    <article class="alert ${a.severity || ""}">
      <h3>${escapeHtml(a.title)}</h3>
      <p>${escapeHtml(a.detail)}</p>
    </article>
  `).join("");

  const tg = data.telegram || {};
  $("tgNote").textContent = tg.note || "Command list only. Nothing is sent.";
  $("commands").innerHTML = (tg.commands || []).map((c) => `
    <div class="cmd"><code>${escapeHtml(c.command)}</code><span>${escapeHtml(c.summary)}</span></div>
  `).join("") || `<p class="muted">No command list in this snapshot.</p>`;


  const venueLine = (v) => {
    const state = modeLabel(v.data_mode || (v.ok ? "live-official" : "down"));
    const extra = v.error && v.data_mode !== "live-fallback" && v.data_mode !== "cached-sample"
      ? ` — ${v.error}`
      : v.note ? ` — ${v.note}` : "";
    const on = v.data_mode === "live-official" || v.data_mode === "live-fallback" || v.ok;
    const warn = v.data_mode === "cached-sample";
    return `<div class="src"><span class="dot ${on ? "on" : ""} ${warn ? "warn" : ""}"></span><span>${escapeHtml(v.name)} (${escapeHtml(state)})</span><span class="muted">${escapeHtml(v.id || "")}</span><span></span></div><p class="muted src-note">${escapeHtml(extra)}</p>`;
  };
  const srcLines = (data.sources || []).map((s) => {
    const label = s.ok ? `${s.status ?? "ok"} · ${s.ms}ms` : s.error;
    const cached = s.cached ? " · cached sample" : "";
    return `<div class="src"><span class="dot ${s.ok ? "on" : ""} ${s.cached ? "warn" : ""}"></span><span>${escapeHtml(s.name)}</span><span class="muted">${s.bytes || 0} B</span><span class="muted">${escapeHtml((label || "") + cached)}</span></div>`;
  });
  $("sources").innerHTML = [venueLine(jup), venueLine(funding), ...srcLines].join("");
}

function bannersFor(jup, funding) {
  const out = [];
  const legacy = funding.legacy_status || {};
  if (legacy.message) {
    out.push(`<div class="banner warn"><strong>Legacy Drift status.</strong> ${escapeHtml(legacy.message)}</div>`);
  }
  if (!jup.ok) {
    out.push(`<div class="banner bad"><strong>Jupiter is down.</strong> The desk cannot show live borrow until the official Perps API responds.</div>`);
  }
  return out.join("");
}

function fundingBanner(funding) {
  const mode = funding.data_mode;
  if (mode === "live-fallback") {
    return `<div class="banner info"><span class="pill">Live fallback</span> ${escapeHtml(funding.note || "Live official Velocity Data API. The legacy Drift Data API did not respond.")}</div>`;
  }
  if (mode === "cached-sample") {
    return `<div class="banner warn"><span class="pill">Cached sample — not live</span> ${escapeHtml(funding.note || "This is a stored official payload, not a current market print.")}</div>`;
  }
  if (mode === "down") {
    return `<div class="banner bad"><span class="pill">Down</span> ${escapeHtml(funding.error || funding.note || "Funding venue is unreachable.")}</div>`;
  }
  if (mode === "live-official") {
    return `<div class="banner ok"><span class="pill">Live</span> ${escapeHtml(funding.note || "Official Data API.")}</div>`;
  }
  return "";
}

function fundingDeskRow(row) {
  if (!row.ok) {
    return `<tr class="is-down"><td class="asset">${escapeHtml(row.asset)}</td><td class="muted" colspan="8">${escapeHtml(row.error || "Unavailable in this snapshot.")}</td></tr>`;
  }
  return `<tr>
    <td class="asset">${escapeHtml(row.asset)}</td>
    <td class="r num">${px(row.mark)}</td>
    <td class="r num ${signedClass(row.change_24h_pct)}">${pct(row.change_24h_pct)}</td>
    <td class="r num">${money(row.volume_24h_usd)}</td>
    <td class="r num">${money(row.long_oi_usd)}</td>
    <td class="r num">${money(row.short_oi_usd)}</td>
    <td>${shareBar(row.long_share_pct)}</td>
    <td class="r num">${fmtCarry(row.carry_long_hourly_pct)} · ${fmtCarry(row.carry_short_hourly_pct)}</td>
    <td class="r num">${fmtApr(row.carry_long_apr_pct)} · ${fmtApr(row.carry_short_apr_pct)}</td>
  </tr>`;
}

function marketCard(row, withUtil) {
  if (!row.ok) {
    return `<article class="mcard"><div class="mhead"><div class="asset">${escapeHtml(row.asset)}</div><div class="muted">Unavailable</div></div><p class="muted">${escapeHtml(row.error || "No row in this snapshot.")}</p></article>`;
  }
  const util = withUtil ? `<div><span>Utilization L · S</span><b class="num">${row.long_util_pct == null ? "—" : Number(row.long_util_pct).toFixed(1) + "%"} · ${row.short_util_pct == null ? "—" : Number(row.short_util_pct).toFixed(1) + "%"}</b></div>` : "";
  const carryLabel = row.mechanism === "hourly_borrow" ? "Borrow /h L · S" : "Funding /h L · S";
  return `<article class="mcard">
    <div class="mhead">
      <div class="asset">${escapeHtml(row.asset)}</div>
      <div class="num ${signedClass(row.change_24h_pct)}">${px(row.mark)} · ${pct(row.change_24h_pct)}</div>
    </div>
    <div class="bar"><i style="width:${row.long_share_pct || 0}%"></i></div>
    <div class="mgrid">
      <div><span>Long OI</span><b class="num">${money(row.long_oi_usd)}</b></div>
      <div><span>Short OI</span><b class="num">${money(row.short_oi_usd)}</b></div>
      <div><span>Volume 24h</span><b class="num">${money(row.volume_24h_usd)}</b></div>
      <div><span>Long share</span><b class="num">${row.long_share_pct == null ? "—" : row.long_share_pct + "%"}</b></div>
      <div><span>${carryLabel}</span><b class="num">${fmtCarry(row.carry_long_hourly_pct)} · ${fmtCarry(row.carry_short_hourly_pct)}</b></div>
      <div><span>Carry APR L · S</span><b class="num">${fmtApr(row.carry_long_apr_pct)} · ${fmtApr(row.carry_short_apr_pct)}</b></div>
      ${util}
    </div>
  </article>`;
}

function emptyRow(cols, text) {
  return `<tr><td class="muted" colspan="${cols}">${escapeHtml(text)}</td></tr>`;
}

function fmtCarry(n) {
  if (n === null || n === undefined) return "—";
  const digits = Math.abs(n) >= 0.1 ? 3 : 4;
  return `${Number(n).toFixed(digits)}%`;
}
function fmtApr(n) {
  if (n === null || n === undefined) return "—";
  return `${Number(n).toFixed(1)}%`;
}
function kpi(label, value, hint) {
  return `<article class="kpi"><span>${label}</span><b class="num">${value}</b><small>${hint}</small></article>`;
}
function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function load() {
  $("stamp").textContent = "Loading snapshot…";
  try {
    const res = await fetch("./snapshot.json?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    render(await res.json());
  } catch (err) {
    $("stamp").textContent = "Could not load snapshot.json";
    $("disclaimer").textContent = "Run python3 scripts/fetch_snapshot.py then open this page via the local server.";
    console.error(err);
  }
}

function spark(vals, color) {
  const pts = vals.map((v, i) => [i, v]).filter(([, v]) => typeof v === "number");
  if (pts.length < 2) return '<div class="sub">Need 2+ snapshots</div>';
  const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
  const span = hi - lo || 1, n = vals.length - 1 || 1;
  const d = pts.map(([i, v], k) => (k ? "L" : "M") + ((i / n) * 200).toFixed(1) + " " + (36 - ((v - lo) / span) * 32).toFixed(1)).join(" ");
  return '<svg viewBox="0 0 200 40" preserveAspectRatio="none" class="spark"><path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="1.6"/></svg>';
}

async function loadHistory() {
  const box = $("charts");
  try {
    const res = await fetch("./history.json?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const h = await res.json();
    const keys = Object.keys(h.series);
    $("histSub").textContent = h.count + " local snapshot(s). Cached samples are never charted.";
    box.innerHTML = keys.length ? keys.map((k) => {
      const s = h.series[k];
      const [venue, asset] = k.split(":");
      const name = (venue === "jup" ? "Jupiter " : "Funding ") + asset;
      return '<div class="chart"><b>' + escapeHtml(name) + '</b>' +
        '<small>Mark</small>' + spark(s.mark, "var(--accent, #2563eb)") +
        '<small>Open interest</small>' + spark(s.oi, "#16a34a") +
        '<small>Carry long %/h</small>' + spark(s.carry_long, "#d97706") + '</div>';
    }).join("") : '<p class="sub">No history yet. Run scripts/fetch_snapshot.py.</p>';
  } catch (err) {
    box.innerHTML = '<p class="sub">No history.json yet. Run scripts/fetch_snapshot.py.</p>';
  }
}

const saved = (() => { try { return localStorage.getItem("crosstide-theme"); } catch { return null; } })();
applyTheme(saved === "dark" ? "dark" : "light");
$("themeBtn").addEventListener("click", () => {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});
$("reloadBtn").addEventListener("click", () => { load(); loadHistory(); });
load();
loadHistory();
