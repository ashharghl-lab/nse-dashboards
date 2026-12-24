(() => {
  const DATA = window.BREAKOUT_DATA;
  const THEME_KEY = "bv_theme_v1";
  const PINS_KEY = "bv_pins_v1";
  const JOURNAL_KEY = "bv_journal_v1";

  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtINR = (n) => (n == null || !Number.isFinite(n) ? "—" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: n < 100 ? 2 : 0 }));
  const fmtPct = (n) => (n == null || !Number.isFinite(n) ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(1)}%`);
  const clsSign = (n) => (n == null ? "muted" : n > 0 ? "emerald" : n < 0 ? "rose" : "muted");

  function loadJson(k, fb) { try { return JSON.parse(localStorage.getItem(k) || "null") ?? fb; } catch { return fb; } }
  function saveJson(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }

  const state = {
    tab: "fresh",
    sigType: "all",
    tier: "all",
    industry: "all",
    delivOnly: false,
    multiOnly: false,
    sort: "newest",
    search: "",
    pins: loadJson(PINS_KEY, {}),
    journal: loadJson(JOURNAL_KEY, []),
  };

  const ALL = DATA?.stocks || [];
  const BY_SYM = new Map(ALL.map((s) => [s.symbol, s]));

  function typeBadge(type, lbl) {
    const cls = type === "VCP_BO" ? "b-vcp" : type === "POCKET_PIVOT" ? "b-pkt" : "b-bo";
    const ic = type === "VCP_BO" ? "🟢" : type === "POCKET_PIVOT" ? "🟣" : "🟡";
    return `<span class="badge ${cls}">${ic} ${esc(lbl)}</span>`;
  }

  function applyFilters(rows) {
    const q = state.search.trim().toLowerCase();
    let list = rows.filter((s) => {
      if (state.sigType !== "all" && s.latestSig?.type !== state.sigType && !s.sigTypes?.includes(state.sigType)) return false;
      if (state.tier !== "all" && s.tier !== state.tier) return false;
      if (state.industry !== "all" && s.industry !== state.industry) return false;
      if (state.delivOnly && !(s.delAccum || s.latestSig?.delAccum)) return false;
      if (state.multiOnly && (s.sigTypes?.length || 0) < 2) return false;
      if (q && !(s.symbol.toLowerCase().includes(q) || s.companyName.toLowerCase().includes(q) || s.industry.toLowerCase().includes(q))) return false;
      return true;
    });
    const desc = (a, b) => (b ?? -1e9) - (a ?? -1e9);
    const asc = (a, b) => (a ?? 1e9) - (b ?? 1e9);
    list.sort((a, b) => {
      switch (state.sort) {
        case "score": return desc(a.score, b.score);
        case "retDesc": return desc(a.latestSig?.retPct, b.latestSig?.retPct);
        case "relVol": return desc(a.latestSig?.relVol ?? a.latestRelVol, b.latestSig?.relVol ?? b.latestRelVol);
        case "delNow": return desc(a.latestSig?.trigDelPct ?? a.delNow, b.latestSig?.trigDelPct ?? b.delNow);
        case "tight": return asc(a.rng20Pct, b.rng20Pct);
        default: return asc(a.latestSig?.daysAgo ?? 999, b.latestSig?.daysAgo ?? 999) || desc(a.score, b.score);
      }
    });
    return list;
  }

  function updateKpis() {
    if (!DATA) return;
    el("asOfBadge").textContent = `As of ${DATA.dataAsOf} · Nifty 50 ${fmtINR(DATA.niftyPrice)}`;
    const c = DATA.counts;
    el("kFresh").textContent = c.fresh10d;
    el("kVcp").textContent = c.vcpCount;
    el("kPkt").textContent = c.pocketCount;
    el("kBo").textContent = c.bo52Count;
    el("kCoil").textContent = c.coilingCount;
    el("kAccum").textContent = c.accumCount;
    el("kDelDays").textContent = `${c.deliveryDays} NSE days cached`;

    el("cntFresh").textContent = applyFilters(ALL.filter((s) => s.latestSig && s.latestSig.daysAgo <= 10)).length;
    el("cntMatrix").textContent = applyFilters(ALL.filter((s) => s.latestSig)).length;
    el("cntCoil").textContent = applyFilters(ALL.filter((s) => s.coiling)).length;
    el("cntAccum").textContent = applyFilters(ALL.filter((s) => s.stealthAccum || s.delAccum)).length;
    el("cntJournal").textContent = state.journal.length + Object.keys(state.pins).filter((k) => !state.journal.some((j) => j.sym === k)).length;
  }

  function renderCard(s) {
    const sig = s.latestSig;
    const cls = sig.type === "VCP_BO" ? "" : sig.type === "POCKET_PIVOT" ? "pkt" : "bo";
    return `<article class="sig-card ${cls}" data-sym="${esc(s.symbol)}">
      <div class="sc-top">
        <div>
          <div class="sc-sym">${esc(s.symbol)} <span class="badge b-ext">${esc(s.tier.replace(" 150","").replace(" 250","").replace(" 100",""))}</span></div>
          <div class="sc-sub">${esc(s.companyName)} · ${esc(s.industry)}</div>
        </div>
        <div style="text-align:right">
          <div style="font-size:14.5px;font-weight:800">${fmtINR(s.price)}</div>
          <div class="small ${clsSign(sig.retPct)}"><b>${fmtPct(sig.retPct)}</b> vs BO</div>
        </div>
      </div>
      <div class="tags">
        ${typeBadge(sig.type, sig.label)}
        ${s.sigTypes.length >= 2 ? `<span class="badge b-vcp">★ ${s.sigTypes.length} Signals</span>` : ""}
        ${sig.delAccum ? `<span class="badge b-del">Del ${sig.trigDelPct}%${sig.delRatio ? ` (${sig.delRatio}x)` : ""}</span>` : ""}
        <span class="badge b-ext">${esc(sig.date)} (${sig.daysAgo}d)</span>
      </div>
      <div class="sc-stats">
        <div class="sbox"><span class="k">Entry ₹</span><strong>${fmtINR(sig.entryPrice)}</strong></div>
        <div class="sbox"><span class="k">Rel Vol</span><strong class="cyan">${sig.relVol}x</strong></div>
        <div class="sbox"><span class="k">20D Base</span><strong>${sig.baseRange20Pct}%</strong></div>
        <div class="sbox"><span class="k">Trail -25%</span><strong class="amber">${fmtINR(sig.trail25)}</strong></div>
      </div>
    </article>`;
  }

  function renderFresh() {
    const rows = applyFilters(ALL.filter((s) => s.latestSig && s.latestSig.daysAgo <= 10));
    const groups = [
      { key: "VCP_BO", title: "🟢 VCP Tight-Base Breakouts (23.5% pre / 21.8% post-tax · -17.6% DD)" },
      { key: "POCKET_PIVOT", title: "🟣 Tight-Base Pocket Pivots (24.4% pre · -14.7% DD · 1.66 Calmar)" },
      { key: "BO_52WH", title: "🟡 52-Week High Breakouts (24.2% pre / 22.8% post-tax >365d)" },
    ];
    const html = groups.map((g) => {
      const items = rows.filter((s) => s.latestSig.type === g.key).slice(0, 30);
      if (!items.length) return "";
      return `<div class="sec-block"><h3>${g.title} <span class="tab-count">${items.length}</span></h3><div class="sig-grid">${items.map(renderCard).join("")}</div></div>`;
    }).join("");
    return html ? `<div class="sec-wrap">${html}</div>` : `<div class="empty-state">No fresh breakouts in the last 10 trading days match your filters. Check <b>Active Tracking Matrix</b> or <b>Coiling Pre-Breakout</b>.</div>`;
  }

  function renderMatrix() {
    const rows = applyFilters(ALL.filter((s) => s.latestSig));
    if (!rows.length) return `<div class="empty-state">No active breakout signals match your filters.</div>`;
    return `<div class="card"><div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th class="sticky">Stock / Sector</th><th>Signal</th><th>Fired</th>
        <th class="num">Entry ₹</th><th class="num">Live ₹</th><th class="num">Ret %</th><th class="num">Peak %</th><th class="num">Max DD</th>
        <th class="num">Rel Vol</th><th class="num">Deliv %</th><th class="num">20D Base</th><th class="num">Trail -25%</th><th>Status</th><th></th>
      </tr></thead>
      <tbody>${rows.slice(0, 220).map((s) => {
        const sig = s.latestSig, pinned = Boolean(state.pins[s.symbol]);
        const stCls = sig.status.includes("Stop") ? "b-bad" : sig.status.includes("<") ? "b-bo" : sig.status.includes("Fresh") ? "b-vcp" : "b-ext";
        return `<tr data-sym="${esc(s.symbol)}">
          <td class="sticky"><b>${esc(s.symbol)}</b><div class="small muted">${esc(s.tier)} · ${esc(s.industry)}</div></td>
          <td>${typeBadge(sig.type, sig.label)}${s.sigTypes.length >= 2 ? ` <span class="badge b-vcp">+${s.sigTypes.length - 1}</span>` : ""}</td>
          <td class="small">${esc(sig.date)}<div class="muted">${sig.daysAgo}d ago</div></td>
          <td class="num">${fmtINR(sig.entryPrice)}</td>
          <td class="num">${fmtINR(s.price)}</td>
          <td class="num ${clsSign(sig.retPct)}"><b>${fmtPct(sig.retPct)}</b></td>
          <td class="num emerald">${fmtPct(sig.peakPct)}</td>
          <td class="num rose">${fmtPct(sig.maxDD)}</td>
          <td class="num cyan">${sig.relVol}x</td>
          <td class="num ${sig.delAccum ? "emerald" : ""}">${sig.trigDelPct != null ? sig.trigDelPct + "%" : "—"}</td>
          <td class="num">${sig.baseRange20Pct}%</td>
          <td class="num muted">${fmtINR(sig.trail25)}</td>
          <td><span class="badge ${stCls}">${esc(sig.status)}</span></td>
          <td><button class="pin-btn ${pinned ? "pinned" : ""}" data-pin="${esc(s.symbol)}" type="button">${pinned ? "★" : "☆"}</button></td>
        </tr>`;
      }).join("")}</tbody>
    </table></div></div>`;
  }

  function renderCoil() {
    const rows = applyFilters(ALL.filter((s) => s.coiling)).sort((a, b) => (a.rng20Pct ?? 99) - (b.rng20Pct ?? 99));
    if (!rows.length) return `<div class="empty-state">No tight coiling pre-breakout bases match your filters right now.</div>`;
    return `<div class="card"><div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th class="sticky">Stock / Sector</th><th class="num">Score</th><th class="num">Price ₹</th><th class="num">Watch BO ₹</th>
        <th class="num">20D Base</th><th class="num">Vol Ratio</th><th class="num">52W DD</th><th class="num">NSE Deliv %</th><th class="num">1Y Ret</th><th class="num">ADTV Cr</th><th></th>
      </tr></thead>
      <tbody>${rows.slice(0, 180).map((s) => `<tr data-sym="${esc(s.symbol)}">
        <td class="sticky"><b>${esc(s.symbol)}</b><div class="small muted">${esc(s.tier)} · ${esc(s.industry)}</div></td>
        <td class="num emerald"><b>${Math.round(s.score)}</b></td>
        <td class="num">${fmtINR(s.price)}</td>
        <td class="num cyan"><b>${fmtINR(s.pivotToWatch)}</b></td>
        <td class="num ${s.rng20Pct <= 8 ? "emerald" : ""}"><b>${s.rng20Pct}%</b></td>
        <td class="num">${s.volContract ?? "—"}</td>
        <td class="num amber">${fmtPct(s.dd52h)}</td>
        <td class="num ${s.delAccum ? "emerald" : ""}">${s.delNow != null ? `${s.delNow}%${s.delRatio ? ` (${s.delRatio}x)` : ""}` : "—"}</td>
        <td class="num ${clsSign(s.ret12m)}">${fmtPct(s.ret12m)}</td>
        <td class="num">${s.adtvCr}</td>
        <td><button class="pin-btn ${state.pins[s.symbol] ? "pinned" : ""}" data-pin="${esc(s.symbol)}" type="button">${state.pins[s.symbol] ? "★" : "☆"}</button></td>
      </tr>`).join("")}</tbody>
    </table></div></div>`;
  }

  function renderAccum() {
    const rows = applyFilters(ALL.filter((s) => s.stealthAccum || s.delAccum)).sort((a, b) => (b.delRatio ?? b.delNow ?? 0) - (a.delRatio ?? a.delNow ?? 0));
    if (!rows.length) return `<div class="empty-state">No delivery accumulation spikes match your filters.</div>`;
    return `<div class="card"><div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th class="sticky">Stock / Sector</th><th>Setup</th><th class="num">Price ₹</th><th class="num">Day %</th>
        <th class="num">Deliv %</th><th class="num">15D Avg</th><th class="num">Deliv Spike</th><th class="num">Rel Vol</th><th class="num">20D Base</th><th class="num">200 DMA</th><th></th>
      </tr></thead>
      <tbody>${rows.slice(0, 180).map((s) => `<tr data-sym="${esc(s.symbol)}">
        <td class="sticky"><b>${esc(s.symbol)}</b><div class="small muted">${esc(s.tier)} · ${esc(s.industry)}</div></td>
        <td>${s.stealthAccum ? `<span class="badge b-del">Stealth Accum</span>` : s.latestSig ? typeBadge(s.latestSig.type, s.latestSig.label) : `<span class="badge b-ext">Watch</span>`}</td>
        <td class="num">${fmtINR(s.price)}</td>
        <td class="num ${clsSign(s.dayChgPct)}">${fmtPct(s.dayChgPct)}</td>
        <td class="num emerald"><b>${s.delNow != null ? s.delNow + "%" : "—"}</b></td>
        <td class="num muted">${s.delAvg != null ? s.delAvg + "%" : "—"}</td>
        <td class="num cyan"><b>${s.delRatio != null ? s.delRatio + "x" : "—"}</b></td>
        <td class="num">${s.latestRelVol ?? "—"}x</td>
        <td class="num">${s.rng20Pct}%</td>
        <td class="num ${s.above200 ? "emerald" : "rose"}">${fmtINR(s.sma200)}</td>
        <td><button class="pin-btn ${state.pins[s.symbol] ? "pinned" : ""}" data-pin="${esc(s.symbol)}" type="button">${state.pins[s.symbol] ? "★" : "☆"}</button></td>
      </tr>`).join("")}</tbody>
    </table></div></div>`;
  }

  function renderJournal() {
    const today = new Date();
    const posRows = state.journal.map((j, idx) => {
      const s = BY_SYM.get(j.sym), px = s?.price ?? j.price;
      const pnlPct = ((px / j.price) - 1) * 100;
      const days = Math.max(0, Math.floor((today - new Date(j.date)) / 86400000));
      const trail = Math.max(j.price, s?.hi52 ?? px, px) * 0.75;
      return `<tr data-sym="${esc(j.sym)}">
        <td><b>${esc(j.sym)}</b></td><td>${esc(j.date)}</td><td class="num">${days}d</td>
        <td><span class="badge ${days > 365 ? "b-vcp" : "b-bo"}">${days > 365 ? "LTCG 12.5%" : `STCG (${366 - days}d)`}</span></td>
        <td class="num">${fmtINR(j.price)}</td><td class="num">${fmtINR(px)}</td><td class="num">${j.qty}</td>
        <td class="num ${clsSign(pnlPct)}"><b>${fmtPct(pnlPct)}</b></td><td class="num muted">${fmtINR(trail)}</td>
        <td class="small muted">${esc(j.notes || "—")}</td>
        <td><button class="pin-btn" data-del="${idx}" type="button">✕</button></td>
      </tr>`;
    }).join("");
    const pinRows = Object.keys(state.pins).filter((k) => !state.journal.some((j) => j.sym === k)).map((sym) => {
      const s = BY_SYM.get(sym); if (!s) return "";
      return `<tr data-sym="${esc(sym)}"><td><b>${esc(sym)}</b> <span class="badge b-bo">Pin</span></td><td colspan="2" class="small muted">Watch</td>
        <td>${s.latestSig ? typeBadge(s.latestSig.type, s.latestSig.label) : `<span class="badge b-del">Coil/Accum</span>`}</td>
        <td class="num">—</td><td class="num">${fmtINR(s.price)}</td><td colspan="3" class="small muted">20D Base ${s.rng20Pct}% · Del ${s.delNow ?? "—"}%</td>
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
        <input id="jNotes" class="search-input" placeholder="Breakout note" style="width:200px" />
        <button class="btn btn-primary" type="submit">+ Log Buy</button>
      </form>
      <table class="data-table">
        <thead><tr><th>Symbol</th><th>Date</th><th class="num">Days</th><th>Tax Band</th><th class="num">Buy ₹</th><th class="num">Live ₹</th><th class="num">Qty</th><th class="num">P&amp;L %</th><th class="num">Trail -25%</th><th>Note</th><th></th></tr></thead>
        <tbody>${posRows}${pinRows || (posRows ? "" : `<tr><td colspan="11" class="empty-state">Pin breakout setups with ☆ or log a buy above.</td></tr>`)}</tbody>
      </table>
    </div></div>`;
  }

  function renderSpark(arr, s) {
    if (!arr || arr.length < 5) return "";
    const w = 500, h = 130, pad = 10;
    const refs = [s.sma50, s.sma200, s.hi52, s.pivotToWatch].filter(Number.isFinite);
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
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="display:block;background:var(--bg);border-radius:8px">
      ${rl(s.hi52, "#f59e0b", "52WH")}${rl(s.sma50, "#22d3ee", "50D")}${rl(s.sma200, "#a78bfa", "200D")}
      <path d="${d}" fill="none" stroke="#10b981" stroke-width="2" />
      <circle cx="${x(arr.length - 1)}" cy="${y(arr.at(-1))}" r="3.5" fill="#10b981" />
    </svg>`;
  }

  function openDrawer(sym) {
    const s = BY_SYM.get(sym); if (!s) return;
    el("drawerContent").innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:1px solid var(--border);padding-bottom:11px;margin-bottom:12px">
        <div>
          <h2 style="margin:0;font-size:20px">${esc(s.symbol)} <span class="badge b-ext">${esc(s.tier)}</span></h2>
          <div class="muted small">${esc(s.companyName)} · ${esc(s.industry)}</div>
          <div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap">
            ${s.latestSig ? typeBadge(s.latestSig.type, s.latestSig.label) : `<span class="badge b-del">Coiling / Accum</span>`}
            ${s.delAccum ? `<span class="badge b-del">Smart Deliv ${s.delNow}%</span>` : ""}
          </div>
        </div>
        <button id="closeDrawerBtn" class="btn btn-icon" type="button">✕</button>
      </div>
      <div class="d-sec"><h3>75-Day Price vs 52WH, 50 DMA &amp; 200 DMA</h3>${renderSpark(s.spark, s)}</div>
      <div class="d-2col">
        <div class="d-sec"><h3>Breakout &amp; Base Metrics</h3>
          <div class="kv"><span>Live Price / 52WH</span><span><b>${fmtINR(s.price)}</b> / ${fmtINR(s.hi52)}</span></div>
          <div class="kv"><span>20D Base Range</span><b>${s.rng20Pct}%</b></div>
          <div class="kv"><span>Vol Contraction (10/50)</span><span>${s.volContract ?? "—"}</span></div>
          <div class="kv"><span>50 / 200 DMA</span><span>${fmtINR(s.sma50)} / ${fmtINR(s.sma200)}</span></div>
          <div class="kv"><span>Trail -25% Stop</span><b class="amber">${fmtINR(s.trail25Stop)}</b></div>
        </div>
        <div class="d-sec"><h3>Volume, Delivery &amp; Quality</h3>
          <div class="kv"><span>NSE Delivery %</span><b class="${s.delAccum ? "emerald" : ""}">${s.delNow != null ? `${s.delNow}% (avg ${s.delAvg ?? "—"}%)` : "—"}</b></div>
          <div class="kv"><span>Deliv Spike Ratio</span><span class="cyan">${s.delRatio != null ? s.delRatio + "x" : "—"}</span></div>
          <div class="kv"><span>ADTV / 1Y Ret</span><span>₹${s.adtvCr}Cr / ${fmtPct(s.ret12m)}</span></div>
          <div class="kv"><span>ROCE / PAT 3Y</span><span>${s.roce != null ? s.roce + "%" : "—"} / ${s.pat3y != null ? s.pat3y + "%" : "—"}</span></div>
          <div class="kv"><span>Mcap</span><span>${s.mcapCr != null ? "₹" + Math.round(s.mcapCr).toLocaleString("en-IN") + " Cr" : "—"}</span></div>
        </div>
      </div>
      ${s.recentSignals?.length ? `<div class="d-sec"><h3>Recent Signals (Last 60 Trading Days)</h3>${s.recentSignals.map((x) => `<div class="kv"><span>${typeBadge(x.type, x.label)} ${esc(x.date)}</span><span class="${clsSign(x.retPct)}">₹${x.entryPrice} → <b>${fmtPct(x.retPct)}</b> (${x.relVol}x vol)</span></div>`).join("")}</div>` : ""}
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-primary" id="dPinBtn" type="button">${state.pins[s.symbol] ? "★ Unpin" : "☆ Pin"}</button>
        <a class="btn btn-secondary" href="https://www.screener.in/company/${encodeURIComponent(s.symbol)}/consolidated/" target="_blank" rel="noopener">Screener.in ↗</a>
        <a class="btn btn-secondary" href="https://in.tradingview.com/chart/?symbol=NSE%3A${encodeURIComponent(s.symbol)}" target="_blank" rel="noopener">TradingView ↗</a>
      </div>`;
    el("drawerBackdrop").classList.remove("hidden"); el("drawer").classList.remove("hidden");
    el("closeDrawerBtn").onclick = () => { el("drawerBackdrop").classList.add("hidden"); el("drawer").classList.add("hidden"); };
    el("dPinBtn").onclick = () => { if (state.pins[s.symbol]) delete state.pins[s.symbol]; else state.pins[s.symbol] = { at: DATA.dataAsOf }; saveJson(PINS_KEY, state.pins); openDrawer(s.symbol); render(); };
  }

  function render() {
    if (!DATA) { el("asOfBadge").textContent = "Missing data/breakout_data.js"; return; }
    updateKpis();
    el("filterBar").classList.toggle("hidden", state.tab === "journal");
    const vc = el("viewContainer");
    if (state.tab === "fresh") vc.innerHTML = renderFresh();
    else if (state.tab === "matrix") vc.innerHTML = renderMatrix();
    else if (state.tab === "coil") vc.innerHTML = renderCoil();
    else if (state.tab === "accum") vc.innerHTML = renderAccum();
    else {
      vc.innerHTML = renderJournal();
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
    bindPills("typeFilter", "sigType");
    bindPills("tierFilter", "tier");

    el("industrySelect").onchange = (e) => { state.industry = e.target.value; render(); };
    el("sortSelect").onchange = (e) => { state.sort = e.target.value; render(); };
    el("chkDeliv").onchange = (e) => { state.delivOnly = e.target.checked; render(); };
    el("chkMulti").onchange = (e) => { state.multiOnly = e.target.checked; render(); };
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
      const rows = applyFilters(ALL);
      const hdr = ["Symbol", "Tier", "Industry", "LatestSignal", "SigDate", "Entry", "Price", "Ret%", "RelVol", "Deliv%", "DelivRatio", "Base20D%", "Coiling", "Trail25"];
      const lines = [hdr.join(","), ...rows.map((s) => [s.symbol, s.tier, `"${s.industry}"`, s.latestSig?.type ?? "", s.latestSig?.date ?? "", s.latestSig?.entryPrice ?? "", s.price, s.latestSig?.retPct ?? "", s.latestSig?.relVol ?? s.latestRelVol ?? "", s.latestSig?.trigDelPct ?? s.delNow ?? "", s.delRatio ?? "", s.rng20Pct ?? "", s.coiling, s.trail25Stop ?? ""].join(","))];
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" })); a.download = `breakout_vcp_${DATA.dataAsOf}.csv`; a.click();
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
