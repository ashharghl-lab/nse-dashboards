(() => {
  const DATA = window.TOP5_DATA;
  const THEME_KEY = "t5_theme_v1";
  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtINR = (n) => (n == null || !Number.isFinite(n) ? "—" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: n < 100 ? 2 : 0 }));
  const fmtPct = (n) => (n == null || !Number.isFinite(n) ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(2)}%`);
  const signCls = (n) => (n == null ? "muted" : n > 0 ? "emerald" : n < 0 ? "rose" : "muted");

  const state = {
    tab: "today",
    archiveDate: DATA?.dates?.[0] || null,
  };

  function dbBadge(name) {
    const cls = /Annual/i.test(name) ? "ann" : /Monthly/i.test(name) ? "mon" : /Multi/i.test(name) ? "mb" : /Mom/i.test(name) ? "mp" : /Break/i.test(name) ? "bv" : "int";
    return `<span class="db-pill ${cls}">✓ ${esc(name)}</span>`;
  }

  function alertBadge(txt) {
    const cls = /Below|Hit -25%/i.test(txt) ? "bad" : /< 200/i.test(txt) ? "warn" : /Ride/i.test(txt) ? "conf" : "ok";
    return `<span class="tag ${cls}">${esc(txt)}</span>`;
  }

  function heatStyle(v) {
    if (v == null || !Number.isFinite(v)) return "";
    const a = Math.min(0.55, Math.max(0.08, Math.abs(v) / 15));
    const dark = document.documentElement.getAttribute("data-theme") !== "light";
    if (v > 0) return `background:rgba(16,185,129,${a.toFixed(2)});color:${dark ? "#d1fae5" : "#065f46"}`;
    if (v < 0) return `background:rgba(244,63,94,${a.toFixed(2)});color:${dark ? "#ffe4e6" : "#881337"}`;
    return "";
  }

  function updateHeader() {
    if (!DATA) return;
    const s = DATA.summary;
    el("asOfBadge").textContent = `As of ${DATA.dataAsOf} · Nifty 50 ${fmtINR(DATA.niftyPrice)} · Tracked since ${DATA.dates.at(-1) || DATA.dataAsOf}`;
    el("kToday").textContent = `${s.todayCount} / ${s.maxPerDay}`;
    el("kTotal").textContent = `${s.totalPicks} (${s.totalDays}d)`;
    el("kWin").textContent = s.totalPicks ? `${s.winRatePct.toFixed(0)}%` : "—";
    el("kAvg").textContent = s.totalPicks ? fmtPct(s.avgRetPct) : "—";
    el("kAvg").className = signCls(s.avgRetPct);
    el("kAlpha").textContent = s.totalPicks ? fmtPct(s.avgAlphaPct) : "—";
    el("kAlpha").className = signCls(s.avgAlphaPct);
    el("kBest").textContent = s.bestPick ? `${s.bestPick.symbol} ${fmtPct(s.bestPick.retPct)}` : "—";
    el("kWorst").textContent = s.worstPick ? `${s.worstPick.symbol} ${fmtPct(s.worstPick.retPct)}` : "—";
    el("kPool").textContent = `Qualified Pool: ${s.qualifiedPool} (≥${s.minConviction}/100)`;

    el("cntToday").textContent = s.todayCount;
    el("cntTracker").textContent = s.totalPicks;
    el("cntMatrix").textContent = s.totalPicks;
    el("cntArchive").textContent = s.totalDays;
  }

  function renderPickCard(p, rankIdx) {
    const m = p.entryMetrics || {};
    const b = p.breakdown || {};
    return `<article class="pick-card">
      <div class="pc-head">
        <div>
          <div><span class="pc-rank">#${rankIdx + 1}</span><span class="pc-sym">${esc(p.symbol)}</span></div>
          <div class="pc-sub">${esc(p.companyName)} · ${esc(p.tier)} · ${esc(p.industry)}</div>
        </div>
        <div class="pc-conv">
          <div class="big">${Math.round(p.conviction)}</div>
          <div class="lbl">Conviction / 100</div>
        </div>
      </div>

      <div class="db-row">${(p.dashboards || []).map(dbBadge).join("")}</div>

      <div class="score-4">
        <div class="sbox"><span class="k">Align</span><strong>${b.alignment ?? "—"}/35</strong></div>
        <div class="sbox"><span class="k">Timing</span><strong>${b.timing ?? "—"}/25</strong></div>
        <div class="sbox"><span class="k">Quality</span><strong>${b.fundamentals ?? "—"}/25</strong></div>
        <div class="sbox"><span class="k">Flow</span><strong>${b.flow ?? "—"}/15</strong></div>
      </div>

      <div class="lvl-strip">
        <div><span>Entry (Pick)</span><b>${fmtINR(p.entryPrice)}</b></div>
        <div><span>Live / Return</span><b class="${signCls(p.retPct)}">${fmtINR(p.latestPrice)} (${fmtPct(p.retPct)})</b></div>
        <div><span>Trail -25%</span><b class="amber">${fmtINR(p.liveTrail25 ?? m.trail25Stop)}</b></div>
        <div><span>200 DMA</span><b class="${p.latestPrice >= (p.liveSma200 ?? 0) ? "emerald" : "rose"}">${fmtINR(p.liveSma200 ?? m.sma200)}</b></div>
      </div>

      <ul class="reason-list">${(p.reasons || []).map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
      ${(p.risks || []).length ? `<ul class="risk-list">${p.risks.map((r) => `<li>⚠ ${esc(r)}</li>`).join("")}</ul>` : ""}

      <div class="pc-foot">
        <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">
          ${alertBadge(p.exitAlert)}
          <span class="small muted">Picked ${esc(p.pickDate)} · ${p.daysHeld}d · ${esc(p.taxBand || "")}</span>
        </div>
        <div style="display:flex;gap:6px">
          <a class="btn" style="padding:3px 8px;font-size:11px" href="https://www.screener.in/company/${encodeURIComponent(p.symbol)}/consolidated/" target="_blank" rel="noopener">Screener ↗</a>
          <a class="btn" style="padding:3px 8px;font-size:11px" href="https://in.tradingview.com/chart/?symbol=NSE%3A${encodeURIComponent(p.symbol)}" target="_blank" rel="noopener">Chart ↗</a>
        </div>
      </div>
    </article>`;
  }

  function renderToday(dateFilter) {
    const targetDt = dateFilter || DATA.dataAsOf;
    const picks = DATA.picks.filter((p) => p.pickDate === targetDt);
    const runnerBox = !dateFilter && DATA.runnerUp?.length
      ? `<div class="runner-box">
          <h3>Qualified Runner-Ups (Cleared ≥${DATA.summary.minConviction}/100, Ready Next If Slots Open)</h3>
          <table class="data-table">
            <thead><tr><th>Symbol</th><th>Tier / Sector</th><th class="num">Conviction</th><th>Dashboards</th><th class="num">Price ₹</th><th class="num">MB Score</th><th class="num">ROCE/ROE</th><th>Top Reason</th></tr></thead>
            <tbody>${DATA.runnerUp.map((r) => `<tr>
              <td><b>${esc(r.symbol)}</b></td><td class="small muted">${esc(r.tier)} · ${esc(r.industry)}</td>
              <td class="num emerald"><b>${Math.round(r.conviction)}</b></td><td>${r.dashboards.map(dbBadge).join(" ")}</td>
              <td class="num">${fmtINR(r.price)}</td><td class="num">${r.metrics?.mbScore != null ? Math.round(r.metrics.mbScore) : "—"}</td>
              <td class="num">${(r.isLender ? r.metrics?.roe : r.metrics?.roce) != null ? `${(r.isLender ? r.metrics.roe : r.metrics.roce).toFixed(1)}%` : "—"}</td>
              <td class="small muted">${esc(r.reasons?.[0] || "")}</td>
            </tr>`).join("")}</tbody>
          </table>
        </div>` : "";

    return `
      <div class="note-bar">
        <span><strong>${esc(targetDt)}:</strong> Showing <b>${picks.length} of max ${DATA.summary.maxPerDay}</b> picks. ${esc(DATA.summary.note || "")}</span>
        <span class="small muted">Rule: No R3 hard cap — let winners cross 365d for 12.5% LTCG.</span>
      </div>
      ${picks.length
        ? `<div class="picks-grid">${picks.map(renderPickCard).join("")}</div>`
        : `<div class="empty-state">No stocks cleared all safety checks and the ${DATA.summary.minConviction}/100 conviction bar on ${esc(targetDt)}. Staying patient is part of the edge.</div>`}
      ${runnerBox}`;
  }

  function renderTracker() {
    if (!DATA.picks.length) return `<div class="empty-state">No picks tracked yet.</div>`;
    return `<div class="card"><div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th>Pick Date</th><th>Symbol / Tier</th><th class="num">Conv</th><th>Dashboards</th>
        <th class="num">Entry ₹</th><th class="num">Live ₹</th><th class="num">Return %</th>
        <th class="num">Nifty %</th><th class="num">Alpha %</th>
        <th class="num">Peak %</th><th class="num">Max DD</th><th class="num">Days</th><th>Tax Band</th><th>Exit Check</th>
      </tr></thead>
      <tbody>${DATA.picks.map((p) => `<tr>
        <td>${esc(p.pickDate)}</td>
        <td><b>${esc(p.symbol)}</b><div class="small muted">${esc(p.tier)}</div></td>
        <td class="num emerald"><b>${Math.round(p.conviction)}</b></td>
        <td>${(p.dashboards || []).map(dbBadge).join(" ")}</td>
        <td class="num">${fmtINR(p.entryPrice)}</td>
        <td class="num">${fmtINR(p.latestPrice)}</td>
        <td class="num ${signCls(p.retPct)}"><b>${fmtPct(p.retPct)}</b></td>
        <td class="num muted">${fmtPct(p.niftyRetPct)}</td>
        <td class="num ${signCls(p.alphaPct)}"><b>${fmtPct(p.alphaPct)}</b></td>
        <td class="num emerald">${fmtPct(p.peakRetPct)}</td>
        <td class="num rose">${fmtPct(p.maxDrawdownPct)}</td>
        <td class="num">${p.daysHeld}d</td>
        <td><span class="tag ${p.daysHeld > 365 ? "ok" : "warn"}">${esc(p.taxBand || "")}</span></td>
        <td>${alertBadge(p.exitAlert)}</td>
      </tr>`).join("")}</tbody>
    </table></div></div>`;
  }

  function renderMatrix() {
    const dates = DATA.trackDates || [];
    if (!DATA.picks.length || !dates.length) return `<div class="empty-state">Matrix builds day-by-day as picks are tracked.</div>`;
    return `<div class="card"><div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th>Symbol</th><th>Picked</th><th class="num">Entry ₹</th><th class="num">Now %</th>
        ${dates.map((dt) => `<th class="day-cell">${esc(dt.slice(5))}</th>`).join("")}
      </tr></thead>
      <tbody>${DATA.picks.map((p) => {
        const byD = new Map((p.history || []).map((h) => [h.date, h]));
        return `<tr>
          <td><b>${esc(p.symbol)}</b></td>
          <td class="small muted">${esc(p.pickDate)}</td>
          <td class="num">${fmtINR(p.entryPrice)}</td>
          <td class="num ${signCls(p.retPct)}"><b>${fmtPct(p.retPct)}</b></td>
          ${dates.map((dt) => {
            if (dt < p.pickDate) return `<td class="day-cell pre">·</td>`;
            const h = byD.get(dt);
            if (!h) return `<td class="day-cell pre">—</td>`;
            if (dt === p.pickDate) return `<td class="day-cell trig">★ PICK<div class="small">${Math.round(h.c)}</div></td>`;
            return `<td class="day-cell" style="${heatStyle(h.retPct)}">${fmtPct(h.retPct)}</td>`;
          }).join("")}
        </tr>`;
      }).join("")}</tbody>
    </table></div></div>`;
  }

  function renderArchive() {
    const dates = DATA.dates || [];
    if (!dates.length) return `<div class="empty-state">No archived days yet.</div>`;
    if (!state.archiveDate || !dates.includes(state.archiveDate)) state.archiveDate = dates[0];
    return `
      <div class="archive-bar">
        <span class="small muted">Select recommendation date:</span>
        ${dates.map((dt) => `<button class="date-pill ${dt === state.archiveDate ? "active" : ""}" data-dt="${esc(dt)}" type="button">${esc(dt)} (${DATA.picks.filter((p) => p.pickDate === dt).length})</button>`).join("")}
      </div>
      ${renderToday(state.archiveDate)}`;
  }

  function render() {
    if (!DATA) { el("asOfBadge").textContent = "Missing data/top5_data.js"; return; }
    updateHeader();
    const vc = el("viewContainer");
    if (state.tab === "today") vc.innerHTML = renderToday();
    else if (state.tab === "tracker") vc.innerHTML = renderTracker();
    else if (state.tab === "matrix") vc.innerHTML = renderMatrix();
    else if (state.tab === "archive") vc.innerHTML = renderArchive();
  }

  function exportCsv() {
    const hdr = ["PickDate", "Symbol", "Tier", "Industry", "Conviction", "Dashboards", "EntryPrice", "LatestPrice", "Return%", "NiftyRet%", "Alpha%", "PeakRet%", "MaxDD%", "DaysHeld", "TaxBand", "ExitAlert", "Reasons"];
    const lines = [hdr.join(","), ...DATA.picks.map((p) => [
      p.pickDate, p.symbol, p.tier, `"${p.industry}"`, p.conviction, `"${p.dashboards.join("|")}"`,
      p.entryPrice, p.latestPrice, p.retPct, p.niftyRetPct ?? "", p.alphaPct ?? "",
      p.peakRetPct, p.maxDrawdownPct, p.daysHeld, `"${p.taxBand}"`, `"${p.exitAlert}"`,
      `"${(p.reasons || []).join(" ; ").replace(/"/g, '""')}"`
    ].join(","))];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `daily_top5_picks_tracker_${DATA.dataAsOf}.csv`; a.click();
  }

  function init() {
    const theme = localStorage.getItem(THEME_KEY) || "dark";
    document.documentElement.setAttribute("data-theme", theme);
    el("themeBtn").textContent = theme === "dark" ? "☀" : "☾";

    document.querySelectorAll(".nav-tab").forEach((b) => b.onclick = () => {
      state.tab = b.dataset.tab;
      document.querySelectorAll(".nav-tab").forEach((x) => x.classList.toggle("active", x.dataset.tab === state.tab));
      render();
    });
    el("themeBtn").onclick = () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next); localStorage.setItem(THEME_KEY, next);
      el("themeBtn").textContent = next === "dark" ? "☀" : "☾"; render();
    };
    el("guideBtn").onclick = () => el("rulesBackdrop").classList.remove("hidden");
    el("closeRulesBtn").onclick = () => el("rulesBackdrop").classList.add("hidden");
    el("rulesBackdrop").onclick = (e) => { if (e.target === el("rulesBackdrop")) el("rulesBackdrop").classList.add("hidden"); };
    el("exportBtn").onclick = exportCsv;
    document.body.addEventListener("click", (e) => {
      const dp = e.target.closest("[data-dt]");
      if (dp) { state.archiveDate = dp.dataset.dt; render(); }
    });
    render();
  }

  init();
})();
