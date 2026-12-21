(() => {
  const DATA = window.MULTIBAGGER_DATA;
  const THEME_KEY = "mb_theme_v2";
  const JOURNAL_KEY = "mb_journal_v2";
  const PINS_KEY = "mb_pins_v2";
  const CSV_KEY = "mb_csv_overrides_v2";

  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtINR = (n) => (n == null || !Number.isFinite(n) ? "—" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: n < 100 ? 2 : 0 }));
  const fmtPct = (n) => (n == null || !Number.isFinite(n) ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(2)}%`);
  const fmtPct1 = (n) => (n == null || !Number.isFinite(n) ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(1)}%`);
  const fmtNum = (n, d = 1) => (n == null || !Number.isFinite(n) ? "—" : Number(n).toLocaleString("en-IN", { maximumFractionDigits: d }));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const r2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);

  function loadJson(k, fb) { try { return JSON.parse(localStorage.getItem(k) || "null") ?? fb; } catch { return fb; } }
  function saveJson(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }

  const TRAP_LABEL = {
    BELOW_FALLING_200DMA: "<200 DMA↘",
    BELOW_ANN_S4: "<Ann S4",
    WIDE_ANN_RANGE: "Wide Yr≥70%",
    WIDE_MON_RANGE: "Wide Mo≥22%",
    WEAK_CFO_PAT: "CFO/PAT<0.4",
    HIGH_DEBT: "D/E>1",
    HIGH_PLEDGE: "Pledge>15%",
    NEG_QTR_PAT: "QtrPAT<-10%",
    SUB_500_MICRO: "<₹500Cr",
  };

  const INFO_TEXT = {
    nocap: "<strong>No R3 Hard Sell Cap:</strong> Backtesting 2022–2026 showed hard-selling at R3 cut returns by >50%. R3/R4 are milestone tags only — ride winners past 365 days (12.5% LTCG) with a -25% trail or &lt;200 DMA exit.",
    milestone: "<strong>Hit R3 / R4:</strong> Count of filtered stocks that reached Camarilla R3 (or R4) after triggering S3. Shown as momentum confirmation, not a sell signal.",
  };

  const state = {
    tab: "matrix",
    timeframe: "monthly", // "monthly" | "annual"
    gate: "GREEN",
    trigger: "all",
    hideTraps: false,
    tier: "all",
    sectorTrack: "all",
    industry: "all",
    fundOnly: false,
    sweetMcap: false,
    matrixMode: "ret", // "ret" | "step" | "price"
    sort: "trigNew",
    search: "",
    csvOverrides: loadJson(CSV_KEY, {}),
    pins: loadJson(PINS_KEY, {}),
    journal: loadJson(JOURNAL_KEY, []),
  };

  let ALL = [];
  const BY_SYM = new Map();

  function scoreFundamentals(s, f) {
    if (!f) return { score: null, notes: [] };
    let pts = 0; const notes = [];
    const mc = f.mcapCr;
    if (mc != null) {
      if (mc >= 500 && mc <= 10000) { pts += 15; notes.push("Sweet-spot ₹500–10k Cr"); }
      else if (mc > 10000 && mc <= 25000) pts += 11;
      else if (mc > 25000 && mc <= 50000) pts += 6;
      else if (mc < 500 && mc > 0) { pts += 8; notes.push("Sub-₹500Cr"); }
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
      if (f.pledgedPct != null && f.pledgedPct > 20) { pts -= 15; notes.push(`Pledge ${f.pledgedPct}%`); }
      if (f.gnpa != null && f.gnpa > 3) { pts -= 10; notes.push(`GNPA ${f.gnpa}%`); }
    } else {
      if (f.roce != null) pts += f.roce >= 22 ? 16 : f.roce >= 16 ? 13 : f.roce >= 12 ? 7 : 2;
      if (f.roe != null) pts += f.roe >= 20 ? 8 : f.roe >= 15 ? 6 : f.roe >= 12 ? 3 : 0;
      if (f.sales3y != null) pts += f.sales3y >= 20 ? 10 : f.sales3y >= 15 ? 8 : f.sales3y >= 10 ? 4 : 0;
      if (f.pat3y != null) pts += f.pat3y >= 25 ? 10 : f.pat3y >= 20 ? 8 : f.pat3y >= 12 ? 4 : 0;
      if (f.qPatYoY != null) pts += f.qPatYoY >= 25 ? 10 : f.qPatYoY >= 15 ? 7 : f.qPatYoY >= 0 ? 3 : -2;
      if (f.pat3y != null && f.sales3y != null && f.pat3y > f.sales3y + 5 && f.pat3y >= 18) { pts += 4; notes.push("Op Leverage"); }
      if (f.debtToEquity != null) pts += f.debtToEquity <= 0.2 ? 9 : f.debtToEquity <= 0.5 ? 7 : f.debtToEquity <= 1.0 ? 3 : -4;
      if (f.cfoPat3y != null) pts += f.cfoPat3y >= 0.85 ? 8 : f.cfoPat3y >= 0.5 ? 4 : -5;
      if (f.peg != null) pts += f.peg <= 1.0 ? 8 : f.peg <= 1.5 ? 6 : f.peg <= 2.2 ? 3 : 0;
      if (f.promoterPct != null) pts += f.promoterPct >= 50 ? 6 : f.promoterPct >= 40 ? 4 : f.promoterPct >= 25 ? 2 : 0;
      if (f.instChg3q != null) pts += f.instChg3q >= 1.5 ? 4 : f.instChg3q >= 0.2 ? 2 : 0;
      if (f.pledgedPct != null && f.pledgedPct > 15) { pts -= 18; notes.push(`Pledge ${f.pledgedPct}%`); }
    }
    return { score: r2(clamp(pts, 0, 100)), notes };
  }

  function buildStocks() {
    if (!DATA?.stocks) return;
    ALL = DATA.stocks.map((raw) => {
      const ov = state.csvOverrides[raw.symbol];
      const f = ov ? { ...(raw.fundamentals || {}), ...ov, source: "screener CSV (merged)" } : raw.fundamentals;
      let mbScore = raw.mbScore, mbNotes = raw.mbNotes || [], actionScore = raw.actionScore;
      let traps = raw.traps ? [...raw.traps] : [];
      let trafficLight = raw.trafficLight;
      if (ov && f) {
        const res = scoreFundamentals(raw, f);
        mbScore = res.score; mbNotes = res.notes;
        actionScore = mbScore != null ? r2(mbScore * 0.55 + raw.timingScore * 0.45) : raw.actionScore;
        traps = [];
        if (!raw.above200 && raw.s200Rising === false) traps.push("BELOW_FALLING_200DMA");
        if (raw.ann?.belowS4) traps.push("BELOW_ANN_S4");
        if (raw.ann?.wideRange) traps.push("WIDE_ANN_RANGE");
        if (raw.mon?.wideRange) traps.push("WIDE_MON_RANGE");
        if (!raw.isLender && f.cfoPat3y != null && f.cfoPat3y < 0.4) traps.push("WEAK_CFO_PAT");
        if (!raw.isLender && f.debtToEquity != null && f.debtToEquity > 1.0) traps.push("HIGH_DEBT");
        if (f.pledgedPct != null && f.pledgedPct > 15) traps.push("HIGH_PLEDGE");
        if (f.qPatYoY != null && f.qPatYoY < -10) traps.push("NEG_QTR_PAT");
        if (f.mcapCr != null && f.mcapCr < 500) traps.push("SUB_500_MICRO");
        const severe = traps.includes("BELOW_ANN_S4") || traps.includes("HIGH_PLEDGE") || (traps.includes("BELOW_FALLING_200DMA") && traps.includes("WEAK_CFO_PAT"));
        if (severe || raw.signal === "AVOID" || traps.length >= 3) trafficLight = "RED";
        else if (actionScore >= 62 && traps.length === 0 && (raw.above200 || raw.goldenConfluence)) trafficLight = "GREEN";
        else if (actionScore >= 58 && traps.length <= 1 && !traps.includes("BELOW_FALLING_200DMA") && (mbScore == null || mbScore >= 55)) trafficLight = "GREEN";
        else trafficLight = "AMBER";
      }
      const s = { ...raw, fundamentals: f, mbScore, mbNotes, actionScore, traps, trafficLight };
      BY_SYM.set(s.symbol, s);
      return s;
    });
  }

  // Get timeframe block (Monthly or Annual)
  const tfObj = (s) => (state.timeframe === "annual" ? s.ann : s.mon);
  const fmtDt = (iso) => {
    if (!iso) return "—";
    if (iso.length === 7) {
      const [y, m] = iso.split("-");
      return `${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(m) - 1]} ${y.slice(2)}`;
    }
    const [y, m, d] = iso.split("-");
    return `${d} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(m) - 1]}`;
  };

  function heatStyle(v) {
    if (v == null || !Number.isFinite(v)) return "";
    const dark = document.documentElement.getAttribute("data-theme") !== "light";
    const cap = state.timeframe === "annual" ? 35 : 12;
    const a = clamp(Math.abs(v) / cap, 0.08, 0.58);
    if (v > 0) return `background:rgba(16,185,129,${a.toFixed(2)});color:${dark ? "#d1fae5" : "#065f46"}`;
    if (v < 0) return `background:rgba(244,63,94,${a.toFixed(2)});color:${dark ? "#ffe4e6" : "#881337"}`;
    return "";
  }

  function applyCommonFilters(rows) {
    const q = state.search.trim().toLowerCase();
    return rows.filter((s) => {
      if (state.gate !== "all" && s.trafficLight !== state.gate) return false;
      if (state.tier !== "all" && s.tier !== state.tier) return false;
      if (state.sectorTrack === "lender" && !s.isLender) return false;
      if (state.sectorTrack === "non_lender" && s.isLender) return false;
      if (state.industry !== "all" && s.industry !== state.industry) return false;
      if (state.hideTraps && s.traps.length > 0) return false;
      if (state.fundOnly && s.mbScore == null) return false;
      if (state.sweetMcap) {
        const mc = s.fundamentals?.mcapCr;
        if (mc == null || mc < 500 || mc > 10000) return false;
      }
      if (q && !(s.symbol.toLowerCase().includes(q) || s.companyName.toLowerCase().includes(q) || s.industry.toLowerCase().includes(q))) return false;
      return true;
    });
  }

  function filterTriggered() {
    let rows = applyCommonFilters(ALL.filter((s) => tfObj(s)?.triggered));
    if (state.trigger === "confluence") rows = rows.filter((s) => s.goldenConfluence || (s.mon?.triggered && s.ann?.inBuyZone));
    else if (state.trigger === "touch") rows = rows.filter((s) => tfObj(s)?.triggerType === "touch");
    else if (state.trigger === "cross") rows = rows.filter((s) => tfObj(s)?.triggerType === "cross");
    else if (state.trigger === "pivot") rows = rows.filter((s) => tfObj(s)?.abovePivotOnTrig);
    return sortRows(rows);
  }

  function filterApproaching() {
    let rows = applyCommonFilters(ALL.filter((s) => s.above200 && ((s.ann && s.ann.nearS3) || (s.mon && s.mon.nearS3))));
    if (state.trigger === "confluence") rows = rows.filter((s) => s.ann?.nearS3 && s.mon?.nearS3);
    return rows.sort((a, b) => (b.actionScore ?? 0) - (a.actionScore ?? 0));
  }

  function sortRows(rows) {
    const desc = (a, b) => (b ?? -1e9) - (a ?? -1e9);
    const asc = (a, b) => (a ?? 1e9) - (b ?? 1e9);
    return [...rows].sort((a, b) => {
      const ta = tfObj(a), tb = tfObj(b);
      switch (state.sort) {
        case "actionScore": return desc(a.actionScore, b.actionScore);
        case "mbScore": return desc(a.mbScore, b.mbScore) || desc(a.actionScore, b.actionScore);
        case "retDesc": return desc(ta?.retSinceTrig, tb?.retSinceTrig);
        case "roceDesc": return desc(a.isLender ? a.fundamentals?.roe : a.fundamentals?.roce, b.isLender ? b.fundamentals?.roe : b.fundamentals?.roce);
        case "qPatDesc": return desc(a.fundamentals?.qPatYoY, b.fundamentals?.qPatYoY);
        case "mcapAsc": return asc(a.fundamentals?.mcapCr, b.fundamentals?.mcapCr);
        default: {
          const da = ta?.triggerDate || ta?.triggerMonth || "";
          const db = tb?.triggerDate || tb?.triggerMonth || "";
          return db.localeCompare(da) || desc(a.actionScore, b.actionScore);
        }
      }
    });
  }

  function ladderPercent(px, lv) {
    if (!lv || px == null) return 50;
    if (px < lv.s4) return clamp(16 - ((lv.s4 - px) / Math.max(lv.s4 * 0.15, lv.s3 - lv.s4)) * 14, 2, 16);
    if (px < lv.s3) return 16 + ((px - lv.s4) / Math.max(0.01, lv.s3 - lv.s4)) * 16;
    if (px < lv.p) return 32 + ((px - lv.s3) / Math.max(0.01, lv.p - lv.s3)) * 20;
    if (px < lv.r3) return 52 + ((px - lv.p) / Math.max(0.01, lv.r3 - lv.p)) * 24;
    return clamp(76 + ((px - lv.r3) / Math.max(lv.r4 - lv.r3, lv.r3 * 0.1)) * 18, 76, 98);
  }
  function pinColor(px, lv) {
    if (!lv) return "#93a5c4";
    return px < lv.s4 ? "#f43f5e" : px < lv.s3 ? "#f59e0b" : px < lv.p ? "#10b981" : px < lv.r3 ? "#22d3ee" : "#a78bfa";
  }
  function renderLadder(px, lv) {
    if (!lv) return `<span class="muted small">—</span>`;
    return `<div class="ladder-mini" title="S4 ₹${lv.s4} | S3 ₹${lv.s3} | P ₹${lv.p} | R3 ₹${lv.r3} | R4 ₹${lv.r4}">
      <div class="ladder-track">
        <i class="ladder-tick" style="left:16%"></i><i class="ladder-tick" style="left:32%"></i>
        <i class="ladder-tick" style="left:52%"></i><i class="ladder-tick" style="left:76%"></i>
        <span class="ladder-pin" style="left:${ladderPercent(px, lv).toFixed(1)}%;background:${pinColor(px, lv)}"></span>
      </div>
      <div class="ladder-labels"><span>S4 ₹${Math.round(lv.s4)}</span><span>S3 ₹${Math.round(lv.s3)}</span><span>P ₹${Math.round(lv.p)}</span><span>R3 ₹${Math.round(lv.r3)}</span></div>
    </div>`;
  }

  function renderSpark(arr, s) {
    if (!arr || arr.length < 5) return "";
    const w = 500, h = 120, pad = 8;
    const refs = [s.sma200, s.ann?.s3, s.mon?.s3].filter(Number.isFinite);
    const min = Math.min(...arr, ...refs.filter((r) => r >= Math.min(...arr) * 0.85));
    const max = Math.max(...arr, ...refs.filter((r) => r <= Math.max(...arr) * 1.15));
    const rng = Math.max(0.01, max - min);
    const x = (i) => pad + (i / (arr.length - 1)) * (w - pad * 2);
    const y = (v) => h - pad - ((v - min) / rng) * (h - pad * 2);
    const d = arr.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    const refLine = (val, col, lbl) => {
      if (!Number.isFinite(val) || val < min || val > max) return "";
      const yy = y(val).toFixed(1);
      return `<line x1="${pad}" y1="${yy}" x2="${w - pad}" y2="${yy}" stroke="${col}" stroke-dasharray="4,3" stroke-width="1" opacity="0.8"/>
              <text x="${w - pad}" y="${Math.max(10, Number(yy) - 3)}" fill="${col}" font-size="9.5" text-anchor="end">${lbl} ₹${Math.round(val)}</text>`;
    };
    const up = arr.at(-1) >= arr[0];
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="display:block">
      ${refLine(s.sma200, "#f59e0b", "200D")}${refLine(s.ann?.s3, "#22d3ee", "Ann S3")}${refLine(s.mon?.s3, "#a78bfa", "Mon S3")}
      <path d="${d}" fill="none" stroke="${up ? "#10b981" : "#f43f5e"}" stroke-width="2" />
      <circle cx="${x(arr.length - 1)}" cy="${y(arr.at(-1))}" r="3.5" fill="${up ? "#10b981" : "#f43f5e"}" />
    </svg>`;
  }

  function renderBacktestBar(trigRows, appRows, ladRows) {
    el("asOfBadge").textContent = `As of ${DATA.dataAsOf} · ${state.timeframe === "annual" ? `CY ${DATA.activeYear} Annual` : `${DATA.activeMonth} Monthly`} Matrix · Nifty 50 ${fmtINR(DATA.niftyPrice)}`;
    el("universeLabel").textContent = `${ALL.length} valid`;
    el("fundCount").textContent = ALL.filter((s) => s.mbScore != null).length;

    const n = trigRows.length;
    const wins = trigRows.filter((s) => (tfObj(s)?.retSinceTrig ?? 0) > 0).length;
    const avg = n ? trigRows.reduce((a, s) => a + (tfObj(s)?.retSinceTrig ?? 0), 0) / n : 0;
    const hitR = trigRows.filter((s) => (state.timeframe === "annual" ? (s.ann?.hitR3Month || s.ann?.hitR4Month) : (s.mon?.hitR3Date || s.mon?.hitR4Date))).length;
    el("btCount").textContent = n;
    el("btGreen").textContent = trigRows.filter((s) => s.trafficLight === "GREEN").length;
    el("btConf").textContent = trigRows.filter((s) => s.goldenConfluence || (s.mon?.triggered && s.ann?.inBuyZone)).length;
    el("btWin").textContent = n ? `${((wins / n) * 100).toFixed(0)}%` : "—";
    el("btAvg").textContent = n ? fmtPct(avg) : "—";
    el("btAvg").className = avg > 0 ? "emerald" : avg < 0 ? "rose" : "";
    el("btR3").textContent = hitR;
    el("btMb").textContent = trigRows.filter((s) => s.mbScore != null && s.mbScore >= 65).length;

    el("cntChecklist").textContent = trigRows.length;
    el("cntApproaching").textContent = appRows.length;
    el("cntMatrix").textContent = trigRows.length;
    el("cntLadders").textContent = ladRows.length;
    el("cntJournal").textContent = state.journal.length + Object.keys(state.pins).filter((k) => !state.journal.some((j) => j.sym === k)).length;

    const nc = el("newChip");
    if (DATA.newTriggers?.length) {
      nc.classList.remove("hidden");
      nc.textContent = `New: ${DATA.newTriggers.slice(0, 4).join(", ")}${DATA.newTriggers.length > 4 ? ` +${DATA.newTriggers.length - 4}` : ""}`;
    } else nc.classList.add("hidden");
  }

  // TAB 3: Tracking Matrix (Exact Camarilla Twin!)
  function renderMatrixTable(rows) {
    const isAnn = state.timeframe === "annual";
    const cols = isAnn ? (DATA.calendarMonths || []) : (DATA.calendarDays || []);
    const mShort = (DATA.activeMonth || "2026-12").slice(5, 7);
    const mLbl = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(mShort) - 1] || "";

    return `<table class="data-table">
      <thead><tr>
        <th class="sticky c-r">#</th>
        <th class="sticky c-s">Stock / Gate</th>
        <th class="sticky c-t">Triggered</th>
        <th class="sticky c-ret">Now %</th>
        ${cols.map((c) => isAnn
          ? `<th class="day-cell ${c.status === "upcoming" ? "upcoming" : ""}">${esc(c.label)}</th>`
          : `<th class="day-cell ${c.status === "upcoming" ? "upcoming" : ""}">${String(c.day).padStart(2, "0")} ${mLbl}<span class="dow">${c.weekday}</span></th>`
        ).join("")}
      </tr></thead>
      <tbody>${rows.map((s) => {
        const t = tfObj(s);
        const series = isAnn ? t.monthly : t.daily;
        const rank = isAnn ? (s.annPerfRank || "—") : (s.monPerfRank || "—");
        const trigDt = isAnn ? t.triggerMonth : t.triggerDate;
        const tierShort = s.tier.replace(" 150", "").replace(" 250", "").replace(" 100", "");
        const mbTag = s.mbScore != null ? ` · MB ${Math.round(s.mbScore)}` : "";
        return `<tr data-sym="${esc(s.symbol)}">
          <td class="sticky c-r"><span class="cell-m">${rank}</span><span class="cell-s">${Math.round(s.actionScore)}</span></td>
          <td class="sticky c-s">
            <span class="cell-m">${esc(s.symbol)} <span class="gate-badge ${s.trafficLight}" style="font-size:8.5px;padding:1px 5px">${s.trafficLight}</span></span>
            <span class="cell-s">${t.triggerType === "touch" ? "Touch" : "Cross"} · ${esc(tierShort)}${s.goldenConfluence ? " · ✨Ann" : ""}${mbTag}</span>
          </td>
          <td class="sticky c-t"><span class="cell-m">${fmtDt(trigDt)}</span><span class="cell-s">S3 ${Math.round(t.s3)}</span></td>
          <td class="sticky c-ret"><span class="cell-m ${t.retSinceTrig >= 0 ? "emerald" : "rose"}">${fmtPct(t.retSinceTrig)}</span><span class="cell-s">Pk ${fmtPct(t.peakRetPct)}</span></td>
          ${cols.map((c) => {
            if (c.status === "upcoming") return `<td class="day-cell upcoming">—</td>`;
            const key = isAnn ? c.monthKey : c.date;
            const d = series?.[key];
            if (!d || d.pre) return `<td class="day-cell pre" data-sym="${esc(s.symbol)}" data-k="${key}">·</td>`;
            const tgt = d.hitR4 ? "r4-dot" : d.hitR3 ? "r3-dot" : "";
            if (d.isTrig) return `<td class="day-cell trig ${tgt}" data-sym="${esc(s.symbol)}" data-k="${key}">★ S3<span class="cell-s">${Math.round(d.c)}</span></td>`;
            const stepVal = isAnn ? d.momPct : d.dayPct;
            const txt = state.matrixMode === "step" ? fmtPct(stepVal) : state.matrixMode === "price" ? Math.round(d.c) : fmtPct(d.retPct);
            const hVal = state.matrixMode === "step" ? stepVal : d.retPct;
            return `<td class="day-cell ${tgt}" style="${heatStyle(hVal)}" data-sym="${esc(s.symbol)}" data-k="${key}">${txt}</td>`;
          }).join("")}
        </tr>`;
      }).join("")}</tbody>
    </table>`;
  }

  // TAB 1: Pre-Move Checklist
  function renderChecklistTable(rows) {
    return `<table class="data-table">
      <thead><tr>
        <th>Gate</th><th>Stock / Tier / Sector</th><th>MB / Action</th><th>Signals &amp; Confluence</th>
        <th class="num">Entry S3</th><th class="num">Trail -25%</th><th class="num">200 DMA</th>
        <th class="num">Mcap Cr</th><th class="num">ROCE/ROE</th><th class="num">PAT 3Y / Qtr</th><th class="num">Now %</th><th>Warnings</th><th></th>
      </tr></thead>
      <tbody>${rows.map((s) => {
        const t = tfObj(s), f = s.fundamentals || {}, pinned = Boolean(state.pins[s.symbol]);
        const rr = s.isLender ? f.roe : f.roce;
        const tags = [
          `<span class="tag ${t.triggerType}">${t.triggerType === "touch" ? "TOUCH" : "CROSS"} · ${fmtDt(t.triggerDate || t.triggerMonth)}</span>`,
          s.goldenConfluence ? `<span class="tag conf">✨ Ann+Mon</span>` : "",
          t.abovePivotOnTrig ? `<span class="tag pivot">≥ P</span>` : "",
          s.mbScore >= 65 ? `<span class="tag mb">MB ${Math.round(s.mbScore)}</span>` : "",
          s.isLender ? `<span class="tag lender">Lender</span>` : "",
        ].join("");
        const traps = s.traps.length ? s.traps.map((x) => `<span class="tag trap">${TRAP_LABEL[x] || x}</span>`).join("") : `<span class="tag touch">Clean</span>`;
        return `<tr data-sym="${esc(s.symbol)}">
          <td><span class="gate-badge ${s.trafficLight}">${s.trafficLight}</span></td>
          <td><span class="cell-m">${esc(s.symbol)}</span><span class="cell-s">${esc(s.tier.replace(" 150","").replace(" 250","").replace(" 100",""))} · ${esc(s.industry)}</span></td>
          <td>
            <div class="score-bar-wrap"><div class="score-mini-track"><div class="score-mini-fill" style="width:${s.mbScore ?? s.actionScore}%"></div></div><strong>${s.mbScore != null ? Math.round(s.mbScore) : "—"}</strong></div>
            <span class="cell-s">Act ${Math.round(s.actionScore)}</span>
          </td>
          <td>${tags}</td>
          <td class="num">${fmtINR(t.triggerClose)}</td>
          <td class="num amber">${fmtINR(s.trail25Stop)}</td>
          <td class="num ${s.above200 ? "emerald" : "rose"}">${fmtINR(s.sma200)}</td>
          <td class="num">${f.mcapCr != null ? fmtNum(f.mcapCr, 0) : "—"}</td>
          <td class="num ${rr >= 16 ? "emerald" : ""}">${rr != null ? rr.toFixed(1) + "%" : "—"}</td>
          <td class="num">${f.pat3y != null ? fmtPct1(f.pat3y) : "—"}<span class="cell-s ${f.qPatYoY > 0 ? "emerald" : f.qPatYoY < 0 ? "rose" : ""}">Q ${fmtPct1(f.qPatYoY)}</span></td>
          <td class="num ${t.retSinceTrig >= 0 ? "emerald" : "rose"}"><strong>${fmtPct(t.retSinceTrig)}</strong><span class="cell-s">Pk ${fmtPct(t.peakRetPct)}</span></td>
          <td>${traps}</td>
          <td><button class="pin-btn ${pinned ? "pinned" : ""}" data-pin="${esc(s.symbol)}" type="button">${pinned ? "★" : "☆"}</button></td>
        </tr>`;
      }).join("")}</tbody>
    </table>`;
  }

  // TAB 2: Approaching S3
  function renderApproachingTable(rows) {
    return `<table class="data-table">
      <thead><tr>
        <th>Gate</th><th>Stock / Tier / Sector</th><th>MB Score</th><th>Zone / Confluence</th>
        <th class="num">Close ₹</th><th class="num">Ann S3</th><th class="num">Ann Δ</th>
        <th class="num">Mon S3</th><th class="num">Mon Δ</th><th class="num">ROCE / Qtr</th><th class="num">200 DMA</th><th>Warnings</th><th></th>
      </tr></thead>
      <tbody>${rows.map((s) => {
        const f = s.fundamentals || {}, rr = s.isLender ? f.roe : f.roce, pinned = Boolean(state.pins[s.symbol]);
        const traps = s.traps.length ? s.traps.map((x) => `<span class="tag trap">${TRAP_LABEL[x] || x}</span>`).join("") : `<span class="tag touch">Clean</span>`;
        return `<tr data-sym="${esc(s.symbol)}">
          <td><span class="gate-badge ${s.trafficLight}">${s.trafficLight}</span></td>
          <td><span class="cell-m">${esc(s.symbol)}</span><span class="cell-s">${esc(s.tier)} · ${esc(s.industry)}</span></td>
          <td><div class="score-bar-wrap"><div class="score-mini-track"><div class="score-mini-fill" style="width:${s.mbScore ?? s.actionScore}%"></div></div><strong>${s.mbScore != null ? Math.round(s.mbScore) : "—"}</strong></div></td>
          <td>${s.ann?.nearS3 ? `<span class="tag conf">Near Ann S3</span>` : ""}${s.mon?.nearS3 ? `<span class="tag mb">Near Mon S3</span>` : ""}</td>
          <td class="num">${fmtINR(s.price)}</td>
          <td class="num">${fmtINR(s.ann?.s3)}</td>
          <td class="num ${s.ann?.nearS3 ? "emerald" : "muted"}">${fmtPct1(s.ann?.distToS3Pct)}</td>
          <td class="num">${fmtINR(s.mon?.s3)}</td>
          <td class="num ${s.mon?.nearS3 ? "cyan" : "muted"}">${fmtPct1(s.mon?.distToS3Pct)}</td>
          <td class="num">${rr != null ? rr.toFixed(1) + "%" : "—"}<span class="cell-s">Q ${fmtPct1(f.qPatYoY)}</span></td>
          <td class="num emerald">${fmtINR(s.sma200)}</td>
          <td>${traps}</td>
          <td><button class="pin-btn ${pinned ? "pinned" : ""}" data-pin="${esc(s.symbol)}" type="button">${pinned ? "★" : "☆"}</button></td>
        </tr>`;
      }).join("")}</tbody>
    </table>`;
  }

  // TAB 4: Dual Pivot Ladders (Full Screener Universe)
  function renderLaddersTable(rows) {
    return `<table class="data-table">
      <thead><tr>
        <th class="sticky c-r">#</th><th class="sticky c-s">Stock / Gate</th><th class="num">Price ₹</th><th class="num">MB</th>
        <th>Annual Camarilla Ladder (S4 · S3 · P · R3 · R4)</th><th class="num">Ann ΔS3</th>
        <th>Monthly Camarilla Ladder (S4 · S3 · P · R3 · R4)</th><th class="num">Mon ΔS3</th>
        <th class="num">200 DMA</th><th class="num">Trail -25%</th>
      </tr></thead>
      <tbody>${rows.slice(0, 180).map((s, i) => `<tr data-sym="${esc(s.symbol)}">
        <td class="sticky c-r"><span class="cell-m">${i + 1}</span><span class="cell-s">${Math.round(s.actionScore)}</span></td>
        <td class="sticky c-s"><span class="cell-m">${esc(s.symbol)} <span class="gate-badge ${s.trafficLight}" style="font-size:8.5px;padding:1px 5px">${s.trafficLight}</span></span><span class="cell-s">${esc(s.tier)} · ${esc(s.industry)}</span></td>
        <td class="num">${fmtINR(s.price)}</td>
        <td class="num">${s.mbScore != null ? Math.round(s.mbScore) : "—"}</td>
        <td>${renderLadder(s.price, s.ann)}</td>
        <td class="num ${s.ann?.nearS3 ? "emerald" : "muted"}">${fmtPct1(s.ann?.distToS3Pct)}</td>
        <td>${renderLadder(s.price, s.mon)}</td>
        <td class="num ${s.mon?.nearS3 ? "cyan" : "muted"}">${fmtPct1(s.mon?.distToS3Pct)}</td>
        <td class="num ${s.above200 ? "emerald" : "rose"}">${fmtINR(s.sma200)}</td>
        <td class="num muted">${fmtINR(s.trail25Stop)}</td>
      </tr>`).join("")}</tbody>
    </table>`;
  }

  // TAB 5: My Journal (LTCG Countdown + Pinned Watchlist)
  function renderJournalView() {
    let invested = 0, currVal = 0, ltcgCnt = 0, alerts = 0;
    const today = new Date();
    const posHtml = state.journal.map((j, idx) => {
      const s = BY_SYM.get(j.sym);
      const livePx = s?.price ?? j.price;
      const buyVal = j.price * j.qty, nowVal = livePx * j.qty;
      const pnl = nowVal - buyVal, pnlPct = ((livePx / j.price) - 1) * 100;
      const days = Math.max(0, Math.floor((today - new Date(j.date)) / 86400000));
      const isLtcg = days > 365; if (isLtcg) ltcgCnt++;
      invested += buyVal; currVal += nowVal;
      const peakRef = Math.max(j.price, s?.hi52 ?? livePx, livePx);
      const trail = peakRef * 0.75;
      const tags = [];
      if (s && livePx < (s.ann?.s4 ?? -1)) tags.push(`<span class="tag trap">&lt;Ann S4</span>`);
      if (livePx < trail) tags.push(`<span class="tag trap">Hit -25% Trail</span>`);
      if (s?.sma200 && livePx < s.sma200) tags.push(`<span class="tag cross">&lt;200 DMA</span>`);
      if (s?.ann?.aboveR3 && !tags.length) tags.push(`<span class="tag conf">Above R3 · Ride!</span>`);
      if (!tags.length) tags.push(`<span class="tag touch">Hold Trend</span>`);
      if (tags.some((t) => t.includes("trap") || t.includes("cross"))) alerts++;
      return `<tr data-sym="${esc(j.sym)}">
        <td><strong>${esc(j.sym)}</strong></td><td>${esc(j.date)}</td><td class="num">${days}d</td>
        <td>${isLtcg ? `<span class="gate-badge GREEN">LTCG 12.5%</span>` : `<span class="gate-badge AMBER">STCG (${366 - days}d)</span>`}</td>
        <td class="num">${fmtINR(j.price)}</td><td class="num">${fmtINR(livePx)}</td><td class="num">${j.qty}</td>
        <td class="num ${pnl >= 0 ? "emerald" : "rose"}">${pnl >= 0 ? "+" : ""}₹${fmtNum(pnl, 0)} (${fmtPct1(pnlPct)})</td>
        <td class="num muted">${fmtINR(trail)}</td><td>${tags.join(" ")}</td><td class="small muted">${esc(j.notes || "—")}</td>
        <td><button class="pin-btn" data-del="${idx}" type="button">✕</button></td>
      </tr>`;
    }).join("");
    const pinSyms = Object.keys(state.pins).filter((k) => !state.journal.some((j) => j.sym === k));
    const pinRows = pinSyms.map((sym) => {
      const s = BY_SYM.get(sym); if (!s) return "";
      return `<tr data-sym="${esc(sym)}"><td><strong>${esc(sym)}</strong> <span class="tag win">Pinned</span></td><td colspan="2" class="small muted">Watchlist</td>
        <td><span class="gate-badge ${s.trafficLight}">${s.trafficLight}</span></td><td class="num">—</td><td class="num">${fmtINR(s.price)}</td><td colspan="3" class="small muted">Ann ΔS3 ${fmtPct1(s.ann?.distToS3Pct)} · Mon ΔS3 ${fmtPct1(s.mon?.distToS3Pct)}</td>
        <td><button class="btn btn-xs btn-primary" data-prefill="${esc(sym)}" type="button">+ Log Buy</button></td><td class="small muted">${esc(state.pins[sym]?.note || "—")}</td>
        <td><button class="pin-btn pinned" data-pin="${esc(sym)}" type="button">★</button></td></tr>`;
    }).join("");
    const totalPnl = currVal - invested;
    return `<div class="journal-wrap">
      <form id="journalForm" class="journal-form">
        <input id="jSym" class="search-input" list="symbolList" placeholder="Symbol (e.g. BALUFORGE)" required />
        <datalist id="symbolList">${ALL.map((s) => `<option value="${esc(s.symbol)}">${esc(s.companyName)}</option>`).join("")}</datalist>
        <input id="jDate" class="select-input" type="date" value="${new Date().toISOString().slice(0, 10)}" required />
        <input id="jPrice" class="select-input" type="number" step="0.01" placeholder="Buy Price ₹" required />
        <input id="jQty" class="select-input" type="number" step="1" placeholder="Qty" required />
        <input id="jNotes" class="search-input" placeholder="Capex / thesis note" style="width:210px" />
        <button class="btn btn-primary" type="submit">+ Add Position</button>
      </form>
      <div class="journal-kpis">
        <div class="stat-box"><div class="k">Invested</div><div class="v">₹${fmtNum(invested, 0)}</div></div>
        <div class="stat-box"><div class="k">Current Value</div><div class="v">₹${fmtNum(currVal, 0)}</div></div>
        <div class="stat-box"><div class="k">Unrealized P&amp;L</div><div class="v ${totalPnl >= 0 ? "emerald" : "rose"}">${totalPnl >= 0 ? "+" : ""}₹${fmtNum(totalPnl, 0)}</div></div>
        <div class="stat-box"><div class="k">LTCG Eligible</div><div class="v cyan">${ltcgCnt}/${state.journal.length}</div></div>
        <div class="stat-box"><div class="k">Exit Alerts</div><div class="v ${alerts ? "rose" : "emerald"}">${alerts}</div></div>
      </div>
      <table class="data-table">
        <thead><tr><th>Symbol</th><th>Buy Date</th><th class="num">Days</th><th>Tax Band</th><th class="num">Buy ₹</th><th class="num">Live ₹</th><th class="num">Qty</th><th class="num">P&amp;L</th><th class="num">Trail -25%</th><th>Exit Check</th><th>Note</th><th></th></tr></thead>
        <tbody>${posHtml}${pinRows || (posHtml ? "" : `<tr><td colspan="12" class="empty-state">No positions or pinned stocks yet. Click ☆ on any stock or add a buy above.</td></tr>`)}</tbody>
      </table>
    </div>`;
  }

  function render() {
    if (!DATA) { el("asOfBadge").textContent = "Missing data/multibagger_data.js"; return; }
    const trigRows = filterTriggered();
    const appRows = filterApproaching();
    const ladRows = applyCommonFilters(ALL).sort((a, b) => (b.actionScore ?? 0) - (a.actionScore ?? 0));
    renderBacktestBar(trigRows, appRows, ladRows);

    const vc = el("viewContainer"), es = el("emptyState");
    if (state.tab === "journal") {
      es.classList.add("hidden");
      vc.innerHTML = renderJournalView();
      bindJournalForm();
      return;
    }
    const activeRows = state.tab === "approaching" ? appRows : state.tab === "ladders" ? ladRows : trigRows;
    if (!activeRows.length) { vc.innerHTML = ""; es.classList.remove("hidden"); return; }
    es.classList.add("hidden");
    if (state.tab === "matrix") vc.innerHTML = renderMatrixTable(trigRows);
    else if (state.tab === "checklist") vc.innerHTML = renderChecklistTable(trigRows);
    else if (state.tab === "approaching") vc.innerHTML = renderApproachingTable(appRows);
    else if (state.tab === "ladders") vc.innerHTML = renderLaddersTable(ladRows);
  }

  function bindJournalForm() {
    const form = el("journalForm");
    if (!form) return;
    form.onsubmit = (e) => {
      e.preventDefault();
      const sym = el("jSym").value.trim().toUpperCase();
      const date = el("jDate").value, price = Number(el("jPrice").value), qty = Number(el("jQty").value), notes = el("jNotes").value.trim();
      if (!sym || !date || !(price > 0) || !(qty > 0)) return;
      state.journal.unshift({ sym, date, price, qty, notes });
      saveJson(JOURNAL_KEY, state.journal);
      render();
    };
  }

  function openDrawer(sym) {
    const s = BY_SYM.get(sym); if (!s) return;
    const f = s.fundamentals || {}, t = tfObj(s);
    el("dGate").className = `gate-badge ${s.trafficLight}`; el("dGate").textContent = s.trafficLight;
    el("dSymbol").textContent = s.symbol;
    const stText = t?.status || s.signalLabel;
    el("dStatus").className = `status-pill ${stText.includes("R4") ? "hit-r4" : stText.includes("R3") ? "hit-r3" : stText.includes("Hold") ? "holding" : "below"}`;
    el("dStatus").textContent = stText;
    el("dSub").textContent = `${s.companyName} · ${s.tier} · ${s.industry}${s.isLender ? " (Bank/NBFC)" : ""}`;

    const lvRows = (lv) => lv ? `
      <div class="kv"><span>R4 (Milestone)</span><span class="violet">${fmtINR(lv.r4)}</span></div>
      <div class="kv"><span>R3 (No hard cap!)</span><span class="amber">${fmtINR(lv.r3)}</span></div>
      <div class="kv"><span>Pivot (P)</span><span>${fmtINR(lv.p)}</span></div>
      <div class="kv"><span><b>S3 (Buy Zone)</b></span><span class="emerald"><b>${fmtINR(lv.s3)} (${fmtPct1(lv.distToS3Pct)})</b></span></div>
      <div class="kv"><span>S4 (Stop Ref)</span><span class="rose">${fmtINR(lv.s4)}</span></div>
      <div class="kv"><span>Prior Range %</span><span>${lv.rangePct}%</span></div>` : `<div class="muted small">—</div>`;

    el("drawerBody").innerHTML = `
      <div class="stats-grid">
        <div class="stat-box"><div class="k">Live Price</div><div class="v">${fmtINR(s.price)}</div></div>
        <div class="stat-box"><div class="k">Action / MB Score</div><div class="v cyan">${Math.round(s.actionScore)} / ${s.mbScore != null ? Math.round(s.mbScore) : "—"}</div></div>
        <div class="stat-box"><div class="k">Trail -25% Stop</div><div class="v amber">${fmtINR(s.trail25Stop)}</div></div>
        <div class="stat-box"><div class="k">200 DMA</div><div class="v ${s.above200 ? "emerald" : "rose"}">${fmtINR(s.sma200)} ${s.s200Rising ? "↗" : "↘"}</div></div>
        <div class="stat-box"><div class="k">12M / 6M / 1M</div><div class="v small">${fmtPct1(s.ret12m)} · ${fmtPct1(s.ret6m)} · ${fmtPct1(s.ret1m)}</div></div>
        <div class="stat-box"><div class="k">ADTV / 52W DD</div><div class="v small">₹${fmtNum(s.adtvCr, 1)}Cr · ${fmtPct1(s.dd52h)}</div></div>
      </div>
      <div class="d-sec"><h3>60-Day Price vs 200 DMA, Annual S3 &amp; Monthly S3</h3>${renderSpark(s.spark, s)}</div>
      <div class="d-2col">
        <div class="d-sec"><h3>Annual Camarilla (${DATA.activeYear})</h3>${renderLadder(s.price, s.ann)}${lvRows(s.ann)}</div>
        <div class="d-sec"><h3>Monthly Camarilla (${DATA.activeMonth})</h3>${renderLadder(s.price, s.mon)}${lvRows(s.mon)}</div>
      </div>
      <div class="d-sec">
        <h3>Fundamentals ${f.source ? `<span class="small muted">(${esc(f.source)})</span>` : `<span class="amber small">(Import Screener CSV to enrich)</span>`}</h3>
        <div class="d-2col">
          <div>
            <div class="kv"><span>Market Cap</span><b>${f.mcapCr != null ? "₹" + fmtNum(f.mcapCr, 0) + " Cr" : "—"}</b></div>
            <div class="kv"><span>P/E · PEG</span><span>${fmtNum(f.pe, 1)} · ${fmtNum(f.peg, 2)}</span></div>
            <div class="kv"><span>${s.isLender ? "ROCE (skip)" : "ROCE"} / ROE</span><span>${fmtNum(f.roce, 1)}% / ${fmtNum(f.roe, 1)}%</span></div>
            <div class="kv"><span>D/E · 3Y CFO/PAT</span><span>${s.isLender ? "N/A (Lender)" : `${fmtNum(f.debtToEquity, 2)} · ${f.cfoPat3y != null ? f.cfoPat3y + "x" : "—"}`}</span></div>
          </div>
          <div>
            <div class="kv"><span>Sales 3Y / 5Y</span><span>${fmtPct1(f.sales3y)} / ${fmtPct1(f.sales5y)}</span></div>
            <div class="kv"><span>PAT 3Y / 5Y</span><span>${fmtPct1(f.pat3y)} / ${fmtPct1(f.pat5y)}</span></div>
            <div class="kv"><span>Qtr PAT YoY</span><b class="${f.qPatYoY > 0 ? "emerald" : f.qPatYoY < 0 ? "rose" : ""}">${fmtPct1(f.qPatYoY)}</b></div>
            <div class="kv"><span>Prom % / FII+DII Δ</span><span>${fmtNum(f.promoterPct, 1)}% / ${fmtPct1(f.instChg3q)}</span></div>
          </div>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-primary" id="dAddBuy" type="button">+ Log Buy in Journal</button>
        <button class="btn btn-secondary" id="dPinBtn" type="button">${state.pins[s.symbol] ? "★ Unpin" : "☆ Pin to Watchlist"}</button>
        <a class="btn btn-secondary" href="https://www.screener.in/company/${encodeURIComponent(s.symbol)}/consolidated/" target="_blank" rel="noopener">Screener.in ↗</a>
        <a class="btn btn-secondary" href="https://in.tradingview.com/chart/?symbol=NSE%3A${encodeURIComponent(s.symbol)}" target="_blank" rel="noopener">TradingView ↗</a>
      </div>`;
    el("drawerBackdrop").classList.remove("hidden");
    el("drawer").classList.remove("hidden");
    el("dAddBuy").onclick = () => { closeDrawer(); state.tab = "journal"; syncTabs(); render(); el("jSym").value = s.symbol; el("jPrice").value = s.price; el("jQty").focus(); };
    el("dPinBtn").onclick = () => { togglePin(s.symbol); openDrawer(s.symbol); render(); };
  }

  function closeDrawer() { el("drawerBackdrop").classList.add("hidden"); el("drawer").classList.add("hidden"); }
  function togglePin(sym) {
    if (state.pins[sym]) delete state.pins[sym];
    else state.pins[sym] = { pinnedAt: new Date().toISOString().slice(0, 10) };
    saveJson(PINS_KEY, state.pins);
  }
  function syncTabs() {
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === state.tab));
    el("filterBar").classList.toggle("hidden", state.tab === "journal");
  }

  // Hover Tooltip on Matrix cells
  function bindTooltips() {
    const tt = el("tooltip");
    document.body.addEventListener("mousemove", (e) => {
      const td = e.target.closest("td[data-k]");
      if (!td) { tt.classList.add("hidden"); return; }
      const s = BY_SYM.get(td.dataset.sym); if (!s) return;
      const isAnn = state.timeframe === "annual";
      const t = tfObj(s), d = (isAnn ? t?.monthly : t?.daily)?.[td.dataset.k];
      if (!d) { tt.classList.add("hidden"); return; }
      tt.innerHTML = `<div class="tt-head"><span>${esc(s.symbol)}</span><span>${fmtDt(td.dataset.k)}</span></div>
        <div class="tt-grid">
          <span class="k">Close</span><span class="v">${fmtINR(d.c)}</span>
          ${d.h != null ? `<span class="k">O / H / L</span><span class="v">${Math.round(d.o)} / ${Math.round(d.h)} / ${Math.round(d.l)}</span>` : ""}
          <span class="k">% vs S3</span><span class="v ${d.retPct >= 0 ? "emerald" : "rose"}">${fmtPct(d.retPct)}</span>
          <span class="k">${isAnn ? "MoM %" : "Day %"}</span><span class="v">${fmtPct(isAnn ? d.momPct : d.dayPct)}</span>
          <span class="k">MB Score</span><span class="v cyan">${s.mbScore != null ? Math.round(s.mbScore) : "—"}</span>
          <span class="k">S3 / R3</span><span class="v">${Math.round(t.s3)} / ${Math.round(t.r3)}</span>
        </div>`;
      tt.style.left = Math.min(window.innerWidth - 245, e.clientX + 14) + "px";
      tt.style.top = Math.min(window.innerHeight - 160, e.clientY + 14) + "px";
      tt.classList.remove("hidden");
    });
  }

  // Screener CSV Merge
  function parseCsv(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return;
    const split = (line) => { const o = []; let cur = "", q = false; for (const ch of line) { if (ch === '"') { q = !q; continue; } if (ch === "," && !q) { o.push(cur.trim()); cur = ""; continue; } cur += ch; } o.push(cur.trim()); return o; };
    const hdr = split(lines[0]).map((h) => h.toLowerCase());
    const find = (...ps) => hdr.findIndex((h) => ps.some((p) => h.includes(p)));
    const numAt = (c, i) => { if (i < 0 || !c[i]) return null; const n = Number(String(c[i]).replace(/[,%₹\s]/g, "")); return Number.isFinite(n) ? n : null; };
    const iSym = find("nse code", "symbol", "ticker"), iName = find("name");
    let merged = 0;
    for (let i = 1; i < lines.length; i++) {
      const c = split(lines[i]);
      let sym = iSym >= 0 ? (c[iSym] || "").toUpperCase().trim() : "";
      if (!sym && iName >= 0) { const hit = ALL.find((s) => s.companyName.toLowerCase().includes((c[iName] || "").toLowerCase())); if (hit) sym = hit.symbol; }
      if (!sym || !BY_SYM.has(sym)) continue;
      const o = {};
      const put = (k, idx) => { const v = numAt(c, idx); if (v != null) o[k] = v; };
      put("mcapCr", find("market cap")); put("pe", find("price to earning", "p/e"));
      put("roce", find("roce", "return on capital")); put("roe", find("roe", "return on equity"));
      put("sales3y", find("sales growth 3", "sales var 3")); put("pat3y", find("profit growth 3", "profit var 3"));
      put("qPatYoY", find("qtr profit var", "quarterly profit")); put("debtToEquity", find("debt to equity"));
      put("peg", find("peg")); put("promoterPct", find("promoter holding")); put("pledgedPct", find("pledge")); put("gnpa", find("gnpa", "gross npa"));
      if (Object.keys(o).length) { state.csvOverrides[sym] = { ...(state.csvOverrides[sym] || {}), ...o }; merged++; }
    }
    if (merged) { saveJson(CSV_KEY, state.csvOverrides); buildStocks(); render(); }
    alert(merged ? `Merged fundamentals for ${merged} stocks!` : "No matching symbols found in CSV.");
  }

  function exportCsv() {
    const rows = state.tab === "approaching" ? filterApproaching() : state.tab === "ladders" ? applyCommonFilters(ALL) : filterTriggered();
    const hdr = ["Symbol", "Tier", "Industry", "Gate", "Timeframe", "TrigDate", "TrigType", "Price", "S3", "R3", "RetVsS3%", "ActionScore", "MBScore", "ROCE", "ROE", "PAT3Y", "QtrPAT", "DE", "PEG", "Trail25"];
    const lines = [hdr.join(","), ...rows.map((s) => {
      const t = tfObj(s), f = s.fundamentals || {};
      return [s.symbol, s.tier, `"${s.industry}"`, s.trafficLight, state.timeframe, t?.triggerDate || t?.triggerMonth || "", t?.triggerType || "", s.price, t?.s3 ?? "", t?.r3 ?? "", t?.retSinceTrig ?? "", s.actionScore, s.mbScore ?? "", f.roce ?? "", f.roe ?? "", f.pat3y ?? "", f.qPatYoY ?? "", f.debtToEquity ?? "", f.peg ?? "", s.trail25Stop ?? ""].join(",");
    })];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `multibagger_camarilla_${DATA.dataAsOf}.csv`; a.click();
  }

  function init() {
    const theme = localStorage.getItem(THEME_KEY) || "dark";
    document.documentElement.setAttribute("data-theme", theme);
    el("themeBtn").textContent = theme === "dark" ? "☀" : "☾";

    buildStocks();
    const inds = Array.from(new Set(ALL.map((s) => s.industry))).sort();
    el("industrySelect").innerHTML = `<option value="all">All Industries (${inds.length})</option>` + inds.map((i) => `<option value="${esc(i)}">${esc(i)}</option>`).join("");

    document.querySelectorAll(".nav-tab").forEach((b) => b.onclick = () => { state.tab = b.dataset.tab; syncTabs(); render(); });
    const bindPills = (id, key) => el(id).querySelectorAll(".pill").forEach((p) => p.onclick = () => {
      el(id).querySelectorAll(".pill").forEach((x) => x.classList.remove("active"));
      p.classList.add("active"); state[key] = p.dataset.val; render();
    });
    bindPills("timeframeGroup", "timeframe");
    bindPills("gateFilter", "gate");
    bindPills("triggerFilter", "trigger");
    bindPills("tierFilter", "tier");
    bindPills("matrixModeGroup", "matrixMode");

    el("hideTrapsChk").onchange = (e) => { state.hideTraps = e.target.checked; render(); };
    el("fundOnlyChk").onchange = (e) => { state.fundOnly = e.target.checked; render(); };
    el("sweetMcapChk").onchange = (e) => { state.sweetMcap = e.target.checked; render(); };
    el("sectorTrackSelect").onchange = (e) => { state.sectorTrack = e.target.value; render(); };
    el("industrySelect").onchange = (e) => { state.industry = e.target.value; render(); };
    el("sortSelect").onchange = (e) => { state.sort = e.target.value; render(); };
    el("searchInput").oninput = (e) => { state.search = e.target.value; render(); };

    el("themeBtn").onclick = () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next); localStorage.setItem(THEME_KEY, next);
      el("themeBtn").textContent = next === "dark" ? "☀" : "☾"; render();
    };
    el("guideBtn").onclick = () => el("infoBackdrop").classList.remove("hidden");
    el("closeInfoBtn").onclick = () => el("infoBackdrop").classList.add("hidden");
    el("infoBackdrop").onclick = (e) => { if (e.target === el("infoBackdrop")) el("infoBackdrop").classList.add("hidden"); };
    el("closeDrawerBtn").onclick = closeDrawer;
    el("drawerBackdrop").onclick = closeDrawer;
    el("exportBtn").onclick = exportCsv;

    // Info popovers
    document.body.addEventListener("click", (e) => {
      const ib = e.target.closest(".i-btn[data-info]");
      const pop = el("infoPopover");
      if (ib) {
        e.stopPropagation();
        const r = ib.getBoundingClientRect();
        pop.innerHTML = INFO_TEXT[ib.dataset.info] || "";
        pop.style.left = Math.min(window.innerWidth - 280, Math.max(8, r.left)) + "px";
        pop.style.top = (r.bottom + 6) + "px";
        pop.classList.remove("hidden");
        return;
      }
      pop.classList.add("hidden");

      const pin = e.target.closest("[data-pin]");
      if (pin) { e.stopPropagation(); togglePin(pin.dataset.pin); render(); return; }
      const del = e.target.closest("[data-del]");
      if (del) { e.stopPropagation(); state.journal.splice(Number(del.dataset.del), 1); saveJson(JOURNAL_KEY, state.journal); render(); return; }
      const pre = e.target.closest("[data-prefill]");
      if (pre) { e.stopPropagation(); const s = BY_SYM.get(pre.dataset.prefill); el("jSym").value = pre.dataset.prefill; el("jPrice").value = s?.price ?? ""; el("jQty").focus(); return; }
      const row = e.target.closest("tr[data-sym]");
      if (row) openDrawer(row.dataset.sym);
    });

    el("csvImportInput").onchange = async (e) => { const f = e.target.files?.[0]; if (f) parseCsv(await f.text()); e.target.value = ""; };
    window.addEventListener("dragover", (e) => { e.preventDefault(); el("dropOverlay").classList.remove("hidden"); });
    window.addEventListener("dragleave", (e) => { if (!e.relatedTarget) el("dropOverlay").classList.add("hidden"); });
    window.addEventListener("drop", async (e) => { e.preventDefault(); el("dropOverlay").classList.add("hidden"); const f = e.dataTransfer?.files?.[0]; if (f && f.name.toLowerCase().endsWith(".csv")) parseCsv(await f.text()); });

    bindTooltips();
    render();
  }

  init();
})();
