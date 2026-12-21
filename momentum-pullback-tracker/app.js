(() => {
  const DATA = window.MOMENTUM_DATA;
  const THEME_KEY = "mp_theme_v1";
  const PINS_KEY = "mp_pins_v1";
  const JOURNAL_KEY = "mp_journal_v1";

  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtINR = (n) => (n == null || !Number.isFinite(n) ? "—" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: n < 100 ? 2 : 0 }));
  const fmtPct = (n) => (n == null || !Number.isFinite(n) ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(1)}%`);
  const clsSign = (n) => (n == null ? "muted" : n > 0 ? "emerald" : n < 0 ? "rose" : "muted");

  function loadJson(k, fb) { try { return JSON.parse(localStorage.getItem(k) || "null") ?? fb; } catch { return fb; } }
  function saveJson(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }

  const state = {
    tab: "enter",
    horizon: "all",
    stage: "all",
    tier: "all",
    industry: "all",
    above200: false,
    rsiReset: false,
    sort: "entryScore",
    search: "",
    pins: loadJson(PINS_KEY, {}),
    journal: loadJson(JOURNAL_KEY, []),
  };

  const ALL = DATA?.stocks || [];
  const BY_SYM = new Map(ALL.map((s) => [s.symbol, s]));

  function stageBadge(stage, lbl) {
    const cls = stage === "PRIME_ENTRY" ? "b-prime" : stage === "BUY_ZONE" ? "b-buy" : stage === "WATCH_WAIT" ? "b-wait" : stage === "BROKEN" ? "b-brk" : "b-ext";
    const ic = stage === "PRIME_ENTRY" ? "🟢" : stage === "BUY_ZONE" ? "🔵" : stage === "WATCH_WAIT" ? "🟡" : stage === "BROKEN" ? "🔴" : "⚪";
    return `<span class="badge ${cls}">${ic} ${esc(lbl)}</span>`;
  }

  function distHeat(v) {
    if (v == null || !Number.isFinite(v)) return "";
    const abs = Math.abs(v);
    if (abs <= 3.5) return "background:rgba(16,185,129,0.28);color:#d1fae5";
    if (v > 3.5 && v <= 10) return "background:rgba(34,211,238,0.16);color:#cffafe";
    if (v < -3.5 && v >= -10) return "background:rgba(245,158,11,0.2);color:#fef3c7";
    if (v < -10) return "background:rgba(244,63,94,0.22);color:#ffe4e6";
    return "color:var(--muted)";
  }

  function filtered() {
    const q = state.search.trim().toLowerCase();
    let list = ALL.filter((s) => {
      if (state.horizon !== "all" && !s.horizons.includes(state.horizon)) return false;
      if (state.stage !== "all" && s.stage !== state.stage) return false;
      if (state.tier !== "all" && s.tier !== state.tier) return false;
      if (state.industry !== "all" && s.industry !== state.industry) return false;
      if (state.above200 && !s.above200) return false;
      if (state.rsiReset && !(s.rsi >= 33 && s.rsi <= 58)) return false;
      if (q && !(s.symbol.toLowerCase().includes(q) || s.companyName.toLowerCase().includes(q) || s.industry.toLowerCase().includes(q))) return false;
      return true;
    });
    const desc = (a, b) => (b ?? -1e9) - (a ?? -1e9);
    const asc = (a, b) => (a ?? 1e9) - (b ?? 1e9);
    list.sort((a, b) => {
      switch (state.sort) {
        case "momScore": return desc(a.momScore, b.momScore);
        case "ret3y": return desc(a.ret3y, b.ret3y);
        case "ret2y": return desc(a.ret2y, b.ret2y);
        case "ret1y": return desc(a.ret1y, b.ret1y);
        case "ret6m": return desc(a.ret6m, b.ret6m);
        case "dd52h": return asc(a.dd52h, b.dd52h);
        case "rsi": return asc(a.rsi, b.rsi);
        default: return desc(a.entryScore, b.entryScore) || desc(a.momScore, b.momScore);
      }
    });
    return list;
  }

  function updateKpis(rows) {
    if (!DATA) return;
    el("asOfBadge").textContent = `As of ${DATA.dataAsOf} · Nifty 50 ${fmtINR(DATA.niftyPrice)}`;
    const c = DATA.counts;
    el("kTotal").textContent = c.totalLeaders;
    el("kScanSub").textContent = `from ${c.scanned} NSE stocks`;
    el("kPrime").textContent = c.primeEntry;
    el("kBuy").textContent = c.buyZone;
    el("kWait").textContent = c.watchWait;
    el("kExt").textContent = c.extended;
    el("kBrk").textContent = c.broken;

    const enterCnt = rows.filter((s) => ["PRIME_ENTRY", "BUY_ZONE", "WATCH_WAIT"].includes(s.stage)).length;
    el("cntEnter").textContent = enterCnt;
    el("cntAll").textContent = rows.length;
    el("cntMap").textContent = rows.length;
    el("cntWatch").textContent = state.journal.length + Object.keys(state.pins).filter((k) => !state.journal.some((j) => j.sym === k)).length;
  }

  function renderEntryCard(s) {
    const cls = s.stage === "PRIME_ENTRY" ? "" : s.stage === "BUY_ZONE" ? "buy" : "wait";
    return `<article class="entry-card ${cls}" data-sym="${esc(s.symbol)}">
      <div class="ec-top">
        <div>
          <div class="ec-sym">${esc(s.symbol)} <span class="badge b-hz">${esc(s.primaryHorizon)}</span></div>
          <div class="ec-sub">${esc(s.companyName)} · ${esc(s.tier.replace(" 150","").replace(" 250","").replace(" 100",""))} · ${esc(s.industry)}</div>
        </div>
        <div style="text-align:right">
          <div style="font-size:14.5px;font-weight:800">${fmtINR(s.price)}</div>
          <div class="small ${clsSign(s.dayChgPct)}">${fmtPct(s.dayChgPct)} today</div>
        </div>
      </div>

      <div class="tags">
        ${stageBadge(s.stage, s.stageLabel)}
        ${s.supports.map((x) => `<span class="badge b-sup">@ ${esc(x)}</span>`).join("")}
        ${s.reversed ? `<span class="badge b-prime">✓ Bounce Candle</span>` : ""}
        <span class="badge b-ext">RSI ${s.rsi ?? "—"}</span>
        <span class="badge b-ext">Mom ${Math.round(s.momScore)}</span>
      </div>

      <div class="ec-ret-row">
        <div class="rbox"><span class="k">3Y</span><strong class="${clsSign(s.ret3y)}">${fmtPct(s.ret3y)}</strong></div>
        <div class="rbox"><span class="k">2Y</span><strong class="${clsSign(s.ret2y)}">${fmtPct(s.ret2y)}</strong></div>
        <div class="rbox"><span class="k">1Y</span><strong class="${clsSign(s.ret1y)}">${fmtPct(s.ret1y)}</strong></div>
        <div class="rbox"><span class="k">52W DD</span><strong class="amber">${fmtPct(s.dd52h)}</strong></div>
      </div>

      <div class="plan-box"><strong>Entry Plan:</strong> ${esc(s.actionPlan)}</div>
    </article>`;
  }

  function renderEnterTab(rows) {
    const groups = [
      { key: "PRIME_ENTRY", title: "🟢 Prime Pullback Entries — Enter Now (Multiple Supports + Bounce Confirmed)", max: 30 },
      { key: "BUY_ZONE", title: "🔵 Pullback Buy Zone — Staggered Entry at Key Moving Avg / S3", max: 30 },
      { key: "WATCH_WAIT", title: "🟡 Pulling Back — Wait for Confirmation (Exact Trigger Level Shown)", max: 24 },
    ];
    const html = groups.map((g) => {
      const items = rows.filter((s) => s.stage === g.key).sort((a, b) => b.entryScore - a.entryScore || b.momScore - a.momScore).slice(0, g.max);
      if (!items.length) return "";
      return `<div class="sec-block">
        <h3>${g.title} <span class="tab-count">${rows.filter((s) => s.stage === g.key).length}</span></h3>
        <div class="entry-grid">${items.map(renderEntryCard).join("")}</div>
      </div>`;
    }).join("");
    return html ? `<div class="sec-wrap">${html}</div>` : `<div class="empty-state">No momentum leaders match these pullback filters right now.</div>`;
  }

  function renderAllTable(rows) {
    if (!rows.length) return `<div class="empty-state">No matching momentum leaders.</div>`;
    return `<div class="card"><div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th class="sticky">Stock / Sector</th><th>Horizon</th><th>Stage</th>
        <th class="num">Mom</th><th class="num">Entry</th><th class="num">Price ₹</th>
        <th class="num">3Y %</th><th class="num">2Y %</th><th class="num">1Y %</th><th class="num">6M %</th>
        <th class="num">52W DD</th><th class="num">RSI</th><th class="num">ADTV Cr</th>
        <th>Supports Hit</th><th></th>
      </tr></thead>
      <tbody>${rows.slice(0, 260).map((s) => {
        const pinned = Boolean(state.pins[s.symbol]);
        return `<tr data-sym="${esc(s.symbol)}">
          <td class="sticky"><b>${esc(s.symbol)}</b><div class="small muted">${esc(s.tier)} · ${esc(s.industry)}</div></td>
          <td><span class="badge b-hz">${esc(s.horizons.join("·"))}</span></td>
          <td>${stageBadge(s.stage, s.stageLabel)}</td>
          <td class="num cyan"><b>${Math.round(s.momScore)}</b></td>
          <td class="num emerald"><b>${Math.round(s.entryScore)}</b></td>
          <td class="num">${fmtINR(s.price)}</td>
          <td class="num ${clsSign(s.ret3y)}">${fmtPct(s.ret3y)}</td>
          <td class="num ${clsSign(s.ret2y)}">${fmtPct(s.ret2y)}</td>
          <td class="num ${clsSign(s.ret1y)}">${fmtPct(s.ret1y)}</td>
          <td class="num ${clsSign(s.ret6m)}">${fmtPct(s.ret6m)}</td>
          <td class="num amber">${fmtPct(s.dd52h)}</td>
          <td class="num">${s.rsi ?? "—"}</td>
          <td class="num">${s.adtvCr}</td>
          <td>${s.supports.length ? s.supports.map((x) => `<span class="badge b-sup">${esc(x)}</span>`).join(" ") : `<span class="small muted">—</span>`}</td>
          <td><button class="pin-btn ${pinned ? "pinned" : ""}" data-pin="${esc(s.symbol)}" type="button">${pinned ? "★" : "☆"}</button></td>
        </tr>`;
      }).join("")}</tbody>
    </table></div></div>`;
  }

  function renderMapTable(rows) {
    if (!rows.length) return `<div class="empty-state">No matching stocks.</div>`;
    return `<div class="card"><div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th class="sticky">Stock</th><th>Stage</th><th class="num">Price ₹</th><th class="num">52W DD</th>
        <th class="dist-cell">vs 50 DMA</th><th class="dist-cell">vs 100 DMA</th><th class="dist-cell">vs 200 DMA</th>
        <th class="dist-cell">vs Mon S3</th><th class="dist-cell">vs Ann S3</th>
        <th class="num">Trigger ₹</th><th class="num">Trail -25%</th>
      </tr></thead>
      <tbody>${rows.slice(0, 220).map((s) => `<tr data-sym="${esc(s.symbol)}">
        <td class="sticky"><b>${esc(s.symbol)}</b><div class="small muted">${esc(s.primaryHorizon)} · Mom ${Math.round(s.momScore)}</div></td>
        <td>${stageBadge(s.stage, s.stageLabel)}</td>
        <td class="num">${fmtINR(s.price)}</td>
        <td class="num amber">${fmtPct(s.dd52h)}</td>
        <td class="dist-cell" style="${distHeat(s.dist50)}">${fmtPct(s.dist50)}</td>
        <td class="dist-cell" style="${distHeat(s.dist100)}">${fmtPct(s.dist100)}</td>
        <td class="dist-cell" style="${distHeat(s.dist200)}">${fmtPct(s.dist200)}</td>
        <td class="dist-cell" style="${distHeat(s.distMonS3)}">${fmtPct(s.distMonS3)}</td>
        <td class="dist-cell" style="${distHeat(s.distAnnS3)}">${fmtPct(s.distAnnS3)}</td>
        <td class="num cyan">${fmtINR(s.triggerLevel)}</td>
        <td class="num muted">${fmtINR(s.trail25Stop)}</td>
      </tr>`).join("")}</tbody>
    </table></div></div>`;
  }

  function renderWatchTab() {
    const today = new Date();
    const posRows = state.journal.map((j, idx) => {
      const s = BY_SYM.get(j.sym);
      const px = s?.price ?? j.price;
      const pnlPct = ((px / j.price) - 1) * 100;
      const days = Math.max(0, Math.floor((today - new Date(j.date)) / 86400000));
      const trail = Math.max(j.price, s?.hi52 ?? px, px) * 0.75;
      return `<tr data-sym="${esc(j.sym)}">
        <td><b>${esc(j.sym)}</b></td><td>${esc(j.date)}</td><td class="num">${days}d</td>
        <td><span class="badge ${days > 365 ? "b-prime" : "b-wait"}">${days > 365 ? "LTCG 12.5%" : `STCG (${366 - days}d)`}</span></td>
        <td class="num">${fmtINR(j.price)}</td><td class="num">${fmtINR(px)}</td><td class="num">${j.qty}</td>
        <td class="num ${clsSign(pnlPct)}"><b>${fmtPct(pnlPct)}</b></td>
        <td class="num muted">${fmtINR(trail)}</td><td class="small muted">${esc(j.notes || "—")}</td>
        <td><button class="pin-btn" data-del="${idx}" type="button">✕</button></td>
      </tr>`;
    }).join("");
    const pins = Object.keys(state.pins).filter((k) => !state.journal.some((j) => j.sym === k));
    const pinRows = pins.map((sym) => {
      const s = BY_SYM.get(sym); if (!s) return "";
      return `<tr data-sym="${esc(sym)}"><td><b>${esc(sym)}</b> <span class="badge b-wait">Pin</span></td><td colspan="2" class="small muted">Watch</td>
        <td>${stageBadge(s.stage, s.stageLabel)}</td><td class="num">—</td><td class="num">${fmtINR(s.price)}</td>
        <td colspan="3" class="small muted">${esc(s.actionPlan.slice(0, 75))}…</td>
        <td><button class="btn btn-xs btn-primary" data-prefill="${esc(sym)}" type="button">+ Buy</button></td>
        <td><button class="pin-btn pinned" data-pin="${esc(sym)}" type="button">★</button></td></tr>`;
    }).join("");

    return `<div class="card"><div class="watch-wrap">
      <form id="journalForm" class="journal-form">
        <input id="jSym" class="search-input" list="symList" placeholder="Symbol" required />
        <datalist id="symList">${ALL.map((s) => `<option value="${esc(s.symbol)}">${esc(s.companyName)}</option>`).join("")}</datalist>
        <input id="jDate" class="select-input" type="date" value="${new Date().toISOString().slice(0, 10)}" required />
        <input id="jPrice" class="select-input" type="number" step="0.01" placeholder="Buy ₹" required />
        <input id="jQty" class="select-input" type="number" step="1" placeholder="Qty" required />
        <input id="jNotes" class="search-input" placeholder="Pullback note" style="width:200px" />
        <button class="btn btn-primary" type="submit">+ Log Buy</button>
      </form>
      <table class="data-table">
        <thead><tr><th>Symbol</th><th>Date</th><th class="num">Days</th><th>Tax Band</th><th class="num">Buy ₹</th><th class="num">Live ₹</th><th class="num">Qty</th><th class="num">P&amp;L %</th><th class="num">Trail -25%</th><th>Note</th><th></th></tr></thead>
        <tbody>${posRows}${pinRows || (posRows ? "" : `<tr><td colspan="11" class="empty-state">Pin momentum leaders with ☆ or log a buy above.</td></tr>`)}</tbody>
      </table>
    </div></div>`;
  }

  function renderSpark(arr, s) {
    if (!arr || arr.length < 5) return "";
    const w = 500, h = 130, pad = 10;
    const refs = [s.sma50, s.sma200, s.monS3, s.annS3, s.hi52].filter(Number.isFinite);
    const min = Math.min(...arr, ...refs.filter((r) => r >= Math.min(...arr) * 0.85));
    const max = Math.max(...arr, ...refs.filter((r) => r <= Math.max(...arr) * 1.15));
    const rng = Math.max(0.01, max - min);
    const x = (i) => pad + (i / (arr.length - 1)) * (w - pad * 2);
    const y = (v) => h - pad - ((v - min) / rng) * (h - pad * 2);
    const d = arr.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    const rl = (val, col, lbl) => {
      if (!Number.isFinite(val) || val < min || val > max) return "";
      const yy = y(val).toFixed(1);
      return `<line x1="${pad}" y1="${yy}" x2="${w - pad}" y2="${yy}" stroke="${col}" stroke-dasharray="4,3" stroke-width="1" opacity="0.85"/>
              <text x="${w - pad}" y="${Math.max(10, Number(yy) - 3)}" fill="${col}" font-size="9.5" text-anchor="end">${lbl} ₹${Math.round(val)}</text>`;
    };
    const up = arr.at(-1) >= arr[0];
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="display:block;background:var(--bg);border-radius:8px">
      ${rl(s.hi52, "#94a6c6", "52WH")}${rl(s.sma50, "#22d3ee", "50D")}${rl(s.sma200, "#f59e0b", "200D")}${rl(s.monS3, "#a78bfa", "Mon S3")}${rl(s.annS3, "#10b981", "Ann S3")}
      <path d="${d}" fill="none" stroke="${up ? "#10b981" : "#f43f5e"}" stroke-width="2" />
      <circle cx="${x(arr.length - 1)}" cy="${y(arr.at(-1))}" r="3.5" fill="${up ? "#10b981" : "#f43f5e"}" />
    </svg>`;
  }

  function openDrawer(sym) {
    const s = BY_SYM.get(sym); if (!s) return;
    el("drawerContent").innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:1px solid var(--border);padding-bottom:11px;margin-bottom:12px">
        <div>
          <h2 style="margin:0;font-size:20px">${esc(s.symbol)} <span class="badge b-hz">${esc(s.primaryHorizon)}</span></h2>
          <div class="muted small">${esc(s.companyName)} · ${esc(s.tier)} · ${esc(s.industry)}</div>
          <div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap">${stageBadge(s.stage, s.stageLabel)} ${s.supports.map((x) => `<span class="badge b-sup">@ ${esc(x)}</span>`).join("")}</div>
        </div>
        <button id="closeDrawerBtn" class="btn btn-icon" type="button">✕</button>
      </div>
      <div class="plan-box" style="margin-bottom:12px"><strong>When to Enter Plan:</strong> ${esc(s.actionPlan)}</div>
      <div class="d-sec"><h3>90-Day Price vs 52W High, 50/200 DMA &amp; S3</h3>${renderSpark(s.spark, s)}</div>
      <div class="d-2col">
        <div class="d-sec"><h3>Momentum Returns</h3>
          <div class="kv"><span>3Y Return</span><b class="${clsSign(s.ret3y)}">${fmtPct(s.ret3y)}</b></div>
          <div class="kv"><span>2Y Return</span><b class="${clsSign(s.ret2y)}">${fmtPct(s.ret2y)}</b></div>
          <div class="kv"><span>1Y Return</span><b class="${clsSign(s.ret1y)}">${fmtPct(s.ret1y)}</b></div>
          <div class="kv"><span>6M / 3M / 1M</span><span>${fmtPct(s.ret6m)} · ${fmtPct(s.ret3m)} · ${fmtPct(s.ret1m)}</span></div>
          <div class="kv"><span>Pos Months (12M)</span><span>${s.consistencyPct}%</span></div>
          <div class="kv"><span>Mom / Entry Score</span><b class="cyan">${Math.round(s.momScore)} / ${Math.round(s.entryScore)}</b></div>
        </div>
        <div class="d-sec"><h3>Key Entry &amp; Risk Levels</h3>
          <div class="kv"><span>Live Price / 52WH</span><span><b>${fmtINR(s.price)}</b> / ${fmtINR(s.hi52)}</span></div>
          <div class="kv"><span>20 EMA / 50 DMA</span><span>${fmtINR(s.ema20)} / ${fmtINR(s.sma50)}</span></div>
          <div class="kv"><span>100 DMA / 200 DMA</span><span>${fmtINR(s.sma100)} / <b class="${s.above200 ? "emerald" : "rose"}">${fmtINR(s.sma200)}</b></span></div>
          <div class="kv"><span>Mon S3 / Ann S3</span><span>${fmtINR(s.monS3)} / ${fmtINR(s.annS3)}</span></div>
          <div class="kv"><span>RSI(14) / ADTV</span><span>${s.rsi ?? "—"} / ₹${s.adtvCr}Cr</span></div>
          <div class="kv"><span>Trail -25% Stop</span><b class="amber">${fmtINR(s.trail25Stop)}</b></div>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-primary" id="dPinBtn" type="button">${state.pins[s.symbol] ? "★ Unpin" : "☆ Pin to Watchlist"}</button>
        <a class="btn btn-secondary" href="https://www.screener.in/company/${encodeURIComponent(s.symbol)}/consolidated/" target="_blank" rel="noopener">Screener.in ↗</a>
        <a class="btn btn-secondary" href="https://in.tradingview.com/chart/?symbol=NSE%3A${encodeURIComponent(s.symbol)}" target="_blank" rel="noopener">TradingView ↗</a>
      </div>`;
    el("drawerBackdrop").classList.remove("hidden"); el("drawer").classList.remove("hidden");
    el("closeDrawerBtn").onclick = () => { el("drawerBackdrop").classList.add("hidden"); el("drawer").classList.add("hidden"); };
    el("dPinBtn").onclick = () => { if (state.pins[s.symbol]) delete state.pins[s.symbol]; else state.pins[s.symbol] = { at: DATA.dataAsOf }; saveJson(PINS_KEY, state.pins); openDrawer(s.symbol); render(); };
  }

  function render() {
    if (!DATA) { el("asOfBadge").textContent = "Missing data/momentum_data.js"; return; }
    const rows = filtered();
    updateKpis(rows);
    el("filterBar").classList.toggle("hidden", state.tab === "watch");
    const vc = el("viewContainer");
    if (state.tab === "enter") vc.innerHTML = renderEnterTab(rows);
    else if (state.tab === "all") vc.innerHTML = renderAllTable(rows);
    else if (state.tab === "map") vc.innerHTML = renderMapTable(rows);
    else {
      vc.innerHTML = renderWatchTab();
      const form = el("journalForm");
      if (form) form.onsubmit = (e) => {
        e.preventDefault();
        state.journal.unshift({ sym: el("jSym").value.trim().toUpperCase(), date: el("jDate").value, price: Number(el("jPrice").value), qty: Number(el("jQty").value), notes: el("jNotes").value.trim() });
        saveJson(JOURNAL_KEY, state.journal); render();
      };
    }
  }

  function init() {
    const theme = localStorage.getItem(THEME_KEY) || "dark";
    document.documentElement.setAttribute("data-theme", theme);
    el("themeBtn").textContent = theme === "dark" ? "☀" : "☾";

    const inds = Array.from(new Set(ALL.map((s) => s.industry))).sort();
    el("industrySelect").innerHTML = `<option value="all">All Industries (${inds.length})</option>` + inds.map((i) => `<option value="${esc(i)}">${esc(i)}</option>`).join("");

    document.querySelectorAll(".nav-tab").forEach((b) => b.onclick = () => {
      state.tab = b.dataset.tab;
      document.querySelectorAll(".nav-tab").forEach((x) => x.classList.toggle("active", x.dataset.tab === state.tab));
      render();
    });
    const bindPills = (id, k) => el(id).querySelectorAll(".pill").forEach((p) => p.onclick = () => {
      el(id).querySelectorAll(".pill").forEach((x) => x.classList.remove("active"));
      p.classList.add("active"); state[k] = p.dataset.val; render();
    });
    bindPills("horizonFilter", "horizon");
    bindPills("stageFilter", "stage");
    bindPills("tierFilter", "tier");

    el("industrySelect").onchange = (e) => { state.industry = e.target.value; render(); };
    el("sortSelect").onchange = (e) => { state.sort = e.target.value; render(); };
    el("chkAbove200").onchange = (e) => { state.above200 = e.target.checked; render(); };
    el("chkRsiReset").onchange = (e) => { state.rsiReset = e.target.checked; render(); };
    el("searchInput").oninput = (e) => { state.search = e.target.value; render(); };

    el("themeBtn").onclick = () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next); localStorage.setItem(THEME_KEY, next);
      el("themeBtn").textContent = next === "dark" ? "☀" : "☾";
    };
    el("guideBtn").onclick = () => el("guideBackdrop").classList.remove("hidden");
    el("closeGuideBtn").onclick = () => el("guideBackdrop").classList.add("hidden");
    el("guideBackdrop").onclick = (e) => { if (e.target === el("guideBackdrop")) el("guideBackdrop").classList.add("hidden"); };
    el("drawerBackdrop").onclick = () => { el("drawerBackdrop").classList.add("hidden"); el("drawer").classList.add("hidden"); };

    el("exportBtn").onclick = () => {
      const hdr = ["Symbol", "Tier", "Industry", "Horizons", "Stage", "MomScore", "EntryScore", "Price", "3Y%", "2Y%", "1Y%", "6M%", "52WDD%", "RSI", "ADTV_Cr", "Supports", "ActionPlan"];
      const lines = [hdr.join(","), ...filtered().map((s) => [s.symbol, s.tier, `"${s.industry}"`, s.horizons.join("|"), s.stage, s.momScore, s.entryScore, s.price, s.ret3y ?? "", s.ret2y ?? "", s.ret1y ?? "", s.ret6m ?? "", s.dd52h ?? "", s.rsi ?? "", s.adtvCr, `"${s.supports.join("|")}"`, `"${s.actionPlan.replace(/"/g, '""')}"`].join(","))];
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" })); a.download = `momentum_pullback_${DATA.dataAsOf}.csv`; a.click();
    };

    document.body.addEventListener("click", (e) => {
      const pin = e.target.closest("[data-pin]");
      if (pin) { e.stopPropagation(); const sym = pin.dataset.pin; if (state.pins[sym]) delete state.pins[sym]; else state.pins[sym] = { at: DATA.dataAsOf }; saveJson(PINS_KEY, state.pins); render(); return; }
      const del = e.target.closest("[data-del]");
      if (del) { e.stopPropagation(); state.journal.splice(Number(del.dataset.del), 1); saveJson(JOURNAL_KEY, state.journal); render(); return; }
      const pre = e.target.closest("[data-prefill]");
      if (pre) { e.stopPropagation(); const s = BY_SYM.get(pre.dataset.prefill); el("jSym").value = pre.dataset.prefill; el("jPrice").value = s?.price ?? ""; el("jQty").focus(); return; }
      const card = e.target.closest("[data-sym]");
      if (card) openDrawer(card.dataset.sym);
    });

    render();
  }

  init();
})();
