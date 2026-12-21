(() => {
  const data = window.ANNUAL_CAMARILLA_DATA;
  if (!data?.manifest?.length) { document.getElementById("asOfBadge").textContent = "Run fetch_annual_data.mjs"; return; }

  const JOURNAL_KEY = "camarilla_annual_journal_v1";
  const loadJournal = () => { try { return JSON.parse(localStorage.getItem(JOURNAL_KEY) || "{}"); } catch { return {}; } };
  const saveJournal = (j) => localStorage.setItem(JOURNAL_KEY, JSON.stringify(j));

  const state = {
    year: data.activeYear || data.manifest[0].year,
    tab: "matrix",
    gate: "GREEN",
    trigger: "touch",
    hideTraps: true,
    industry: "all",
    matrixMode: "ret",
    sortBy: "trigNew",
    search: "",
  };

  const el = (id) => document.getElementById(id);
  const infoBtn = (k) => `<button class="i-btn" data-info="${k}" type="button" aria-label="Info">i</button>`;
  const INFO_DEFS = {
    s3focus: "<strong>S3 Only:</strong> Entries trigger at Annual S3. S4-only entries excluded; S4 is stop-loss floor & post-S3 bonus.",
    tabChecklist: "<strong>Checklist:</strong> All Annual S3-triggered stocks ranked by Readiness (setup quality), R:R & traps.",
    tabApproaching: "<strong>Approaching:</strong> Nifty 500 stocks within −3% to +4.5% of Annual S3, pre-trigger.",
    tabMatrix: "<strong>Matrix:</strong> Month-by-month % move from trigger month (★ S3) Jan→Dec.",
    tabJournal: "<strong>Journal:</strong> Pinned stocks, entry price, P&L & notes saved in browser.",
    btCount: "Stocks matching active filters.",
    btWin: "% of filtered stocks finishing above trigger close.",
    btAvg: "Mean % return from trigger close to latest close.",
    btBig: "Filtered stocks gaining ≥ +15% since trigger close.",
    btR3: "Filtered stocks touching R3 / R4 after trigger month.",
    gateAll: "<strong>Gate Order:</strong> 1) RED rules → 2) GREEN rules → 3) Remaining = AMBER.",
    gateGreen: "<strong>GREEN — Incl:</strong> Ready ≥55 & ≤1 trap (not Low R:R); incl. ≥62 & 0 traps. <strong>Excl:</strong> Fund. Red, Low R:R, ≥2 traps, Falling Trend + Weak Sector. <em>Un-enriched = no fund. trap yet.</em>",
    gateAmber: "<strong>AMBER — Incl:</strong> Ready 38–54 (≤2 traps), OR Ready ≥55 w/ 2 traps, OR Ready ≥55 w/ Low R:R. <strong>Excl:</strong> RED & GREEN rules.",
    gateRed: "<strong>RED — Incl:</strong> Fund. Red, OR Falling Trend + Weak Sector, OR ≥3 traps, OR Ready &lt;38. <strong>Excl:</strong> Mid/high-Ready setups w/ ≤2 traps.",
    trigAll: "Includes Touch & Reclaim and Strict Cross at Annual S3.",
    trigTouch: "<strong>Touch &amp; Reclaim:</strong> Prior mo close ≥ S3, low ≤ S3, closed ≥ S3 same month.",
    trigCross: "<strong>Strict Cross:</strong> Prior mo close &lt; S3, then recovered to close ≥ S3.",
    trigPivot: "<strong>Closed ≥ P:</strong> Trigger close ≥ Classic Pivot P = (H+L+C)/3.",
    traps: "<strong>Traps:</strong> Falling Trend (10m SMA), Wide Range ≥70%, Low R:R &lt;1.2, Weak Sector, Fund. Red.",
    cellMode: "<strong>Cells:</strong> % vs S3 = cumulative from trigger; MoM % = month change; Close ₹ = price.",
    sortInfo: "<strong>Readiness:</strong> Pre-move score (0–100). <strong>Rank:</strong> Post-move return/hold/target score.",
    colReady: "<strong>Readiness (0–100):</strong> Trend/RS 25 + Rej/P 25 + Mom 20 + Sector 15 + Range/Win 15. Not a buy signal alone.",
    colSignals: "Trigger type/month, Pivot P, Prior-yr +20% winner & S4→S3 flag.",
    colStop: "<strong>Hard Stop:</strong> min(trigger low, S4). Setup invalidation level.",
    colAdd: "<strong>Add ≥ P:</strong> Classic Pivot P = (H+L+C)/3. Optional 50% add-on level.",
    colRR: "<strong>R:R:</strong> (R3−Close)/(Close−Stop). Hit = already ≥R3. — = risk &lt;1%.",
    colRS: "<strong>RS:</strong> 6m return minus Nifty 50. <strong>RSI ↗:</strong> Bullish divergence.",
    colWarn: "Active trap flags. <strong>Clean</strong> = 0 traps.",
    secPlan: "50% entry at S3, stop below S4/low, optional 50% add above Pivot P.",
    secFund: "On-demand Tapetide check: Score, Earnings YoY, Pledge %, News sentiment.",
    secReady: "<strong>Weights:</strong> Trend/RS 25, Rej/P 25, Mom 20, Sector 15, Range/Win 15.",
  };
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const fmtINR = (v) => (v == null ? "—" : "₹" + Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const fmtPct = (v) => (v == null ? "—" : `${v > 0 ? "+" : ""}${Number(v).toFixed(2)}%`);
  const fmtMo = (mk) => { if (!mk) return "—"; const [y, m] = mk.split("-"); return `${MONTHS[Number(m) - 1]} ${y.slice(2)}`; };
  const fmtDate = (iso, withYear = false) => {
    if (!iso) return "—";
    const [y, m, d] = iso.split("-");
    return `${d} ${MONTHS[Number(m) - 1]}${withYear ? " " + y.slice(2) : ""}`;
  };
  const trapLabel = {
    BELOW_FALLING_200DMA: "Below Falling Trend",
    WIDE_RANGE_70: "Wide Range ≥70%",
    WEAK_SECTOR: "Lagging Sector",
    LOW_RR: "Low R:R (<1.2)",
    FUNDAMENTAL_RED: "Fundamental Red",
  };

  function statusCls(st) {
    if (st === "Hit R4") return "hit-r4";
    if (st === "Hit R3") return "hit-r3";
    if (st === "Holding S3") return "holding";
    return "below";
  }

  function heatStyle(pct) {
    if (pct == null) return "";
    const dark = document.documentElement.getAttribute("data-theme") !== "light";
    const i = Math.min(1, Math.abs(Math.max(-25, Math.min(25, pct))) / 22);
    if (pct > 0) return `background: rgba(16,185,129,${(dark ? 0.08 + i * 0.36 : 0.07 + i * 0.25).toFixed(3)}); color:${dark ? (i > 0.55 ? "#d1fae5" : "#6ee7b7") : "#065f46"};`;
    if (pct < 0) return `background: rgba(244,63,94,${(dark ? 0.08 + i * 0.36 : 0.07 + i * 0.25).toFixed(3)}); color:${dark ? (i > 0.55 ? "#ffe4e6" : "#fda4af") : "#9f1239"};`;
    return "";
  }

  function snap() { return data.years[state.year]; }

  function populateSelectors() {
    el("yearSelect").innerHTML = data.manifest.map((y) => `<option value="${y.year}">${y.label}${y.archived ? " (Archived)" : " (Active)"}</option>`).join("");
    el("yearSelect").value = state.year;
    el("hideTrapsChk").checked = state.hideTraps;
    el("sortSelect").value = state.sortBy;
    populateIndustries();
  }
  function populateIndustries() {
    const s = snap();
    const inds = Array.from(new Set([...s.rows.map((r) => r.industry), ...(s.approaching || []).map((a) => a.industry)].filter(Boolean))).sort();
    el("industrySelect").innerHTML = `<option value="all">All Industries (${inds.length})</option>` + inds.map((x) => `<option value="${x}">${x}</option>`).join("");
    if (!inds.includes(state.industry)) state.industry = "all";
    el("industrySelect").value = state.industry;
  }

  function filterTriggered(s) {
    let rows = [...s.rows];
    if (state.gate !== "all") rows = rows.filter((r) => r.trafficLight === state.gate);
    if (state.trigger === "touch") rows = rows.filter((r) => r.triggerType === "touch");
    else if (state.trigger === "cross") rows = rows.filter((r) => r.triggerType === "cross");
    else if (state.trigger === "pivot") rows = rows.filter((r) => r.abovePivotOnTrig);
    if (state.hideTraps) rows = rows.filter((r) => r.traps.length === 0);
    if (state.industry !== "all") rows = rows.filter((r) => r.industry === state.industry);
    const q = state.search.trim().toLowerCase();
    if (q) rows = rows.filter((r) => r.symbol.toLowerCase().includes(q) || r.companyName.toLowerCase().includes(q) || r.industry.toLowerCase().includes(q));
    rows.sort((a, b) => {
      switch (state.sortBy) {
        case "rank": return a.rank - b.rank;
        case "retDesc": return b.currentRetPct - a.currentRetPct;
        case "rrDesc": return (b.planner.rrRatio ?? -1) - (a.planner.rrRatio ?? -1);
        case "trigNew": return b.triggerMonth.localeCompare(a.triggerMonth) || b.readinessScore - a.readinessScore;
        case "rsDesc": return (b.tech.rsVsNifty ?? -99) - (a.tech.rsVsNifty ?? -99);
        default: return b.readinessScore - a.readinessScore || b.currentRetPct - a.currentRetPct;
      }
    });
    return rows;
  }

  function filterApproaching(s) {
    let rows = [...(s.approaching || [])];
    if (state.gate !== "all") rows = rows.filter((r) => r.trafficLight === state.gate);
    if (state.hideTraps) rows = rows.filter((r) => r.traps.length === 0);
    if (state.industry !== "all") rows = rows.filter((r) => r.industry === state.industry);
    const q = state.search.trim().toLowerCase();
    if (q) rows = rows.filter((r) => r.symbol.toLowerCase().includes(q) || r.companyName.toLowerCase().includes(q) || r.industry.toLowerCase().includes(q));
    return rows;
  }

  function renderBacktestBar(s, rows) {
    const n = rows.length;
    el("btCount").textContent = n;
    el("btGreen").textContent = rows.filter((r) => r.trafficLight === "GREEN").length;
    const wins = rows.filter((r) => r.currentRetPct > 0).length;
    const avg = n ? rows.reduce((a, r) => a + r.currentRetPct, 0) / n : 0;
    const big = rows.filter((r) => r.currentRetPct >= 15).length;
    const hitR = rows.filter((r) => r.hitR3Month).length;
    const hitR4 = rows.filter((r) => r.hitR4Month).length;
    el("btWin").textContent = n ? `${((wins / n) * 100).toFixed(0)}%` : "—";
    el("btAvg").textContent = n ? fmtPct(avg) : "—";
    el("btAvg").className = avg > 0 ? "emerald" : avg < 0 ? "rose" : "";
    el("btBig").textContent = n ? `${big} (${((big / n) * 100).toFixed(0)}%)` : "—";
    el("btR3").textContent = `${hitR} / ${hitR4}`;

    const nc = el("newChip");
    if (s.newTriggers?.length) {
      nc.classList.remove("hidden");
      nc.textContent = `New: ${s.newTriggers.slice(0, 4).join(", ")}${s.newTriggers.length > 4 ? ` +${s.newTriggers.length - 4}` : ""}`;
    } else nc.classList.add("hidden");
  }

  function renderChecklistTable(s, rows) {
    const j = loadJournal();
    return `<table class="data-table">
      <thead><tr>
        <th>Gate ${infoBtn("gateAll")}</th><th>Stock / Sector</th><th>Readiness ${infoBtn("colReady")}</th><th>Signal Tags ${infoBtn("colSignals")}</th>
        <th class="num">Entry (S3)</th><th class="num">Stop (S4) ${infoBtn("colStop")}</th><th class="num">Add ≥ P ${infoBtn("colAdd")}</th>
        <th class="num">Target R3</th><th class="num">R:R ${infoBtn("colRR")}</th><th class="num">RS / RSI ${infoBtn("colRS")}</th>
        <th class="num">Now %</th><th>Warnings / Traps ${infoBtn("colWarn")}</th><th></th>
      </tr></thead>
      <tbody>${rows.map((r) => {
        const pinned = Boolean(j[r.symbol]);
        const tags = [
          `<span class="tag ${r.triggerType}">${r.triggerType === "touch" ? "TOUCH" : "CROSS"} · ${r.triggerDate ? fmtDate(r.triggerDate, true) : fmtMo(r.triggerMonth)}</span>`,
          r.abovePivotOnTrig ? `<span class="tag pivot">≥ P</span>` : "",
          r.isPriorWinner ? `<span class="tag win">Prior +20%</span>` : "",
          r.reclaimedAfterS4 ? `<span class="tag win">S4→S3</span>` : "",
        ].join("");
        const secTag = r.sectorQuartile === "top" ? `<span class="tag sec-top">Sec #${r.sectorRank}</span>` : r.sectorQuartile === "bottom" ? `<span class="tag sec-bot">Sec #${r.sectorRank}</span>` : `<span class="tag neutral">Sec #${r.sectorRank}</span>`;
        const traps = r.traps.length ? r.traps.map((t) => `<span class="tag trap">${trapLabel[t] || t}</span>`).join("") : `<span class="tag touch">Clean</span>`;
        return `<tr data-sym="${r.symbol}">
          <td><span class="gate-badge ${r.trafficLight}">${r.trafficLight}</span></td>
          <td><span class="cell-m">${r.symbol} ${secTag}</span><span class="cell-s">${r.industry}</span></td>
          <td>
            <div class="score-bar-wrap">
              <div class="score-mini-track"><div class="score-mini-fill" style="width:${r.readinessScore}%"></div></div>
              <strong>${r.readinessScore.toFixed(0)}</strong>
            </div>
            <span class="cell-s">Perf #${r.rank}</span>
          </td>
          <td>${tags}</td>
          <td class="num">${fmtINR(r.planner.entry50)}</td>
          <td class="num rose">${fmtINR(r.planner.hardStop)}</td>
          <td class="num cyan">${fmtINR(r.planner.addOnAtPivot)}</td>
          <td class="num emerald">${fmtINR(r.planner.target1)}</td>
          <td class="num ${r.planner.rrRatio >= 1.5 ? "emerald" : r.planner.rrRatio != null && r.planner.rrRatio < 1.2 ? "rose" : ""}">${r.planner.rrRatio != null ? `${r.planner.rrRatio.toFixed(1)}:1` : "Hit"}</td>
          <td class="num"><span class="${r.tech.rsVsNifty >= 0 ? "emerald" : "rose"}">${fmtPct(r.tech.rsVsNifty)}</span><span class="cell-s">RSI ${r.tech.rsi ?? "—"}${r.tech.rsiDiv ? " ↗" : ""}</span></td>
          <td class="num ${r.currentRetPct >= 0 ? "emerald" : "rose"}"><strong>${fmtPct(r.currentRetPct)}</strong><span class="cell-s">Pk ${fmtPct(r.peakRetPct)}</span></td>
          <td>${traps}</td>
          <td><button class="pin-btn ${pinned ? "pinned" : ""}" data-pin="${r.symbol}" type="button" title="Save to Journal">${pinned ? "★" : "☆"}</button></td>
        </tr>`;
      }).join("")}</tbody>
    </table>`;
  }

  function renderApproachingTable(rows) {
    const j = loadJournal();
    return `<table class="data-table">
      <thead><tr>
        <th>Gate ${infoBtn("gateAll")}</th><th>Stock / Sector</th><th>Readiness ${infoBtn("colReady")}</th><th>Zone</th>
        <th class="num">Close ₹</th><th class="num">Ann S3</th><th class="num">Dist %</th>
        <th class="num">Stop (S4) ${infoBtn("colStop")}</th><th class="num">R3 Target</th><th class="num">R:R ${infoBtn("colRR")}</th>
        <th class="num">RS / RSI ${infoBtn("colRS")}</th><th>Warnings ${infoBtn("colWarn")}</th><th></th>
      </tr></thead>
      <tbody>${rows.map((a) => {
        const pinned = Boolean(j[a.symbol]);
        const traps = a.traps.length ? a.traps.map((t) => `<span class="tag trap">${trapLabel[t] || t}</span>`).join("") : `<span class="tag touch">Clean</span>`;
        return `<tr data-approach="${a.symbol}">
          <td><span class="gate-badge ${a.trafficLight}">${a.trafficLight}</span></td>
          <td><span class="cell-m">${a.symbol}</span><span class="cell-s">${a.industry} · Sec #${a.sectorRank ?? "—"}</span></td>
          <td><div class="score-bar-wrap"><div class="score-mini-track"><div class="score-mini-fill" style="width:${a.readinessScore}%"></div></div><strong>${a.readinessScore.toFixed(0)}</strong></div></td>
          <td><span class="tag ${a.latestClose >= a.s3 ? "pivot" : "win"}">${a.zone}</span>${a.isPriorWinner ? `<span class="tag win">Prior +20%</span>` : ""}</td>
          <td class="num">${fmtINR(a.latestClose)}</td>
          <td class="num violet">${fmtINR(a.s3)}</td>
          <td class="num ${a.distFromS3Pct >= 0 ? "emerald" : "rose"}">${fmtPct(a.distFromS3Pct)}</td>
          <td class="num rose">${fmtINR(a.s4)}</td>
          <td class="num emerald">${fmtINR(a.r3)}</td>
          <td class="num">${a.rr != null ? `${a.rr.toFixed(1)}:1` : "—"}</td>
          <td class="num"><span class="${a.rsVsNifty >= 0 ? "emerald" : "rose"}">${fmtPct(a.rsVsNifty)}</span><span class="cell-s">RSI ${a.rsi ?? "—"}${a.rsiDiv ? " ↗" : ""}</span></td>
          <td>${traps}</td>
          <td><button class="pin-btn ${pinned ? "pinned" : ""}" data-pin="${a.symbol}" type="button">${pinned ? "★" : "☆"}</button></td>
        </tr>`;
      }).join("")}</tbody>
    </table>`;
  }

  function renderMatrixTable(s, rows) {
    const cols = s.calendarColumns;
    return `<table class="data-table">
      <thead><tr>
        <th class="sticky c-r">#</th>
        <th class="sticky c-s">Stock / Gate</th>
        <th class="sticky c-t">Entry Mo</th>
        <th class="sticky c-ret">Now %</th>
        ${cols.map((c) => `<th class="month-cell ${c.status === "upcoming" ? "upcoming" : ""}">${c.label}</th>`).join("")}
      </tr></thead>
      <tbody>${rows.map((r) => `<tr data-sym="${r.symbol}">
        <td class="sticky c-r"><span class="cell-m">${r.rank}</span><span class="cell-s">${r.rankScore.toFixed(0)}</span></td>
        <td class="sticky c-s">
          <span class="cell-m">${r.symbol} <span class="gate-badge ${r.trafficLight}" style="font-size:8.5px;padding:1px 5px">${r.trafficLight}</span></span>
          <span class="cell-s">${r.triggerType === "touch" ? "Touch" : "Cross"}${r.abovePivotOnTrig ? " · ≥P" : ""}</span>
        </td>
        <td class="sticky c-t"><span class="cell-m">${r.triggerDate ? fmtDate(r.triggerDate) : fmtMo(r.triggerMonth)}</span><span class="cell-s">S3 ${r.levels.s3.toFixed(0)}</span></td>
        <td class="sticky c-ret"><span class="cell-m ${r.currentRetPct >= 0 ? "emerald" : "rose"}">${fmtPct(r.currentRetPct)}</span><span class="cell-s">Pk ${fmtPct(r.peakRetPct)}</span></td>
        ${cols.map((c) => {
          if (c.status === "upcoming") return `<td class="month-cell upcoming">—</td>`;
          const d = r.monthly[c.monthKey];
          if (!d) return `<td class="month-cell pre">·</td>`;
          if (d.retPct == null) return `<td class="month-cell pre" data-sym="${r.symbol}" data-mk="${c.monthKey}">·</td>`;
          const tgt = d.hitR4 ? "r4-dot" : d.hitR3 ? "r3-dot" : "";
          if (d.isTrigger) return `<td class="month-cell trig ${tgt}" data-sym="${r.symbol}" data-mk="${c.monthKey}">★ S3<span class="cell-s">${r.triggerDate ? fmtDate(r.triggerDate) + " · " : ""}${d.c.toFixed(0)}</span></td>`;
          const txt = state.matrixMode === "mom" ? fmtPct(d.momChgPct) : state.matrixMode === "price" ? d.c.toFixed(0) : fmtPct(d.retPct);
          return `<td class="month-cell ${tgt}" style="${heatStyle(state.matrixMode === "mom" ? d.momChgPct : d.retPct)}" data-sym="${r.symbol}" data-mk="${c.monthKey}">${txt}</td>`;
        }).join("")}
      </tr>`).join("")}</tbody>
    </table>`;
  }

  function renderJournalTab(s) {
    const j = loadJournal();
    const entries = Object.entries(j);
    if (!entries.length) return `<div class="empty-state">No stocks pinned yet. Click the ☆ star on any row or save notes inside a stock's detail drawer.</div>`;
    return `<table class="data-table">
      <thead><tr><th>Stock</th><th>My Status</th><th class="num">My Entry ₹</th><th class="num">Latest ₹</th><th class="num">My P&amp;L %</th><th>Notes</th><th></th></tr></thead>
      <tbody>${entries.map(([sym, item]) => {
        const live = s.rows.find((r) => r.symbol === sym) || (s.approaching || []).find((a) => a.symbol === sym);
        const cur = live?.latestClose ?? null;
        const pnl = item.entryPrice && cur ? ((cur - item.entryPrice) / item.entryPrice) * 100 : null;
        return `<tr data-sym="${sym}">
          <td><strong>${sym}</strong></td>
          <td><span class="tag ${item.status === "Entered" ? "touch" : item.status === "Skipped" ? "trap" : "pivot"}">${item.status || "Watching"}</span></td>
          <td class="num">${item.entryPrice ? fmtINR(item.entryPrice) : "—"}</td>
          <td class="num">${fmtINR(cur)}</td>
          <td class="num ${pnl > 0 ? "emerald" : pnl < 0 ? "rose" : ""}">${fmtPct(pnl)}</td>
          <td class="muted">${(item.notes || "").replace(/</g, "&lt;")}</td>
          <td><button class="pin-btn pinned" data-unpin="${sym}" type="button">Remove</button></td>
        </tr>`;
      }).join("")}</tbody>
    </table>`;
  }

  function buildChart(s, r) {
    const pts = s.activeMonths.map((mk) => (r.monthly[mk] ? { mk, ...r.monthly[mk] } : null)).filter(Boolean);
    if (pts.length < 2) return "";
    const vals = [...pts.map((p) => p.c), r.levels.s3, r.levels.s4, Math.min(r.levels.r3, Math.max(...pts.map((p) => p.c)) * 1.06)];
    const minV = Math.min(...vals) * 0.96, maxV = Math.max(...vals) * 1.04, span = maxV - minV || 1;
    const W = 500, H = 155, pL = 8, pR = 62, pT = 16, pB = 22;
    const x = (i) => pL + (i / (pts.length - 1)) * (W - pL - pR);
    const y = (v) => pT + ((maxV - v) / span) * (H - pT - pB);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.c).toFixed(1)}`).join(" ");
    const ti = pts.findIndex((p) => p.isTrigger);
    return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <line x1="${pL}" y1="${y(r.levels.s4).toFixed(1)}" x2="${W - pR}" y2="${y(r.levels.s4).toFixed(1)}" stroke="#f43f5e" stroke-dasharray="3 3" stroke-opacity="0.6" />
      <text x="${W - pR + 4}" y="${(y(r.levels.s4) + 3).toFixed(1)}" fill="#f43f5e" font-size="9">SL ${r.levels.s4.toFixed(0)}</text>
      <line x1="${pL}" y1="${y(r.levels.s3).toFixed(1)}" x2="${W - pR}" y2="${y(r.levels.s3).toFixed(1)}" stroke="#a78bfa" stroke-dasharray="5 3" />
      <text x="${W - pR + 4}" y="${(y(r.levels.s3) + 3).toFixed(1)}" fill="#a78bfa" font-size="9" font-weight="bold">S3 ${r.levels.s3.toFixed(0)}</text>
      ${r.levels.r3 >= minV && r.levels.r3 <= maxV ? `<line x1="${pL}" y1="${y(r.levels.r3).toFixed(1)}" x2="${W - pR}" y2="${y(r.levels.r3).toFixed(1)}" stroke="#10b981" stroke-dasharray="3 3" stroke-opacity="0.7" /><text x="${W - pR + 4}" y="${(y(r.levels.r3) + 3).toFixed(1)}" fill="#10b981" font-size="9">R3 ${r.levels.r3.toFixed(0)}</text>` : ""}
      <path d="${d}" fill="none" stroke="${r.currentRetPct >= 0 ? "#10b981" : "#f43f5e"}" stroke-width="2.2" />
      ${ti >= 0 ? `<circle cx="${x(ti).toFixed(1)}" cy="${y(pts[ti].c).toFixed(1)}" r="4.5" fill="#a78bfa" stroke="#070b13" stroke-width="1.5" />` : ""}
      <text x="${pL}" y="${H - 4}" fill="#64748b" font-size="9">${fmtMo(pts[0].mk)}</text>
      <text x="${W - pR}" y="${H - 4}" text-anchor="end" fill="#64748b" font-size="9">${fmtMo(pts.at(-1).mk)}</text>
    </svg>`;
  }

  function openDrawer(symbol) {
    const s = snap();
    const r = s.rows.find((x) => x.symbol === symbol);
    if (!r) return;
    const j = loadJournal();
    const jItem = j[symbol] || { status: "Watching", entryPrice: r.planner.entry50, notes: "" };
    const lo = Math.min(r.levels.s4, r.latestClose) * 0.96, hi = Math.max(r.levels.r4, r.latestClose) * 1.04;
    const pos = (v) => `${Math.max(2, Math.min(98, ((v - lo) / (hi - lo || 1)) * 100)).toFixed(1)}%`;
    const enr = r.enrichment;

    el("dGate").className = `gate-badge ${r.trafficLight}`; el("dGate").textContent = r.trafficLight;
    el("dSymbol").textContent = r.symbol;
    el("dStatus").className = `status-pill ${statusCls(r.status)}`; el("dStatus").textContent = r.status;
    el("dSub").textContent = `${r.companyName} · ${r.industry} (Sector #${r.sectorRank}) · Readiness ${r.readinessScore}/100`;

    el("drawerBody").innerHTML = `
      <div class="d-sec">
        <h3>Price Path vs Annual S3 / Stop (S4) / Target (R3)</h3>
        ${buildChart(s, r)}
        <div class="ladder-track">
          <div class="ladder-tick" style="left:${pos(r.levels.s4)}"></div>
          <div class="ladder-tick" style="left:${pos(r.levels.s3)}"></div>
          <div class="ladder-tick" style="left:${pos(r.levels.pivot)}"></div>
          <div class="ladder-tick" style="left:${pos(r.levels.r3)}"></div>
          <div class="ladder-tick" style="left:${pos(r.levels.r4)}"></div>
          <div class="ladder-pin" style="left:${pos(r.latestClose)}" title="Latest Close ${fmtINR(r.latestClose)}"></div>
        </div>
        <div class="ladder-labels">
          <div><span class="rose">Stop/S4</span>${fmtINR(r.levels.s4)}</div>
          <div><span class="violet">S3</span>${fmtINR(r.levels.s3)}</div>
          <div><span class="cyan">Pivot</span>${fmtINR(r.levels.pivot)}</div>
          <div><span class="amber">R3</span>${fmtINR(r.levels.r3)}</div>
          <div><span class="emerald">R4</span>${fmtINR(r.levels.r4)}</div>
        </div>
      </div>

      <div class="d-sec">
        <h3>Scale-In &amp; Risk:Reward Plan ${infoBtn("secPlan")}</h3>
        <div class="stats-grid">
          <div class="stat-box"><div class="k">Touched S3 Date</div><div class="v violet">${r.triggerDate ? fmtDate(r.triggerDate, true) : fmtMo(r.triggerMonth)}</div></div>
          <div class="stat-box"><div class="k">50% Entry (S3)</div><div class="v">${fmtINR(r.planner.entry50)}</div></div>
          <div class="stat-box"><div class="k">Hard Stop (S4/Low)</div><div class="v rose">${fmtINR(r.planner.hardStop)}</div></div>
          <div class="stat-box"><div class="k">50% Add-On (≥ P)</div><div class="v cyan">${fmtINR(r.planner.addOnAtPivot)}</div></div>
          <div class="stat-box"><div class="k">Target 1 (R3)</div><div class="v emerald">${fmtINR(r.planner.target1)}</div></div>
          <div class="stat-box"><div class="k">Target 2 (R4)</div><div class="v emerald">${fmtINR(r.planner.target2)}</div></div>
          <div class="stat-box"><div class="k">Current R:R</div><div class="v">${r.planner.rrRatio != null ? `${r.planner.rrRatio.toFixed(2)}:1` : "Above R3"}</div></div>
        </div>
      </div>

      <div class="d-sec">
        <h3>Fundamental, Ownership &amp; News Gate (Tapetide MCP) ${infoBtn("secFund")}</h3>
        ${enr && enr.earningsStatus ? `
          <div class="stats-grid">
            <div class="stat-box"><div class="k">Tapetide Score</div><div class="v">${enr.tapetideScore ?? "—"}</div></div>
            <div class="stat-box"><div class="k">Earnings</div><div class="v">${enr.earningsStatus}</div></div>
            <div class="stat-box"><div class="k">Promoter Pledge</div><div class="v">${enr.promoterPledgePct != null ? enr.promoterPledgePct + "%" : "—"}</div></div>
          </div>
          ${enr.newsSummary?.length ? `<ul class="small muted" style="margin:8px 0 0;padding-left:16px">${enr.newsSummary.map((n) => `<li><strong>[${n.sentiment}]</strong> ${n.title} (${n.date})</li>`).join("")}</ul>` : ""}
        ` : `<p class="small muted" style="margin:0 0 4px">Pending on-demand Tapetide check (run inside <code>camarilla-s3-screener/</code> after daily quota resets):</p>
          <pre class="code-box">node enrich_tapetide.mjs --symbol=${r.symbol}</pre>`}
      </div>

      <div class="d-sec">
        <h3>Pre-Move Readiness Breakdown (${r.readinessScore}/100) ${infoBtn("secReady")}</h3>
        <div class="score-row"><span>Trend &amp; RS</span><div class="score-mini-track"><div class="score-mini-fill" style="width:${(r.readinessBreakdown.trendPts / 25) * 100}%"></div></div><span class="num">${r.readinessBreakdown.trendPts}/25</span></div>
        <div class="score-row"><span>Rejection &amp; P</span><div class="score-mini-track"><div class="score-mini-fill" style="width:${(r.readinessBreakdown.rejPts / 25) * 100}%"></div></div><span class="num">${r.readinessBreakdown.rejPts}/25</span></div>
        <div class="score-row"><span>Momentum Turn</span><div class="score-mini-track"><div class="score-mini-fill" style="width:${(r.readinessBreakdown.momPts / 20) * 100}%"></div></div><span class="num">${r.readinessBreakdown.momPts}/20</span></div>
        <div class="score-row"><span>Sector Tailwind</span><div class="score-mini-track"><div class="score-mini-fill" style="width:${(r.readinessBreakdown.secPts / 15) * 100}%"></div></div><span class="num">${r.readinessBreakdown.secPts}/15</span></div>
        <div class="score-row"><span>Range &amp; Winner</span><div class="score-mini-track"><div class="score-mini-fill" style="width:${(r.readinessBreakdown.volPts / 15) * 100}%"></div></div><span class="num">${r.readinessBreakdown.volPts}/15</span></div>
      </div>

      <div class="d-sec">
        <h3>My Journal Note (Saved Locally)</h3>
        <div class="journal-form">
          <select id="jStatus"><option ${jItem.status === "Watching" ? "selected" : ""}>Watching</option><option ${jItem.status === "Entered" ? "selected" : ""}>Entered</option><option ${jItem.status === "Skipped" ? "selected" : ""}>Skipped</option></select>
          <input id="jEntry" type="number" step="0.05" placeholder="My Entry ₹" value="${jItem.entryPrice || ""}" />
          <textarea id="jNotes" placeholder="Reason, catalysts, invalidation…">${jItem.notes || ""}</textarea>
          <button id="jSaveBtn" class="btn btn-link" type="button">Save Note</button>
          <button id="jDelBtn" class="btn btn-ghost" type="button">Remove</button>
        </div>
      </div>
    `;

    el("jSaveBtn").onclick = () => {
      const cur = loadJournal();
      cur[symbol] = { status: el("jStatus").value, entryPrice: Number(el("jEntry").value) || null, notes: el("jNotes").value };
      saveJournal(cur); updateTabCounts(); render();
    };
    el("jDelBtn").onclick = () => {
      const cur = loadJournal(); delete cur[symbol]; saveJournal(cur); updateTabCounts(); render(); closeDrawer();
    };

    el("drawerBackdrop").classList.remove("hidden");
    el("drawer").classList.remove("hidden");
  }

  function closeDrawer() {
    el("drawerBackdrop").classList.add("hidden");
    el("drawer").classList.add("hidden");
  }

  function renderArchive() {
    el("archiveBody").innerHTML = data.manifest.map((y) => {
      const s = data.years[y.year];
      return `<tr>
        <td><strong>${y.label}</strong></td>
        <td><span class="mode-badge ${y.archived ? "archive" : "live"}">${y.archived ? "ARCHIVE" : "LIVE"}</span></td>
        <td>CY ${y.sourceYear}</td><td>${y.dataAsOf}</td>
        <td class="num">${s.summary.totalTracked}</td>
        <td class="num emerald">${s.summary.greenCount}</td>
        <td class="num">${s.summary.winRatePct.toFixed(0)}%</td>
        <td class="num amber">${s.summary.hitR3Count}/${s.summary.hitR4Count}</td>
        <td class="num ${s.summary.avgRetPct >= 0 ? "emerald" : "rose"}"><strong>${fmtPct(s.summary.avgRetPct)}</strong></td>
        <td>${s.summary.topPerformer ? `${s.summary.topPerformer.symbol} (${fmtPct(s.summary.topPerformer.retPct)})` : "—"}</td>
        <td><button class="btn btn-secondary" data-yr="${y.year}" type="button">View</button></td>
      </tr>`;
    }).join("");
    el("archiveBody").querySelectorAll("[data-yr]").forEach((b) => b.onclick = () => {
      state.year = b.dataset.yr; el("yearSelect").value = state.year; populateIndustries(); el("archivePanel").classList.add("hidden"); render();
    });
  }

  function updateTabCounts() {
    const s = snap();
    el("cntChecklist").textContent = s.rows.length;
    el("cntApproaching").textContent = (s.approaching || []).length;
    el("cntMatrix").textContent = s.rows.length;
    el("cntJournal").textContent = Object.keys(loadJournal()).length;
  }

  function render() {
    const s = snap();
    el("modeBadge").textContent = s.archived ? "ARCHIVE" : "LIVE";
    el("modeBadge").className = `mode-badge ${s.archived ? "archive" : "live"}`;
    el("asOfBadge").textContent = `As of ${s.dataAsOf} · Levels from CY ${s.sourceYear}`;
    el("universeLabel").textContent = `${data.universeValid}/${data.universeTotal} equities`;
    updateTabCounts();

    const rows = filterTriggered(s);
    const appRows = filterApproaching(s);
    renderBacktestBar(s, rows);
    el("matrixModeGroup").classList.toggle("hidden", state.tab !== "matrix");

    const box = el("viewContainer");
    let html = "";
    if (state.tab === "checklist") html = rows.length ? renderChecklistTable(s, rows) : "";
    else if (state.tab === "approaching") html = appRows.length ? renderApproachingTable(appRows) : "";
    else if (state.tab === "matrix") html = rows.length ? renderMatrixTable(s, rows) : "";
    else html = renderJournalTab(s);

    box.innerHTML = html;
    el("emptyState").classList.toggle("hidden", Boolean(html) || state.tab === "journal");
    renderArchive();
  }

  function exportCsv() {
    const s = snap(), rows = filterTriggered(s);
    const hdr = ["Gate","ReadyScore","PerfRank","Symbol","Industry","SectorRank","TriggerType","TriggerMonth","S3TouchDate","AbovePivot","S4Stop","S3","Pivot","R3","R4","Latest","ReturnPct","PeakPct","RR","RSvsNifty","RSI","Traps"];
    const lines = [hdr.join(",")];
    for (const r of rows) {
      lines.push([r.trafficLight, r.readinessScore, r.rank, r.symbol, `"${r.industry}"`, r.sectorRank, r.triggerType, r.triggerMonth, r.triggerDate ?? "", r.abovePivotOnTrig, r.planner.hardStop, r.levels.s3, r.levels.pivot, r.levels.r3, r.levels.r4, r.latestClose, r.currentRetPct, r.peakRetPct, r.planner.rrRatio ?? "", r.tech.rsVsNifty, r.tech.rsi ?? "", `"${r.traps.join("|")}"`].join(","));
    }
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a"); a.href = url; a.download = `annual-s3-screener-${s.year}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  // Bindings
  document.querySelectorAll(".nav-tab").forEach((b) => b.onclick = () => {
    document.querySelectorAll(".nav-tab").forEach((x) => x.classList.remove("active"));
    b.classList.add("active"); state.tab = b.dataset.tab; render();
  });
  function bindPills(id, key) {
    el(id).onclick = (e) => {
      const b = e.target.closest(".pill"); if (!b) return;
      el(id).querySelectorAll(".pill").forEach((x) => x.classList.remove("active"));
      b.classList.add("active"); state[key] = b.dataset.val; render();
    };
  }
  bindPills("gateFilter", "gate");
  bindPills("triggerFilter", "trigger");
  bindPills("matrixModeGroup", "matrixMode");
  el("hideTrapsChk").onchange = (e) => { state.hideTraps = e.target.checked; render(); };
  el("industrySelect").onchange = (e) => { state.industry = e.target.value; render(); };
  el("sortSelect").onchange = (e) => { state.sortBy = e.target.value; render(); };
  el("searchInput").oninput = (e) => { state.search = e.target.value; render(); };
  el("yearSelect").onchange = (e) => { state.year = e.target.value; populateIndustries(); closeDrawer(); render(); };
  el("archiveBtn").onclick = () => el("archivePanel").classList.toggle("hidden");
  el("closeArchiveBtn").onclick = () => el("archivePanel").classList.add("hidden");
  el("exportBtn").onclick = exportCsv;
  el("infoBtn").onclick = () => el("infoBackdrop").classList.remove("hidden");
  el("closeInfoBtn").onclick = () => el("infoBackdrop").classList.add("hidden");
  el("infoBackdrop").onclick = (e) => { if (e.target === el("infoBackdrop")) el("infoBackdrop").classList.add("hidden"); };
  el("closeDrawerBtn").onclick = closeDrawer;
  el("drawerBackdrop").onclick = closeDrawer;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeDrawer(); el("infoBackdrop").classList.add("hidden"); } });
  el("themeBtn").onclick = () => {
    const nxt = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", nxt); el("themeBtn").textContent = nxt === "dark" ? "☀" : "☾"; render();
  };

  el("viewContainer").onclick = (e) => {
    const pin = e.target.closest("[data-pin]");
    if (pin) {
      e.stopPropagation();
      const sym = pin.dataset.pin, j = loadJournal();
      if (j[sym]) delete j[sym]; else j[sym] = { status: "Watching", entryPrice: null, notes: "" };
      saveJournal(j); updateTabCounts(); render(); return;
    }
    const unpin = e.target.closest("[data-unpin]");
    if (unpin) { e.stopPropagation(); const j = loadJournal(); delete j[unpin.dataset.unpin]; saveJournal(j); updateTabCounts(); render(); return; }
    const tr = e.target.closest("tr[data-sym]");
    if (tr) openDrawer(tr.dataset.sym);
  };

  el("viewContainer").onmousemove = (e) => {
    const td = e.target.closest("td.month-cell[data-sym][data-mk]");
    const tt = el("tooltip");
    if (!td) { tt.classList.add("hidden"); return; }
    const r = snap().rows.find((x) => x.symbol === td.dataset.sym);
    const d = r?.monthly?.[td.dataset.mk];
    if (!r || !d) { tt.classList.add("hidden"); return; }
    const extraDate = d.isTrigger && r.triggerDate
      ? `<span class="k">S3 Date</span><span class="v violet">${fmtDate(r.triggerDate, true)}</span>` +
        (r.triggerReclaimDate && r.triggerReclaimDate !== r.triggerDate ? `<span class="k">Reclaimed</span><span class="v emerald">${fmtDate(r.triggerReclaimDate, true)}</span>` : "")
      : "";
    tt.innerHTML = `<div class="tt-head"><span>${r.symbol} · ${fmtMo(td.dataset.mk)}</span><span class="${d.isTrigger ? "violet" : d.retPct > 0 ? "emerald" : "rose"}">${d.isTrigger ? "★ S3" : fmtPct(d.retPct)}</span></div>
      <div class="tt-grid">${extraDate}<span class="k">O / H</span><span class="v">${d.o.toFixed(1)} / ${d.h.toFixed(1)}</span><span class="k">L / C</span><span class="v">${d.l.toFixed(1)} / ${d.c.toFixed(1)}</span><span class="k">MoM %</span><span class="v">${fmtPct(d.momChgPct)}</span><span class="k">S3 / R3</span><span class="v">${r.levels.s3.toFixed(0)} / ${r.levels.r3.toFixed(0)}</span></div>`;
    tt.classList.remove("hidden");
    let x = e.clientX + 14, y = e.clientY + 14;
    if (x + 220 > window.innerWidth) x = e.clientX - 230;
    if (y + 120 > window.innerHeight) y = e.clientY - 130;
    tt.style.left = `${x}px`; tt.style.top = `${y}px`;
  };
  el("viewContainer").onmouseleave = () => el("tooltip").classList.add("hidden");

  // Compact 'i' button definition popover (hover + click/tap, never triggers parent tab/pill)
  const pop = el("infoPopover");
  let popPinned = false;
  function showInfo(btn) {
    const html = INFO_DEFS[btn.dataset.info];
    if (!html) return;
    pop.innerHTML = html;
    pop.classList.remove("hidden");
    const r = btn.getBoundingClientRect();
    const pw = pop.offsetWidth || 240, ph = pop.offsetHeight || 60;
    let x = Math.min(window.innerWidth - pw - 10, Math.max(10, r.left - pw / 2 + r.width / 2));
    let y = r.bottom + 6;
    if (y + ph > window.innerHeight - 10) y = Math.max(10, r.top - ph - 6);
    pop.style.left = `${x}px`; pop.style.top = `${y}px`;
  }
  function hideInfo() { if (!popPinned) pop.classList.add("hidden"); }
  document.addEventListener("mouseover", (e) => { const b = e.target.closest(".i-btn"); if (b && !popPinned) showInfo(b); });
  document.addEventListener("mouseout", (e) => { if (e.target.closest(".i-btn") && !popPinned) hideInfo(); });
  document.addEventListener("click", (e) => {
    const b = e.target.closest(".i-btn");
    if (b) { e.preventDefault(); e.stopPropagation(); popPinned = true; showInfo(b); return; }
    if (!e.target.closest("#infoPopover")) { popPinned = false; pop.classList.add("hidden"); }
  }, true);

  populateSelectors();
  render();
})();
