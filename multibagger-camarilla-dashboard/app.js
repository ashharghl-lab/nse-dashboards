(() => {
  const DATA = window.MULTIBAGGER_DATA;
  const THEME_KEY = "mb_theme_v1";
  const JOURNAL_KEY = "mb_journal_v1";
  const CSV_OVERRIDE_KEY = "mb_csv_overrides_v1";

  const state = {
    tab: "radar",
    signal: "all",
    tier: "all",
    sectorTrack: "all",
    industry: "all",
    fundOnly: false,
    above200: false,
    sweetMcap: false,
    liquid: false,
    search: "",
    sort: "actionScore",
    screenerLimit: 80,
    csvOverrides: loadJson(CSV_OVERRIDE_KEY, {}),
    journal: loadJson(JOURNAL_KEY, []),
  };

  function loadJson(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; } catch { return fallback; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n, d = 1) => (n == null || !Number.isFinite(n) ? "—" : Number(n).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: 0 }));
  const fmtPrice = (n) => (n == null || !Number.isFinite(n) ? "—" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: n < 100 ? 2 : 0 }));
  const fmtPct = (n, plus = true) => (n == null || !Number.isFinite(n) ? "—" : `${plus && n > 0 ? "+" : ""}${n.toFixed(1)}%`);
  const clsSign = (n) => (n == null ? "muted" : n > 0 ? "emerald" : n < 0 ? "rose" : "muted");

  const SIG_META = {
    PRIME_BUY: { label: "Prime Buy", cls: "b-prime", icon: "🟢" },
    ANN_S3_BUY: { label: "Ann S3 Buy", cls: "b-ann", icon: "🔵" },
    MON_S3_PULLBACK: { label: "Mon S3 Pull", cls: "b-mon", icon: "🟣" },
    WATCH_S3: { label: "Watch S3", cls: "b-watch", icon: "🟡" },
    TRENDING: { label: "Trending", cls: "b-trend", icon: "⚪" },
    EXTENDED: { label: "Hold >R3", cls: "b-ext", icon: "🟠" },
    AVOID: { label: "Avoid", cls: "b-avoid", icon: "🔴" },
  };

  function badgeSignal(sig) {
    const m = SIG_META[sig] || { label: sig, cls: "b-trend", icon: "" };
    return `<span class="badge ${m.cls}">${m.icon} ${esc(m.label)}</span>`;
  }
  function scorePill(v) {
    if (v == null || !Number.isFinite(v)) return `<span class="score-pill sp-na">—</span>`;
    const cls = v >= 70 ? "sp-hi" : v >= 55 ? "sp-mid" : v >= 40 ? "sp-warn" : "sp-lo";
    return `<span class="score-pill ${cls}">${Math.round(v)}</span>`;
  }

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function r2(v) { return Number.isFinite(v) ? Number(v.toFixed(2)) : null; }

  // Recompute multibagger score identically to fetch_multibagger.mjs when CSV overrides are loaded
  function recomputeFundamentalScore(s, f) {
    if (!f) return { score: null, notes: [] };
    let pts = 0; const notes = [];
    const mc = f.mcapCr;
    if (mc != null) {
      if (mc >= 500 && mc <= 10000) { pts += 15; notes.push("Sweet-spot ₹500–10k Cr"); }
      else if (mc > 10000 && mc <= 25000) pts += 11;
      else if (mc > 25000 && mc <= 50000) pts += 6;
      else if (mc < 500 && mc > 0) { pts += 8; notes.push("Sub-₹500Cr microcap risk"); }
      else pts += 2;
    }
    if (s.isLender) {
      const roe = f.roe ?? f.roe3y;
      if (roe != null) pts += roe >= 18 ? 20 : roe >= 15 ? 16 : roe >= 12 ? 9 : 2;
      const s3 = f.sales3y ?? f.salesTtm;
      if (s3 != null) pts += s3 >= 20 ? 15 : s3 >= 15 ? 12 : s3 >= 10 ? 7 : 2;
      const p3 = f.pat3y ?? f.patTtm;
      if (p3 != null) pts += p3 >= 25 ? 15 : p3 >= 18 ? 12 : p3 >= 12 ? 7 : 2;
      if (f.qPatYoY != null) pts += f.qPatYoY >= 20 ? 10 : f.qPatYoY >= 10 ? 6 : f.qPatYoY >= 0 ? 3 : 0;
      if (f.peg != null) pts += f.peg <= 1.0 ? 12 : f.peg <= 1.5 ? 8 : f.peg <= 2.2 ? 4 : 0;
      if (f.instChg3q != null) pts += f.instChg3q >= 2 ? 7 : f.instChg3q >= 0.3 ? 4 : f.instChg3q < -2 ? -2 : 0;
      if (f.promoterPct != null) pts += f.promoterPct >= 35 ? 6 : f.promoterPct >= 20 ? 3 : 0;
      if (f.pledgedPct != null && f.pledgedPct > 20) { pts -= 15; notes.push(`High pledge ${f.pledgedPct}%`); }
      if (f.gnpa != null && f.gnpa > 3) { pts -= 10; notes.push(`GNPA ${f.gnpa}%`); }
    } else {
      if (f.roce != null) pts += f.roce >= 22 ? 16 : f.roce >= 16 ? 13 : f.roce >= 12 ? 7 : 2;
      if (f.roe != null) pts += f.roe >= 20 ? 8 : f.roe >= 15 ? 6 : f.roe >= 12 ? 3 : 0;
      if (f.sales3y != null) pts += f.sales3y >= 20 ? 10 : f.sales3y >= 15 ? 8 : f.sales3y >= 10 ? 4 : 0;
      if (f.pat3y != null) pts += f.pat3y >= 25 ? 10 : f.pat3y >= 20 ? 8 : f.pat3y >= 12 ? 4 : 0;
      if (f.qPatYoY != null) pts += f.qPatYoY >= 25 ? 10 : f.qPatYoY >= 15 ? 7 : f.qPatYoY >= 0 ? 3 : -2;
      if (f.pat3y != null && f.sales3y != null && f.pat3y > f.sales3y + 5 && f.pat3y >= 18) { pts += 4; notes.push("Operating leverage"); }
      if (f.debtToEquity != null) pts += f.debtToEquity <= 0.2 ? 9 : f.debtToEquity <= 0.5 ? 7 : f.debtToEquity <= 1.0 ? 3 : -4;
      if (f.cfoPat3y != null) pts += f.cfoPat3y >= 0.85 ? 8 : f.cfoPat3y >= 0.5 ? 4 : -5;
      if (f.peg != null) pts += f.peg <= 1.0 ? 8 : f.peg <= 1.5 ? 6 : f.peg <= 2.2 ? 3 : 0;
      if (f.promoterPct != null) pts += f.promoterPct >= 50 ? 6 : f.promoterPct >= 40 ? 4 : f.promoterPct >= 25 ? 2 : 0;
      if (f.instChg3q != null) pts += f.instChg3q >= 1.5 ? 4 : f.instChg3q >= 0.2 ? 2 : 0;
      if (f.pledgedPct != null && f.pledgedPct > 15) { pts -= 18; notes.push(`High pledge ${f.pledgedPct}%`); }
      if (f.cfoPat3y != null && f.cfoPat3y < 0.4) notes.push(`Weak CFO/PAT (${f.cfoPat3y}x)`);
    }
    return { score: r2(clamp(pts, 0, 100)), notes };
  }

  let ALL_STOCKS = [];
  const BY_SYM = new Map();

  function buildStocks() {
    if (!DATA?.stocks) return;
    ALL_STOCKS = DATA.stocks.map((raw) => {
      const ov = state.csvOverrides[raw.symbol];
      const mergedF = ov ? { ...(raw.fundamentals || {}), ...ov, source: "screener CSV (merged)" } : raw.fundamentals;
      let mbScore = raw.mbScore, mbNotes = raw.mbNotes || [], actionScore = raw.actionScore;
      if (ov && mergedF) {
        const res = recomputeFundamentalScore(raw, mergedF);
        mbScore = res.score; mbNotes = res.notes;
        actionScore = mbScore != null ? r2(mbScore * 0.55 + raw.timingScore * 0.45) : r2(clamp(raw.timingScore * 0.55 + (raw.momPctRank ?? 50) * 0.20, 0, 75));
      }
      const s = { ...raw, fundamentals: mergedF, mbScore, mbNotes, actionScore };
      BY_SYM.set(s.symbol, s);
      return s;
    });
  }

  function applyFilters() {
    const q = state.search.trim().toLowerCase();
    let list = ALL_STOCKS.filter((s) => {
      if (state.signal === "ACTIONABLE" && !["PRIME_BUY", "ANN_S3_BUY", "MON_S3_PULLBACK"].includes(s.signal)) return false;
      else if (state.signal !== "all" && state.signal !== "ACTIONABLE" && s.signal !== state.signal) return false;
      if (state.tier !== "all" && s.tier !== state.tier) return false;
      if (state.sectorTrack === "lender" && !s.isLender) return false;
      if (state.sectorTrack === "non_lender" && s.isLender) return false;
      if (state.industry !== "all" && s.industry !== state.industry) return false;
      if (state.fundOnly && !s.fundamentals) return false;
      if (state.above200 && !s.above200) return false;
      if (state.sweetMcap) {
        const mc = s.fundamentals?.mcapCr;
        if (mc == null || mc < 500 || mc > 10000) return false;
      }
      if (state.liquid && (s.adtvCr == null || s.adtvCr < 2)) return false;
      if (q && !(s.symbol.toLowerCase().includes(q) || s.companyName.toLowerCase().includes(q) || s.industry.toLowerCase().includes(q))) return false;
      return true;
    });

    const dir = (a, b) => (b ?? -1e9) - (a ?? -1e9);
    const dirAsc = (a, b) => (a ?? 1e9) - (b ?? 1e9);
    list.sort((a, b) => {
      switch (state.sort) {
        case "mbScore": return dir(a.mbScore, b.mbScore) || dir(a.actionScore, b.actionScore);
        case "timingScore": return dir(a.timingScore, b.timingScore) || dir(a.mbScore, b.mbScore);
        case "annDistS3": return dirAsc(Math.abs(a.ann?.distToS3Pct ?? 999), Math.abs(b.ann?.distToS3Pct ?? 999));
        case "monDistS3": return dirAsc(Math.abs(a.mon?.distToS3Pct ?? 999), Math.abs(b.mon?.distToS3Pct ?? 999));
        case "momPctRank": return dir(a.momPctRank, b.momPctRank);
        case "mcapAsc": return dirAsc(a.fundamentals?.mcapCr, b.fundamentals?.mcapCr);
        case "roce": return dir(a.isLender ? a.fundamentals?.roe : a.fundamentals?.roce, b.isLender ? b.fundamentals?.roe : b.fundamentals?.roce);
        case "qPatYoY": return dir(a.fundamentals?.qPatYoY, b.fundamentals?.qPatYoY);
        case "dd52h": return dirAsc(Math.abs((a.dd52h ?? -999) + 15), Math.abs((b.dd52h ?? -999) + 15));
        default: return dir(a.actionScore, b.actionScore);
      }
    });
    return list;
  }

  // Map live price to 0..100 position along 5 visual segments: <S4 (0-16), S4-S3 (16-32), S3-P (32-52), P-R3 (52-76), >R3 (76-100)
  function ladderPercent(px, lv) {
    if (!lv || px == null) return 50;
    if (px < lv.s4) {
      const span = Math.max(lv.s4 * 0.15, lv.s3 - lv.s4);
      return clamp(16 - ((lv.s4 - px) / span) * 14, 2, 16);
    }
    if (px < lv.s3) return 16 + ((px - lv.s4) / Math.max(0.01, lv.s3 - lv.s4)) * 16;
    if (px < lv.p) return 32 + ((px - lv.s3) / Math.max(0.01, lv.p - lv.s3)) * 20;
    if (px < lv.r3) return 52 + ((px - lv.p) / Math.max(0.01, lv.r3 - lv.p)) * 24;
    const span = Math.max(lv.r4 - lv.r3, lv.r3 * 0.1);
    return clamp(76 + ((px - lv.r3) / span) * 18, 76, 98);
  }

  function pinColor(px, lv) {
    if (!lv) return "#94a6c6";
    if (px < lv.s4) return "#f43f5e";
    if (px < lv.s3) return "#f59e0b";
    if (px < lv.p) return "#10b981";
    if (px < lv.r3) return "#22d3ee";
    return "#a78bfa";
  }

  function renderLadder(px, lv) {
    if (!lv) return `<span class="muted small">Insufficient history</span>`;
    const pct = ladderPercent(px, lv);
    const col = pinColor(px, lv);
    return `<div class="ladder" title="S4: ₹${lv.s4} | S3: ₹${lv.s3} | P: ₹${lv.p} | R3: ₹${lv.r3} | R4: ₹${lv.r4} | Prior Range: ${lv.rangePct}%">
      <div class="ladder-track">
        <i class="ladder-tick" style="left:16%"></i>
        <i class="ladder-tick" style="left:32%"></i>
        <i class="ladder-tick" style="left:52%"></i>
        <i class="ladder-tick" style="left:76%"></i>
        <span class="ladder-pin" style="left:${pct.toFixed(1)}%;background:${col}"></span>
      </div>
      <div class="ladder-labels"><span>S4 ₹${Math.round(lv.s4)}</span><span>S3 ₹${Math.round(lv.s3)}</span><span>P ₹${Math.round(lv.p)}</span><span>R3 ₹${Math.round(lv.r3)}</span></div>
    </div>`;
  }

  function renderSparkline(arr, s) {
    if (!arr || arr.length < 5) return `<div class="muted small">No sparkline</div>`;
    const w = 480, h = 110, pad = 8;
    const refs = [s.ann?.s3, s.mon?.s3, s.sma200].filter((x) => Number.isFinite(x));
    const min = Math.min(...arr, ...refs.filter((r) => r >= Math.min(...arr) * 0.85));
    const max = Math.max(...arr, ...refs.filter((r) => r <= Math.max(...arr) * 1.15));
    const rng = Math.max(0.01, max - min);
    const x = (i) => pad + (i / (arr.length - 1)) * (w - pad * 2);
    const y = (v) => h - pad - ((v - min) / rng) * (h - pad * 2);
    const d = arr.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    const lineRef = (val, color, lbl) => {
      if (!Number.isFinite(val) || val < min || val > max) return "";
      const yy = y(val).toFixed(1);
      return `<line x1="${pad}" y1="${yy}" x2="${w - pad}" y2="${yy}" stroke="${color}" stroke-dasharray="4,3" stroke-width="1" opacity="0.8"/>
              <text x="${w - pad}" y="${Math.max(10, Number(yy) - 3)}" fill="${color}" font-size="9.5" text-anchor="end">${lbl} ₹${Math.round(val)}</text>`;
    };
    const up = arr.at(-1) >= arr[0];
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="display:block">
      ${lineRef(s.sma200, "#f59e0b", "200D")}
      ${lineRef(s.ann?.s3, "#22d3ee", "Ann S3")}
      ${lineRef(s.mon?.s3, "#a78bfa", "Mon S3")}
      <path d="${d}" fill="none" stroke="${up ? "#10b981" : "#f43f5e"}" stroke-width="2" />
      <circle cx="${x(arr.length - 1)}" cy="${y(arr.at(-1))}" r="3.5" fill="${up ? "#10b981" : "#f43f5e"}" />
    </svg>`;
  }

  function updateKpis(filtered) {
    $("asOfBadge").textContent = `Data as of ${DATA.dataAsOf} · Nifty 50 ₹${fmt(DATA.niftyPrice, 0)}`;
    const c = ALL_STOCKS;
    const withF = c.filter((s) => s.fundamentals).length;
    $("kpiTotal").textContent = c.length;
    $("kpiFundSub").textContent = `${withF} w/ fundamentals`;
    $("kpiPrime").textContent = c.filter((s) => s.signal === "PRIME_BUY").length;
    $("kpiAnn").textContent = c.filter((s) => s.signal === "ANN_S3_BUY").length;
    $("kpiMon").textContent = c.filter((s) => s.signal === "MON_S3_PULLBACK").length;
    $("kpiWatch").textContent = c.filter((s) => s.signal === "WATCH_S3").length;
    $("kpiStrongMb").textContent = c.filter((s) => s.mbScore != null && s.mbScore >= 65).length;
    $("kpiAvoid").textContent = c.filter((s) => s.signal === "AVOID").length;

    const actionable = filtered.filter((s) => ["PRIME_BUY", "ANN_S3_BUY", "MON_S3_PULLBACK", "WATCH_S3"].includes(s.signal));
    $("cntRadar").textContent = actionable.length;
    $("cntScreener").textContent = filtered.length;
    $("cntMatrix").textContent = filtered.length;
    $("cntWatch").textContent = filtered.filter((s) => s.above200 && ((s.ann && s.ann.nearS3) || (s.mon && s.mon.nearS3))).length;
    $("cntJournal").textContent = state.journal.length;

    const ovCount = Object.keys(state.csvOverrides).length;
    $("csvStatusBadge").textContent = ovCount ? `CSV overrides active: ${ovCount} stocks` : "Tip: Drag-drop any Screener.in CSV to merge extra stocks/fields";
  }

  function renderCard(s) {
    const f = s.fundamentals;
    const metricLbl = s.isLender ? "ROE" : "ROCE";
    const metricVal = s.isLender ? f?.roe : f?.roce;
    return `<article class="stock-card" data-sym="${esc(s.symbol)}">
      <div class="sc-top">
        <div>
          <div class="sc-sym">${esc(s.symbol)} <span class="b-tier">${esc(s.tier.replace(" 150", "").replace(" 250", "").replace(" 100", ""))}</span> ${s.isLender ? '<span class="b-lender">LENDER</span>' : ""}</div>
          <div class="sc-name" title="${esc(s.companyName)}">${esc(s.companyName)}</div>
        </div>
        <div>
          <div class="sc-price">${fmtPrice(s.price)}</div>
          <div class="small ${clsSign(s.ret1m)}" style="text-align:right">1M ${fmtPct(s.ret1m)}</div>
        </div>
      </div>
      <div class="sc-tags">
        ${badgeSignal(s.signal)}
        ${s.goldenConfluence ? '<span class="badge b-prime">★ Confluence</span>' : ""}
        ${s.ann?.triggered && s.ann.pitAboveTrend ? `<span class="badge b-ann">Ann ${esc(s.ann.triggerMonth?.slice(5))} Reclaim</span>` : ""}
      </div>
      <div class="sc-scores">
        <div class="mini-stat"><span class="k">Action</span><strong>${scorePill(s.actionScore)}</strong></div>
        <div class="mini-stat"><span class="k">MB Score</span><strong>${scorePill(s.mbScore)}</strong></div>
        <div class="mini-stat"><span class="k">${metricLbl}</span><strong>${metricVal != null ? metricVal.toFixed(1) + "%" : "—"}</strong></div>
      </div>
      <div class="sc-meta">
        <span>Mcap ${f?.mcapCr != null ? "₹" + fmt(f.mcapCr, 0) + "Cr" : "—"}</span>
        <span>Qtr PAT <b class="${clsSign(f?.qPatYoY)}">${fmtPct(f?.qPatYoY)}</b></span>
        <span>Ann ΔS3 <b>${fmtPct(s.ann?.distToS3Pct)}</b></span>
      </div>
      ${renderLadder(s.price, s.ann)}
    </article>`;
  }

  function renderRadar(filtered) {
    const groups = [
      { key: "PRIME_BUY", title: "🟢 Prime Buy — Golden Confluence (Annual + Monthly S3 Zone)", desc: "Highest-conviction pullback entries inside structural uptrends.", max: 24 },
      { key: "ANN_S3_BUY", title: "🔵 Annual S3 Buy Zone (24.8% Pre / 21.5% Post-Tax Backtest Setup)", desc: "Reclaimed/holding Annual S3–P zone with PIT uptrend & prior-year range < 70%.", max: 24 },
      { key: "MON_S3_PULLBACK", title: "🟣 Monthly S3 Pullback (Ride w/ -25% Trailing Stop, No R3 Cap)", desc: "Uptrend stocks pulling back to reclaim Monthly S3 support.", max: 24 },
      { key: "WATCH_S3", title: "🟡 Watch — Approaching S3 Support", desc: "Hovering near S3 — wait for reclaim close before entering.", max: 18 },
    ];
    const html = groups.map((g) => {
      const items = filtered.filter((s) => s.signal === g.key).slice(0, g.max);
      if (!items.length) return "";
      return `<div class="radar-section">
        <h3>${g.title} <span class="tab-count">${filtered.filter((s) => s.signal === g.key).length}</span> <span class="small muted" style="font-weight:400">${g.desc}</span></h3>
        <div class="radar-grid">${items.map(renderCard).join("")}</div>
      </div>`;
    }).join("");
    $("radarGroups").innerHTML = html || `<div class="card empty-state">No actionable setups match your current filters. Try clicking <b>All</b> or widening caps.</div>`;
  }

  function renderScreener(filtered) {
    const slice = filtered.slice(0, state.screenerLimit);
    $("screenerBody").innerHTML = slice.map((s) => {
      const f = s.fundamentals;
      const rr = s.isLender ? f?.roe : f?.roce;
      return `<tr data-sym="${esc(s.symbol)}">
        <td class="sticky-col"><span class="sym-cell">${esc(s.symbol)}</span><span class="ind-cell">${esc(s.industry)}</span></td>
        <td><span class="b-tier">${esc(s.tier)}</span>${s.isLender ? ' <span class="b-lender">Lender</span>' : ""}</td>
        <td>${badgeSignal(s.signal)}</td>
        <td class="num">${scorePill(s.actionScore)}</td>
        <td class="num">${scorePill(s.mbScore)}</td>
        <td class="num">${fmtPrice(s.price)}</td>
        <td class="num">${f?.mcapCr != null ? fmt(f.mcapCr, 0) : "—"}</td>
        <td class="num ${rr >= 16 ? "emerald" : ""}">${rr != null ? rr.toFixed(1) + "%" : "—"}</td>
        <td class="num">${fmtPct(f?.sales3y, false)}</td>
        <td class="num ${f?.pat3y >= 20 ? "emerald" : ""}">${fmtPct(f?.pat3y, false)}</td>
        <td class="num ${clsSign(f?.qPatYoY)}">${fmtPct(f?.qPatYoY)}</td>
        <td class="num">${s.isLender ? `<span class="dim">—</span>` : (f?.debtToEquity != null ? f.debtToEquity.toFixed(2) : "—")}</td>
        <td class="num ${f?.cfoPat3y != null && f.cfoPat3y < 0.5 ? "rose" : f?.cfoPat3y >= 0.8 ? "emerald" : ""}">${s.isLender ? "—" : (f?.cfoPat3y != null ? f.cfoPat3y.toFixed(2) + "x" : "—")}</td>
        <td class="num ${f?.peg != null && f.peg <= 1.2 ? "emerald" : ""}">${f?.peg != null ? f.peg.toFixed(2) : "—"}</td>
        <td class="num">${f?.promoterPct != null ? f.promoterPct.toFixed(0) + "%" : "—"} / <span class="${clsSign(f?.instChg3q)}">${fmtPct(f?.instChg3q)}</span></td>
        <td class="num">${s.adtvCr != null ? s.adtvCr.toFixed(1) : "—"}</td>
        <td class="num ${s.dd52h <= -25 ? "amber" : ""}">${fmtPct(s.dd52h, false)}</td>
        <td class="small muted">${esc(s.ann?.zone || "—")} / ${esc(s.mon?.zone || "—")}</td>
        <td><button class="btn btn-xs" data-add="${esc(s.symbol)}" type="button" title="Add to Journal">+</button></td>
      </tr>`;
    }).join("") || `<tr><td colspan="19" class="empty-state">No stocks match your filters.</td></tr>`;

    $("screenerShown").textContent = `Showing ${slice.length} of ${filtered.length} matching stocks`;
    $("loadMoreBtn").classList.toggle("hidden", filtered.length <= slice.length);
  }

  function renderMatrix(filtered) {
    const slice = filtered.slice(0, 120);
    $("matrixBody").innerHTML = slice.map((s) => `<tr data-sym="${esc(s.symbol)}">
      <td class="sticky-col"><span class="sym-cell">${esc(s.symbol)}</span><span class="ind-cell">${esc(s.tier)} · ${esc(s.industry)}</span></td>
      <td>${badgeSignal(s.signal)}</td>
      <td class="num">${fmtPrice(s.price)}</td>
      <td class="num">${scorePill(s.mbScore)}</td>
      <td class="ladder-col">${renderLadder(s.price, s.ann)}</td>
      <td class="num ${s.ann?.distToS3Pct >= -3 && s.ann?.distToS3Pct <= 5 ? "emerald" : "muted"}">${fmtPct(s.ann?.distToS3Pct)}</td>
      <td class="ladder-col">${renderLadder(s.price, s.mon)}</td>
      <td class="num ${s.mon?.distToS3Pct >= -2.5 && s.mon?.distToS3Pct <= 4 ? "emerald" : "muted"}">${fmtPct(s.mon?.distToS3Pct)}</td>
      <td class="num ${s.above200 ? "emerald" : "rose"}">${fmtPrice(s.sma200)}</td>
      <td class="num muted">${fmtPrice(s.trail25Stop)}</td>
    </tr>`).join("") || `<tr><td colspan="10" class="empty-state">No matching stocks.</td></tr>`;
  }

  function renderWatch(filtered) {
    const items = filtered.filter((s) => s.above200 && ((s.ann && s.ann.nearS3) || (s.mon && s.mon.nearS3)));
    $("watchBody").innerHTML = items.slice(0, 120).map((s) => {
      const f = s.fundamentals;
      const rr = s.isLender ? f?.roe : f?.roce;
      return `<tr data-sym="${esc(s.symbol)}">
        <td class="sticky-col"><span class="sym-cell">${esc(s.symbol)}</span><span class="ind-cell">${esc(s.companyName)}</span></td>
        <td><span class="b-tier">${esc(s.tier)}</span></td>
        <td class="num">${scorePill(s.mbScore)}</td>
        <td class="num">${fmtPrice(s.price)}</td>
        <td class="num">${fmtPrice(s.ann?.s3)}</td>
        <td class="num ${s.ann?.nearS3 ? "emerald" : "muted"}">${fmtPct(s.ann?.distToS3Pct)}</td>
        <td class="num">${fmtPrice(s.mon?.s3)}</td>
        <td class="num ${s.mon?.nearS3 ? "cyan" : "muted"}">${fmtPct(s.mon?.distToS3Pct)}</td>
        <td class="num">${rr != null ? rr.toFixed(1) + "%" : "—"}</td>
        <td class="num ${clsSign(f?.qPatYoY)}">${fmtPct(f?.qPatYoY)}</td>
        <td class="num emerald">${fmtPrice(s.sma200)}</td>
        <td class="small">${s.s200Rising ? "↗ Rising 200D" : "→ Flat 200D"}</td>
        <td><button class="btn btn-xs" data-add="${esc(s.symbol)}" type="button">+</button></td>
      </tr>`;
    }).join("") || `<tr><td colspan="13" class="empty-state">No stocks currently hovering near S3 inside an uptrend.</td></tr>`;
  }

  function renderJournal() {
    let invested = 0, currVal = 0, ltcgCount = 0, alertCount = 0;
    const today = new Date();
    const rowsHtml = state.journal.map((j, idx) => {
      const s = BY_SYM.get(j.sym);
      const livePx = s?.price ?? j.price;
      const buyVal = j.price * j.qty;
      const nowVal = livePx * j.qty;
      const pnl = nowVal - buyVal;
      const pnlPct = ((livePx / j.price) - 1) * 100;
      const days = Math.max(0, Math.floor((today - new Date(j.date)) / 86400000));
      const isLtcg = days > 365;
      if (isLtcg) ltcgCount++;
      invested += buyVal; currVal += nowVal;
      const peakRef = Math.max(j.price, s?.hi52 ?? livePx, livePx);
      const trailStop = peakRef * 0.75;
      const checks = [];
      if (s && livePx < (s.ann?.s4 ?? -1)) checks.push(`<span class="badge b-avoid">Below Ann S4</span>`);
      if (livePx < trailStop) checks.push(`<span class="badge b-avoid">Hit -25% Trail</span>`);
      if (s && s.sma200 && livePx < s.sma200) checks.push(`<span class="badge b-watch">&lt; 200 DMA</span>`);
      if (s?.ann?.aboveR3 && !checks.length) checks.push(`<span class="badge b-ext">Above R3 · Ride!</span>`);
      if (!checks.length) checks.push(`<span class="badge b-prime">Hold Trend</span>`);
      if (checks.some((c) => c.includes("b-avoid") || c.includes("b-watch"))) alertCount++;

      return `<tr>
        <td><b>${esc(j.sym)}</b></td>
        <td>${esc(j.date)}</td>
        <td class="num">${days}d</td>
        <td>${isLtcg ? '<span class="badge b-prime">LTCG 12.5%</span>' : `<span class="badge b-watch">STCG (${366 - days}d left)</span>`}</td>
        <td class="num">${fmtPrice(j.price)}</td>
        <td class="num">${fmtPrice(livePx)}</td>
        <td class="num">${j.qty}</td>
        <td class="num ${clsSign(pnl)}">${pnl >= 0 ? "+" : ""}₹${fmt(pnl, 0)} (${fmtPct(pnlPct)})</td>
        <td class="num muted">${fmtPrice(trailStop)}</td>
        <td>${checks.join(" ")}</td>
        <td class="small muted">${esc(j.notes || "—")}</td>
        <td><button class="btn btn-xs btn-ghost rose" data-del="${idx}" type="button">✕</button></td>
      </tr>`;
    }).join("");

    const totalPnl = currVal - invested;
    const totalPct = invested > 0 ? (totalPnl / invested) * 100 : 0;
    $("journalKpis").innerHTML = `
      <div class="kpi"><span class="k">Invested</span><strong>₹${fmt(invested, 0)}</strong></div>
      <div class="kpi"><span class="k">Current Value</span><strong>₹${fmt(currVal, 0)}</strong></div>
      <div class="kpi ${totalPnl >= 0 ? "accent-emerald" : ""}"><span class="k">Unrealized P&amp;L</span><strong class="${clsSign(totalPnl)}">${totalPnl >= 0 ? "+" : ""}₹${fmt(totalPnl, 0)}</strong><span class="sub">${fmtPct(totalPct)}</span></div>
      <div class="kpi accent-cyan"><span class="k">LTCG Eligible</span><strong>${ltcgCount}/${state.journal.length}</strong><span class="sub">12.5% tax band</span></div>
      <div class="kpi accent-amber"><span class="k">Exit Alerts</span><strong class="${alertCount ? "rose" : "emerald"}">${alertCount}</strong><span class="sub">Trail / 200D / S4</span></div>
    `;
    $("journalBody").innerHTML = rowsHtml || `<tr><td colspan="12" class="empty-state">No positions yet. Click <b>+</b> on any stock or use the form above to track your buys &amp; 365-day LTCG countdown.</td></tr>`;
  }

  function openDrawer(sym) {
    const s = BY_SYM.get(sym);
    if (!s) return;
    const f = s.fundamentals || {};
    const notes = (s.mbNotes || []).map((n) => `<span class="badge b-tier">${esc(n)}</span>`).join(" ");
    const pivotRows = (lv) => lv ? `
      <div class="kv"><span>R4 (Expansion)</span><span class="violet">${fmtPrice(lv.r4)}</span></div>
      <div class="kv"><span>R3 (No hard sell!)</span><span class="orange">${fmtPrice(lv.r3)}</span></div>
      <div class="kv"><span>Pivot (P)</span><span>${fmtPrice(lv.p)}</span></div>
      <div class="kv"><span><b>S3 (Buy Zone)</b></span><span class="emerald"><b>${fmtPrice(lv.s3)} (${fmtPct(lv.distToS3Pct)})</b></span></div>
      <div class="kv"><span>S4 (Floor / Stop Ref)</span><span class="rose">${fmtPrice(lv.s4)} (${fmtPct(lv.distToS4Pct)})</span></div>
      <div class="kv"><span>Prior Range %</span><span>${lv.rangePct}%</span></div>
    ` : `<div class="muted small">Not enough OHLC history</div>`;

    $("drawerContent").innerHTML = `
      <div class="d-head">
        <div>
          <h2>${esc(s.symbol)} <span class="b-tier">${esc(s.tier)}</span> ${s.isLender ? '<span class="b-lender">BANK/NBFC</span>' : ""}</h2>
          <div class="muted small">${esc(s.companyName)} · ${esc(s.industry)}</div>
          <div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap">${badgeSignal(s.signal)} ${notes}</div>
        </div>
        <button id="closeDrawerBtn" class="btn btn-ghost" type="button">✕</button>
      </div>

      <div class="d-grid">
        <div class="d-box">
          <h4>Live Price &amp; Trend</h4>
          <div class="kv"><span>Live Price</span><b>${fmtPrice(s.price)}</b></div>
          <div class="kv"><span>1M / 6M / 12M</span><span><b class="${clsSign(s.ret1m)}">${fmtPct(s.ret1m)}</b> · <b class="${clsSign(s.ret6m)}">${fmtPct(s.ret6m)}</b> · <b class="${clsSign(s.ret12m)}">${fmtPct(s.ret12m)}</b></span></div>
          <div class="kv"><span>200 DMA</span><span class="${s.above200 ? "emerald" : "rose"}">${fmtPrice(s.sma200)} ${s.s200Rising ? "↗" : "↘"}</span></div>
          <div class="kv"><span>52W High DD</span><span>${fmtPct(s.dd52h, false)}</span></div>
          <div class="kv"><span>ADTV (30D)</span><span>₹${fmt(s.adtvCr, 1)} Cr</span></div>
          <div class="kv"><span>RSI(14) / Vol(1Y)</span><span>${fmt(s.rsi, 1)} / ${fmt(s.vol1y, 1)}%</span></div>
        </div>
        <div class="d-box">
          <h4>Scores &amp; Exit Plan (No R3 Cap)</h4>
          <div class="kv"><span>Action Score</span>${scorePill(s.actionScore)}</div>
          <div class="kv"><span>Multibagger Score</span>${scorePill(s.mbScore)}</div>
          <div class="kv"><span>Timing Score</span>${scorePill(s.timingScore)}</div>
          <div class="kv"><span>Mom %ile Rank</span><span>${fmt(s.momPctRank, 0)}/100</span></div>
          <div class="kv"><span>-25% Trailing Stop</span><span class="amber">${fmtPrice(s.trail25Stop)}</span></div>
          <div class="kv"><span>Tax Rule Reminder</span><span class="small">Hold &gt;365d → 12.5%</span></div>
        </div>
      </div>

      <div class="spark-wrap">
        <div class="small muted" style="margin-bottom:4px">Last 60 Trading Days vs 200 DMA &amp; S3 Levels</div>
        ${renderSparkline(s.spark, s)}
      </div>

      <div class="d-grid">
        <div class="d-box">
          <h4>Annual Camarilla (${esc(s.ann?.year || "")} from ${esc(s.ann?.sourceYear || "")})</h4>
          ${pivotRows(s.ann)}
          ${s.ann?.triggered ? `<div class="small muted" style="margin-top:5px">PIT Trigger: <b>${esc(s.ann.triggerMonth)}</b> (${esc(s.ann.triggerType)}) @ ₹${s.ann.triggerClose} · Trend@Trig: ${s.ann.pitAboveTrend ? "✅" : "⚠️"} · Ret: <b class="${clsSign(s.ann.retSinceTrig)}">${fmtPct(s.ann.retSinceTrig)}</b></div>` : ""}
        </div>
        <div class="d-box">
          <h4>Monthly Camarilla (${esc(s.mon?.month || "")})</h4>
          ${pivotRows(s.mon)}
          ${s.mon?.triggered ? `<div class="small muted" style="margin-top:5px">PIT Trigger: <b>${esc(s.mon.triggerDate)}</b> (${esc(s.mon.triggerType)}) @ ₹${s.mon.triggerClose} · Ret: <b class="${clsSign(s.mon.retSinceTrig)}">${fmtPct(s.mon.retSinceTrig)}</b></div>` : ""}
        </div>
      </div>

      <div class="d-box" style="margin-bottom:14px">
        <h4>Fundamentals ${f.source ? `<span class="small muted" style="font-weight:400">(${esc(f.source)})</span>` : `<span class="small amber">(Not cached — import Screener CSV)</span>`}</h4>
        <div class="d-grid" style="margin-bottom:0">
          <div>
            <div class="kv"><span>Market Cap</span><span>${f.mcapCr != null ? "₹" + fmt(f.mcapCr, 0) + " Cr" : "—"}</span></div>
            <div class="kv"><span>P/E · PEG</span><span>${fmt(f.pe, 1)} · ${fmt(f.peg, 2)}</span></div>
            <div class="kv"><span>${s.isLender ? "ROCE (skip)" : "ROCE"} / ROE</span><span>${fmt(f.roce, 1)}% / ${fmt(f.roe, 1)}%</span></div>
            <div class="kv"><span>D/E · 3Y CFO/PAT</span><span>${s.isLender ? "N/A (Lender)" : `${fmt(f.debtToEquity, 2)} · ${f.cfoPat3y != null ? f.cfoPat3y + "x" : "—"}`}</span></div>
          </div>
          <div>
            <div class="kv"><span>Sales 3Y / 5Y</span><span>${fmtPct(f.sales3y, false)} / ${fmtPct(f.sales5y, false)}</span></div>
            <div class="kv"><span>PAT 3Y / 5Y</span><span>${fmtPct(f.pat3y, false)} / ${fmtPct(f.pat5y, false)}</span></div>
            <div class="kv"><span>Qtr PAT YoY / Sales</span><span class="${clsSign(f.qPatYoY)}">${fmtPct(f.qPatYoY)} / ${fmtPct(f.qSalesYoY)}</span></div>
            <div class="kv"><span>Prom % / FII+DII 3QΔ</span><span>${fmt(f.promoterPct, 1)}% / ${fmtPct(f.instChg3q)}</span></div>
            ${f.pledgedPct != null ? `<div class="kv"><span>Pledged %</span><span class="${f.pledgedPct > 10 ? "rose" : "emerald"}">${f.pledgedPct}%</span></div>` : ""}
            ${f.gnpa != null ? `<div class="kv"><span>GNPA %</span><span>${f.gnpa}%</span></div>` : ""}
          </div>
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-primary" id="drawerAddJournal" type="button">+ Add to My Journal</button>
        <a class="btn btn-secondary" href="https://www.screener.in/company/${encodeURIComponent(s.symbol)}/consolidated/" target="_blank" rel="noopener">Open Screener.in ↗</a>
        <a class="btn btn-secondary" href="https://in.tradingview.com/chart/?symbol=NSE%3A${encodeURIComponent(s.symbol)}" target="_blank" rel="noopener">TradingView ↗</a>
      </div>
    `;
    $("drawerBackdrop").classList.remove("hidden");
    $("detailDrawer").classList.remove("hidden");
    $("closeDrawerBtn").onclick = closeDrawer;
    $("drawerAddJournal").onclick = () => { closeDrawer(); prefillJournal(s.symbol); };
  }

  function closeDrawer() {
    $("drawerBackdrop").classList.add("hidden");
    $("detailDrawer").classList.add("hidden");
  }

  function prefillJournal(sym) {
    const s = BY_SYM.get(sym);
    switchTab("journal");
    $("jSym").value = sym;
    $("jDate").value = new Date().toISOString().slice(0, 10);
    $("jPrice").value = s?.price ?? "";
    $("jQty").focus();
  }

  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
    $(`view-${tab}`).classList.remove("hidden");
    $("filterBar").classList.toggle("hidden", tab === "journal");
    render();
  }

  function render() {
    const filtered = applyFilters();
    updateKpis(filtered);
    if (state.tab === "radar") renderRadar(filtered);
    else if (state.tab === "screener") renderScreener(filtered);
    else if (state.tab === "matrix") renderMatrix(filtered);
    else if (state.tab === "watch") renderWatch(filtered);
    else if (state.tab === "journal") renderJournal();
  }

  // CSV Import (Screener.in export merger!)
  function parseCsv(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return 0;
    const splitLine = (line) => {
      const out = []; let cur = "", q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { q = !q; continue; }
        if (ch === "," && !q) { out.push(cur.trim()); cur = ""; continue; }
        cur += ch;
      }
      out.push(cur.trim()); return out;
    };
    const hdr = splitLine(lines[0]).map((h) => h.toLowerCase());
    const findCol = (...patterns) => hdr.findIndex((h) => patterns.some((p) => h.includes(p)));
    const iSym = findCol("nse code", "symbol", "ticker", "bse code");
    const iName = findCol("name");
    const numAt = (cols, idx) => { if (idx < 0 || !cols[idx]) return null; const v = Number(String(cols[idx]).replace(/[,%₹\s]/g, "")); return Number.isFinite(v) ? v : null; };
    const iMc = findCol("market cap");
    const iPe = findCol("price to earning", "p/e");
    const iRoce = findCol("roce", "return on capital");
    const iRoe = findCol("roe", "return on equity");
    const iS3 = findCol("sales growth 3", "sales var 3");
    const iP3 = findCol("profit growth 3", "profit var 3");
    const iQp = findCol("qtr profit var", "quarterly profit");
    const iQs = findCol("qtr sales var", "quarterly sales");
    const iDe = findCol("debt to equity");
    const iPeg = findCol("peg");
    const iProm = findCol("promoter holding");
    const iPledge = findCol("pledge");
    const iGnpa = findCol("gnpa", "gross npa");
    const iCfo = findCol("operating cash flow 3");
    const iPat3Sum = findCol("net profit 3");

    let merged = 0;
    for (let i = 1; i < lines.length; i++) {
      const cols = splitLine(lines[i]);
      let sym = iSym >= 0 ? (cols[iSym] || "").toUpperCase().trim() : "";
      if (!sym && iName >= 0) {
        const nm = (cols[iName] || "").toLowerCase();
        const found = ALL_STOCKS.find((s) => s.companyName.toLowerCase().includes(nm) || s.symbol.toLowerCase() === nm);
        if (found) sym = found.symbol;
      }
      if (!sym || !BY_SYM.has(sym)) continue;
      const obj = {};
      const put = (k, idx) => { const v = numAt(cols, idx); if (v != null) obj[k] = v; };
      put("mcapCr", iMc); put("pe", iPe); put("roce", iRoce); put("roe", iRoe);
      put("sales3y", iS3); put("pat3y", iP3); put("qPatYoY", iQp); put("qSalesYoY", iQs);
      put("debtToEquity", iDe); put("peg", iPeg); put("promoterPct", iProm);
      put("pledgedPct", iPledge); put("gnpa", iGnpa);
      const cfo = numAt(cols, iCfo), np = numAt(cols, iPat3Sum);
      if (cfo != null && np != null && np > 0) obj.cfoPat3y = r2(cfo / np);
      if (Object.keys(obj).length) {
        state.csvOverrides[sym] = { ...(state.csvOverrides[sym] || {}), ...obj };
        merged++;
      }
    }
    if (merged > 0) {
      saveJson(CSV_OVERRIDE_KEY, state.csvOverrides);
      buildStocks();
      render();
    }
    alert(merged ? `Merged Screener fundamentals for ${merged} matching stocks!` : "No matching symbols found. Ensure your CSV has an 'NSE Code' or 'Symbol' column.");
    return merged;
  }

  function exportCsv(rows, filename) {
    const hdr = ["Symbol", "Name", "Tier", "Industry", "Lender", "Signal", "ActionScore", "MBScore", "TimingScore", "Price", "McapCr", "ROCE", "ROE", "Sales3Y", "PAT3Y", "QtrPATYoY", "DE", "CFOPAT3Y", "PEG", "PromPct", "InstChg3Q", "ADTV_Cr", "DD52H", "AnnZone", "AnnS3", "AnnDistS3%", "MonZone", "MonS3", "MonDistS3%", "SMA200", "Trail25Stop"];
    const lines = [hdr.join(",")];
    for (const s of rows) {
      const f = s.fundamentals || {};
      lines.push([s.symbol, `"${(s.companyName || "").replace(/"/g, '""')}"`, s.tier, `"${s.industry}"`, s.isLender, s.signal, s.actionScore, s.mbScore ?? "", s.timingScore, s.price, f.mcapCr ?? "", f.roce ?? "", f.roe ?? "", f.sales3y ?? "", f.pat3y ?? "", f.qPatYoY ?? "", f.debtToEquity ?? "", f.cfoPat3y ?? "", f.peg ?? "", f.promoterPct ?? "", f.instChg3q ?? "", s.adtvCr ?? "", s.dd52h ?? "", s.ann?.zone ?? "", s.ann?.s3 ?? "", s.ann?.distToS3Pct ?? "", s.mon?.zone ?? "", s.mon?.s3 ?? "", s.mon?.distToS3Pct ?? "", s.sma200 ?? "", s.trail25Stop ?? ""].join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  }

  function init() {
    if (!DATA) {
      $("asOfBadge").textContent = "Missing data/multibagger_data.js — run refresh.bat";
      return;
    }
    const savedTheme = localStorage.getItem(THEME_KEY) || "dark";
    document.documentElement.setAttribute("data-theme", savedTheme);
    $("themeBtn").textContent = savedTheme === "dark" ? "☀" : "☾";

    buildStocks();

    // Populate industry select & journal datalist
    const inds = Array.from(new Set(ALL_STOCKS.map((s) => s.industry))).sort();
    $("industrySelect").innerHTML = `<option value="all">All Industries</option>` + inds.map((i) => `<option value="${esc(i)}">${esc(i)}</option>`).join("");
    $("symbolList").innerHTML = ALL_STOCKS.map((s) => `<option value="${esc(s.symbol)}">${esc(s.companyName)}</option>`).join("");
    $("jDate").value = new Date().toISOString().slice(0, 10);

    // Wire tabs
    document.querySelectorAll(".nav-tab").forEach((b) => b.onclick = () => switchTab(b.dataset.tab));

    // Pill groups
    const bindPills = (id, key) => {
      $(id).querySelectorAll(".pill").forEach((p) => p.onclick = () => {
        $(id).querySelectorAll(".pill").forEach((x) => x.classList.remove("active"));
        p.classList.add("active");
        state[key] = p.dataset.val;
        state.screenerLimit = 80;
        render();
      });
    };
    bindPills("signalFilter", "signal");
    bindPills("tierFilter", "tier");

    // Selects, toggles, search
    $("sectorTrackSelect").onchange = (e) => { state.sectorTrack = e.target.value; render(); };
    $("industrySelect").onchange = (e) => { state.industry = e.target.value; render(); };
    $("sortSelect").onchange = (e) => { state.sort = e.target.value; render(); };
    $("chkFundOnly").onchange = (e) => { state.fundOnly = e.target.checked; render(); };
    $("chkAbove200").onchange = (e) => { state.above200 = e.target.checked; render(); };
    $("chkSweetMcap").onchange = (e) => { state.sweetMcap = e.target.checked; render(); };
    $("chkLiquid").onchange = (e) => { state.liquid = e.target.checked; render(); };
    $("searchInput").oninput = (e) => { state.search = e.target.value; state.screenerLimit = 80; render(); };
    $("loadMoreBtn").onclick = () => { state.screenerLimit += 120; renderScreener(applyFilters()); };

    // Theme, Guide, Exports
    $("themeBtn").onclick = () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      localStorage.setItem(THEME_KEY, next);
      $("themeBtn").textContent = next === "dark" ? "☀" : "☾";
    };
    $("guideBtn").onclick = () => $("guideModal").classList.remove("hidden");
    $("closeGuideBtn").onclick = () => $("guideModal").classList.add("hidden");
    $("guideModal").onclick = (e) => { if (e.target === $("guideModal")) $("guideModal").classList.add("hidden"); };
    $("drawerBackdrop").onclick = closeDrawer;
    $("exportBtn").onclick = () => exportCsv(applyFilters(), `multibagger_camarilla_${DATA.dataAsOf}.csv`);
    $("exportJournalBtn").onclick = () => {
      const hdr = ["Symbol", "BuyDate", "BuyPrice", "Qty", "Notes"];
      const lines = [hdr.join(","), ...state.journal.map((j) => [j.sym, j.date, j.price, j.qty, `"${(j.notes || "").replace(/"/g, '""')}"`].join(","))];
      const blob = new Blob([lines.join("\n")], { type: "text/csv" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "multibagger_journal.csv"; a.click();
    };

    // Click delegation for cards/rows/add/delete
    document.body.addEventListener("click", (e) => {
      const addBtn = e.target.closest("[data-add]");
      if (addBtn) { e.stopPropagation(); prefillJournal(addBtn.dataset.add); return; }
      const delBtn = e.target.closest("[data-del]");
      if (delBtn) {
        state.journal.splice(Number(delBtn.dataset.del), 1);
        saveJson(JOURNAL_KEY, state.journal);
        render(); return;
      }
      const symEl = e.target.closest("[data-sym]");
      if (symEl && !e.target.closest("a")) openDrawer(symEl.dataset.sym);
    });

    // Journal form
    $("journalForm").onsubmit = (e) => {
      e.preventDefault();
      const sym = $("jSym").value.trim().toUpperCase();
      const date = $("jDate").value;
      const price = Number($("jPrice").value);
      const qty = Number($("jQty").value);
      const notes = $("jNotes").value.trim();
      if (!sym || !date || !(price > 0) || !(qty > 0)) return;
      state.journal.unshift({ sym, date, price, qty, notes });
      saveJson(JOURNAL_KEY, state.journal);
      $("journalForm").reset();
      $("jDate").value = new Date().toISOString().slice(0, 10);
      render();
    };

    // CSV import button + drag-and-drop
    $("csvImportInput").onchange = async (e) => {
      const file = e.target.files?.[0];
      if (file) parseCsv(await file.text());
      e.target.value = "";
    };
    window.addEventListener("dragover", (e) => { e.preventDefault(); $("dropOverlay").classList.remove("hidden"); });
    window.addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("dropOverlay").classList.add("hidden"); });
    window.addEventListener("drop", async (e) => {
      e.preventDefault(); $("dropOverlay").classList.add("hidden");
      const file = e.dataTransfer?.files?.[0];
      if (file && file.name.toLowerCase().endsWith(".csv")) parseCsv(await file.text());
    });

    render();
  }

  init();
})();
