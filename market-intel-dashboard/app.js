(() => {
  const data = window.MARKET_INTEL_DATA;
  if (!data) { document.getElementById("asOfBadge").textContent = "Run fetch_intel.mjs"; return; }

  const state = {
    tab: "macro",
    monthKey: data.activeMonth,
    yearKey: data.activeYear,
    niftyYear: data.niftyMatrix?.activeYear || data.activeYear,
    niftyView: "both",
    newsScope: "all",
    newsSent: "all",
    search: "",
  };

  const el = (id) => document.getElementById(id);
  const fmtPct = (v) => (v == null ? "—" : `${v > 0 ? "+" : ""}${Number(v).toFixed(2)}%`);
  const fmtNum = (v, dec = 2) => (v == null ? "—" : Number(v).toLocaleString("en-IN", { minimumFractionDigits: dec, maximumFractionDigits: dec }));
  const fmtPp = (v) => (v == null ? "—" : `${v > 0 ? "+" : ""}${Number(v).toFixed(2)}pp`);
  const pctCls = (v) => (v > 0 ? "emerald" : v < 0 ? "rose" : "");
  const sentBadge = (s) => `<span class="pill-tag ${s === "positive" ? "emerald" : s === "negative" ? "rose" : "teal"}">${s}</span>`;
  const esc = (s) => String(s || "").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const mSnap = () => data.months[state.monthKey];
  const ySnap = () => data.years[state.yearKey];

  function initSelectors() {
    el("monthSelect").innerHTML = data.moManifest.map((m) => `<option value="${m.key}">${m.label}${m.isActive ? " (Active)" : " (Archive)"}</option>`).join("");
    el("monthSelect").value = state.monthKey;
    el("yearSelect").innerHTML = data.yrManifest.map((y) => `<option value="${y.key}">${y.label}${y.isActive ? " (Active)" : " (Archive)"}</option>`).join("");
    el("yearSelect").value = state.yearKey;
  }

  function allWatchlistSymbols() {
    return new Set([...(mSnap()?.stocks || []).map((s) => s.symbol), ...(ySnap()?.stocks || []).map((s) => s.symbol)]);
  }

  function renderMacroTab() {
    const s = mSnap() || ySnap();
    const nse = s.nse || {};
    const group = (g) => (s.macro || []).filter((m) => m.group === g);
    const cards = (arr) => arr.map((m) => `
      <div class="macro-card">
        <div class="m-name">${esc(m.name)}</div>
        <div class="m-val">${fmtNum(m.level, m.level >= 1000 ? 0 : 2)} <span class="small muted">${m.unit}</span></div>
        <div class="m-deltas">
          <span>MoM <strong class="${pctCls(m.momPct)}">${fmtPct(m.momPct)}</strong></span>
          <span>YoY <strong class="${pctCls(m.yoyPct)}">${fmtPct(m.yoyPct)}</strong></span>
        </div>
      </div>`).join("");

    const oiHtml = (nse.participantOI || []).filter((r) => r.type !== "TOTAL").map((r) => {
      const lp = r.futIdxLongPct ?? 50;
      const netCls = r.futIdxNet >= 0 ? "emerald" : "rose";
      return `<div class="oi-row">
        <div class="oi-head">
          <strong>${r.type}</strong>
          <span>Idx Fut Long <strong>${lp.toFixed(1)}%</strong> · Net <strong class="${netCls}">${r.futIdxNet > 0 ? "+" : ""}${r.futIdxNet.toLocaleString("en-IN")}</strong></span>
        </div>
        <div class="oi-bar"><div class="oi-long" style="width:${lp}%"></div><div class="oi-short" style="width:${100 - lp}%"></div></div>
        <div class="small muted">Stock Fut Net: <strong class="${pctCls(r.futStkNet)}">${r.futStkNet > 0 ? "+" : ""}${r.futStkNet.toLocaleString("en-IN")}</strong> · Idx Call Net: ${r.optIdxCallNet.toLocaleString("en-IN")} · Put Net: ${r.optIdxPutNet.toLocaleString("en-IN")}</div>
      </div>`;
    }).join("");

    const watch = allWatchlistSymbols();
    const banHtml = (nse.foBan || []).length
      ? `<div class="ban-pills">${nse.foBan.map((sym) => `<span class="ban-pill ${watch.has(sym) ? "hit" : ""}">${sym}${watch.has(sym) ? " ★" : ""}</span>`).join("")}</div>`
      : `<span class="muted">No stocks currently in F&amp;O ban.</span>`;

    const idxRows = (nse.indices || []).map((x) => `<tr>
      <td><strong>${esc(x.name)}</strong></td>
      <td class="num">${fmtNum(x.close, 2)}</td>
      <td class="num ${pctCls(x.changePct)}">${fmtPct(x.changePct)}</td>
      <td class="num">${fmtNum(x.pe, 2)}</td>
      <td class="num">${fmtNum(x.pb, 2)}</td>
      <td class="num">${x.divYield != null ? x.divYield.toFixed(2) + "%" : "—"}</td>
    </tr>`).join("");

    const newsHtml = (s.macroNews || []).slice(0, 6).map((n) => `
      <div class="news-item">
        <div>
          <a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a>
          <div class="news-meta"><span>${esc(n.source)}</span><span>${esc(n.date)}</span>${sentBadge(n.sentiment)}</div>
        </div>
      </div>`).join("");

    return `
      <div class="section-card">
        <h2>Global &amp; Indian Equity Indices <span class="small muted">MoM % &amp; YoY % (Yahoo Finance)</span></h2>
        <div class="macro-grid">${cards(group("indices"))}</div>
      </div>
      <div class="grid-2">
        <div class="section-card">
          <h2>Commodities</h2>
          <div class="macro-grid">${cards(group("commodities"))}</div>
        </div>
        <div class="section-card">
          <h2>FX, Yields &amp; Fear Gauge</h2>
          <div class="macro-grid">${cards(group("fx_rates"))}</div>
        </div>
      </div>
      <div class="grid-2">
        <div class="section-card">
          <h2>FII / DII / Pro / Client F&amp;O Positioning <span class="small muted">NSE OI · ${nse.oiDate || "—"}</span></h2>
          ${oiHtml || `<p class="muted">No OI data available.</p>`}
          <h2 style="margin-top:16px">F&amp;O Ban List <span class="small muted">${nse.foBanDate || ""}</span></h2>
          ${banHtml}
        </div>
        <div class="section-card">
          <h2>Nifty &amp; Sector Index Valuations <span class="small muted">NSE · ${nse.indexDate || "—"}</span></h2>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Index</th><th class="num">Close</th><th class="num">1D %</th><th class="num">P/E</th><th class="num">P/B</th><th class="num">Div Yld</th></tr></thead>
              <tbody>${idxRows}</tbody>
            </table>
          </div>
        </div>
      </div>
      <div class="section-card">
        <h2>Top India Macro News <span class="small muted">Google News RSS</span></h2>
        <div class="news-list">${newsHtml}</div>
      </div>
    `;
  }

  function renderWatchlistTab(scope) {
    const snap = scope === "monthly" ? mSnap() : ySnap();
    const q = state.search.trim().toLowerCase();
    const rows = (snap?.stocks || []).filter((r) =>
      !q || r.symbol.toLowerCase().includes(q) || (r.companyName || "").toLowerCase().includes(q) || (r.industry || "").toLowerCase().includes(q)
    );
    const isMo = scope === "monthly";

    if (!rows.length) return `<div class="section-card"><p class="muted">No filtered stocks match your search.</p></div>`;

    return `<div class="section-card">
      <h2>${isMo ? `Monthly Filtered S3 Picks — ${snap.label} (MoM)` : `Annual Filtered S3 Picks — ${snap.label} (YoY)`} <span class="small muted">Green + Touch &amp; Reclaim + 0 Traps · Click row for full news &amp; quarters</span></h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr>
            <th>Stock</th>
            <th class="num">S3 Ret %</th>
            <th class="num">${isMo ? "Del %" : "Prev Yr %"}</th>
            <th class="num">P/E · ROCE · ROE</th>
            <th class="num">Sales ${isMo ? "QoQ/YoY" : "YoY"}</th>
            <th class="num">PAT ${isMo ? "QoQ/YoY" : "YoY"}</th>
            <th class="num">OPM %</th>
            <th class="num">Promoter / FII / DII (${isMo ? "QoQ" : "YoY"})</th>
            <th>News Sentiment</th>
            <th>Official Links</th>
          </tr></thead>
          <tbody>${rows.map((r) => {
            const f = r.fundamentals;
            const sh = isMo ? f?.shareholdingQ : f?.shareholdingY;
            const fiiD = isMo ? sh?.fiiChg : sh?.fiiYoY;
            const diiD = isMo ? sh?.diiChg : sh?.diiYoY;
            const promD = isMo ? sh?.promoterChg : sh?.promoterYoY;
            const flags = `${r.inFoBan ? `<span class="pill-tag rose">F&O BAN</span>` : ""}${r.deals?.length ? `<span class="pill-tag amber">${r.deals.length} DEAL</span>` : ""}`;
            return `<tr class="clickable" data-scope="${scope}" data-sym="${r.symbol}">
              <td>
                <span class="cell-m">${r.symbol} ${flags}</span>
                <span class="cell-s">${esc(r.industry)}${isMo && r.hasGoldenConfluence ? " · ✨Ann" : ""}</span>
              </td>
              <td class="num"><strong class="${pctCls(r.retPct)}">${fmtPct(r.retPct)}</strong><span class="cell-s">${r.triggerDate || r.triggerMonth}</span></td>
              <td class="num">${isMo ? (r.delPct != null ? r.delPct.toFixed(1) + "%" : "—") : fmtPct(r.prevYearRetPct)}</td>
              <td class="num">${f ? `${f.pe ?? "—"} · ${f.roce ?? "—"}% · ${f.roe ?? "—"}%` : "—"}<span class="cell-s">${f?.marketCapCr ? "MCap ₹" + f.marketCapCr.toLocaleString("en-IN") + " Cr" : ""}</span></td>
              <td class="num">${f?.sales ? `${isMo ? `<span class="${pctCls(f.sales.qoqPct)}">${fmtPct(f.sales.qoqPct)}</span> / ` : ""}<span class="${pctCls(f.sales.yoyPct)}">${fmtPct(f.sales.yoyPct)}</span>` : "—"}</td>
              <td class="num">${f?.netProfit ? `${isMo ? `<span class="${pctCls(f.netProfit.qoqPct)}">${fmtPct(f.netProfit.qoqPct)}</span> / ` : ""}<span class="${pctCls(f.netProfit.yoyPct)}">${fmtPct(f.netProfit.yoyPct)}</span>` : "—"}</td>
              <td class="num">${f?.opm?.latest != null ? f.opm.latest + "%" : "—"}<span class="cell-s">${f?.latestQuarter || ""}</span></td>
              <td class="num">${sh ? `${sh.promoter ?? "—"}% <span class="${pctCls(promD)}">(${fmtPp(promD)})</span><span class="cell-s">FII ${sh.fii ?? "—"}% (${fmtPp(fiiD)}) · DII ${sh.dii ?? "—"}% (${fmtPp(diiD)})</span>` : "—"}</td>
              <td>
                <span class="emerald">+${r.newsSentiment.pos}</span> · <span class="rose">−${r.newsSentiment.neg}</span> · <span class="muted">${r.newsSentiment.neu}</span>
                ${r.news[0] ? `<span class="cell-s" title="${esc(r.news[0].title)}">${esc(r.news[0].title.slice(0, 34))}…</span>` : ""}
              </td>
              <td onclick="event.stopPropagation()">
                <a class="ext-link" href="${esc(r.links.screener)}" target="_blank" rel="noopener">Screener</a>
                <a class="ext-link" href="${esc(r.links.trendlynePledge)}" target="_blank" rel="noopener">Pledge↗</a>
                <a class="ext-link" href="${esc(r.links.nse)}" target="_blank" rel="noopener">NSE</a>
              </td>
            </tr>`;
          }).join("")}</tbody>
        </table>
      </div>
    </div>`;
  }

  function buildUnifiedNews() {
    const items = [];
    const seen = new Set();
    const push = (n, tag, sym) => {
      const k = `${n.title}|${n.source}`;
      if (seen.has(k)) return;
      seen.add(k);
      items.push({ ...n, scope: tag, symbol: sym || "" });
    };
    for (const s of mSnap()?.stocks || []) for (const n of s.news || []) push(n, "monthly", s.symbol);
    for (const s of ySnap()?.stocks || []) for (const n of s.news || []) push(n, "annual", s.symbol);
    for (const n of mSnap()?.macroNews || []) push(n, "macro", "MACRO");
    return items.sort((a, b) => b.ts - a.ts);
  }

  function renderNewsTab() {
    const q = state.search.trim().toLowerCase();
    const items = buildUnifiedNews().filter((n) => {
      if (state.newsScope !== "all" && n.scope !== state.newsScope) return false;
      if (state.newsSent !== "all" && n.sentiment !== state.newsSent) return false;
      if (q && !n.title.toLowerCase().includes(q) && !n.symbol.toLowerCase().includes(q) && !n.source.toLowerCase().includes(q)) return false;
      return true;
    });
    return `<div class="section-card">
      <h2>News Feed — Filtered Monthly &amp; Annual Stocks + Macro <span class="small muted">${items.length} headlines</span></h2>
      <div class="news-list">${items.length ? items.map((n) => `
        <div class="news-item">
          <div>
            <a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a>
            <div class="news-meta">
              <span class="pill-tag ${n.scope === "monthly" ? "amber" : n.scope === "annual" ? "violet" : "teal"}">${n.symbol}</span>
              <span>${esc(n.source)}</span>
              <span>${esc(n.date)}</span>
              ${sentBadge(n.sentiment)}
            </div>
          </div>
        </div>`).join("") : `<p class="muted">No headlines match your filters.</p>`}</div>
    </div>`;
  }

  function renderDealsTab() {
    const nse = mSnap()?.nse || {};
    const watch = allWatchlistSymbols();
    const q = state.search.trim().toLowerCase();
    const allDeals = [...(nse.bulkDeals || []).map((d) => ({ ...d, kind: "BULK" })), ...(nse.blockDeals || []).map((d) => ({ ...d, kind: "BLOCK" }))]
      .filter((d) => !q || d.symbol.toLowerCase().includes(q) || d.client.toLowerCase().includes(q) || d.security.toLowerCase().includes(q))
      .sort((a, b) => (watch.has(b.symbol) - watch.has(a.symbol)) || (b.valueCr - a.valueCr));

    return `
      <div class="section-card">
        <h2>F&amp;O Ban List <span class="small muted">${nse.foBanDate || ""} · ★ = In Your Filtered Watchlist</span></h2>
        <div class="ban-pills">${(nse.foBan || []).map((sym) => `<span class="ban-pill ${watch.has(sym) ? "hit" : ""}">${sym}${watch.has(sym) ? " ★" : ""}</span>`).join("") || `<span class="muted">None</span>`}</div>
      </div>
      <div class="section-card">
        <h2>Official NSE Bulk &amp; Block Deals <span class="small muted">${allDeals.length} deals · Watchlist matches sorted first</span></h2>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Type</th><th>Symbol</th><th>Client</th><th>Side</th><th class="num">Qty</th><th class="num">Price ₹</th><th class="num">Value (₹ Cr)</th></tr></thead>
            <tbody>${allDeals.slice(0, 80).map((d) => `<tr>
              <td><span class="pill-tag ${d.kind === "BLOCK" ? "violet" : "teal"}">${d.kind}</span></td>
              <td><strong>${d.symbol}</strong>${watch.has(d.symbol) ? " ★" : ""}</td>
              <td class="muted">${esc(d.client)}</td>
              <td><span class="pill-tag ${/BUY/i.test(d.side) ? "emerald" : "rose"}">${esc(d.side)}</span></td>
              <td class="num">${d.qty.toLocaleString("en-IN")}</td>
              <td class="num">${fmtNum(d.price, 2)}</td>
              <td class="num"><strong>${fmtNum(d.valueCr, 2)}</strong></td>
            </tr>`).join("")}</tbody>
          </table>
        </div>
      </div>`;
  }

  function openDrawer(scope, sym) {
    const snap = scope === "monthly" ? mSnap() : ySnap();
    const r = snap?.stocks?.find((x) => x.symbol === sym);
    if (!r) return;
    const f = r.fundamentals;
    el("dSymbol").textContent = r.symbol;
    el("dScope").textContent = scope === "monthly" ? "MONTHLY PICK" : "ANNUAL PICK";
    el("dSub").textContent = `${r.companyName} · ${r.industry} · S3 Return ${fmtPct(r.retPct)}`;

    const shTable = (lbl, sh) => sh ? `
      <div class="d-sec"><h3>${lbl} (${sh.latestPeriod || "—"})</h3>
        <div class="stats-grid">
          <div class="stat-box"><div class="k">Promoter</div><div class="v">${sh.promoter ?? "—"}% <span class="small ${pctCls(sh.promoterChg)}">(${fmtPp(sh.promoterChg)})</span></div></div>
          <div class="stat-box"><div class="k">FIIs</div><div class="v">${sh.fii ?? "—"}% <span class="small ${pctCls(sh.fiiChg)}">(${fmtPp(sh.fiiChg)})</span></div></div>
          <div class="stat-box"><div class="k">DIIs</div><div class="v">${sh.dii ?? "—"}% <span class="small ${pctCls(sh.diiChg)}">(${fmtPp(sh.diiChg)})</span></div></div>
        </div>
        <p class="small muted" style="margin:6px 0 0">Promoter Pledge % isn't exposed on unauthenticated free HTML → <a class="ext-link" href="${esc(r.links.trendlynePledge)}" target="_blank" rel="noopener">Check Pledge &amp; Shareholding on Trendlyne ↗</a></p>
      </div>` : "";

    el("drawerBody").innerHTML = `
      <div class="d-sec">
        <h3>Key Fundamentals (Screener.in Public · ${f?.basis || "—"})</h3>
        ${f ? `<div class="stats-grid">
          <div class="stat-box"><div class="k">Market Cap</div><div class="v">₹${f.marketCapCr?.toLocaleString("en-IN") ?? "—"} Cr</div></div>
          <div class="stat-box"><div class="k">P/E</div><div class="v">${f.pe ?? "—"}</div></div>
          <div class="stat-box"><div class="k">Book Value</div><div class="v">₹${f.bookValue ?? "—"}</div></div>
          <div class="stat-box"><div class="k">ROCE</div><div class="v">${f.roce ?? "—"}%</div></div>
          <div class="stat-box"><div class="k">ROE</div><div class="v">${f.roe ?? "—"}%</div></div>
          <div class="stat-box"><div class="k">Div Yield</div><div class="v">${f.divYield ?? "—"}%</div></div>
          <div class="stat-box"><div class="k">Sales YoY (${f.latestQuarter || ""})</div><div class="v ${pctCls(f.sales?.yoyPct)}">${fmtPct(f.sales?.yoyPct)}</div></div>
          <div class="stat-box"><div class="k">PAT YoY</div><div class="v ${pctCls(f.netProfit?.yoyPct)}">${fmtPct(f.netProfit?.yoyPct)}</div></div>
          <div class="stat-box"><div class="k">OPM %</div><div class="v">${f.opm?.latest ?? "—"}%</div></div>
        </div>` : `<p class="muted">Screener public page unavailable for this symbol.</p>`}
        <div style="margin-top:8px">
          <a class="ext-link" href="${esc(r.links.screener)}" target="_blank" rel="noopener">Screener.in ↗</a>
          <a class="ext-link" href="${esc(r.links.nse)}" target="_blank" rel="noopener">NSE Quote &amp; Filings ↗</a>
          <a class="ext-link" href="${esc(r.links.trendlynePledge)}" target="_blank" rel="noopener">Pledge % ↗</a>
        </div>
      </div>
      ${shTable("Quarterly Shareholding", f?.shareholdingQ)}
      ${shTable("Annual Shareholding", f?.shareholdingY)}
      <div class="d-sec">
        <h3>Latest News (${r.news.length})</h3>
        <div class="news-list">${r.news.map((n) => `<div class="news-item"><div><a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a><div class="news-meta"><span>${esc(n.source)}</span><span>${esc(n.date)}</span>${sentBadge(n.sentiment)}</div></div></div>`).join("") || `<span class="muted">No recent headlines found.</span>`}</div>
      </div>
    `;
    el("drawerBackdrop").classList.remove("hidden");
    el("drawer").classList.remove("hidden");
  }

  function closeDrawer() { el("drawerBackdrop").classList.add("hidden"); el("drawer").classList.add("hidden"); }

  function exportCsv() {
    const rows = state.tab === "annual" ? ySnap()?.stocks || [] : mSnap()?.stocks || [];
    const hdr = ["Symbol","Company","Industry","S3ReturnPct","PE","ROCE","ROE","DivYield","SalesYoY","PATYoY","OPM","PromoterPct","FIIPct","DIIPct","InFoBan","NewsPos","NewsNeg"];
    const lines = [hdr.join(",")];
    for (const r of rows) {
      const f = r.fundamentals;
      const sh = state.tab === "annual" ? f?.shareholdingY : f?.shareholdingQ;
      lines.push([r.symbol, `"${r.companyName}"`, `"${r.industry}"`, r.retPct, f?.pe ?? "", f?.roce ?? "", f?.roe ?? "", f?.divYield ?? "", f?.sales?.yoyPct ?? "", f?.netProfit?.yoyPct ?? "", f?.opm?.latest ?? "", sh?.promoter ?? "", sh?.fii ?? "", sh?.dii ?? "", r.inFoBan, r.newsSentiment.pos, r.newsSentiment.neg].join(","));
    }
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a"); a.href = url; a.download = `market-intel-${state.tab === "annual" ? state.yearKey : state.monthKey}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const PIVOT_ROWS = [
    { key: "R4", role: "Breakout", lk: "r4" },
    { key: "R3", role: "Resistance", lk: "r3" },
    { key: "S3", role: "Support", lk: "s3" },
    { key: "S4", role: "Stop Floor", lk: "s4" },
  ];
  const STATUS_LABEL = {
    untouched: "Untouched",
    touched: "Touched",
    reclaimed: "Reclaimed",
    crossed_above: "Crossed ↑",
    rejected: "Rejected",
    crossed_below: "Crossed ↓",
  };
  const fmtShortDt = (iso, withYear = false) => {
    if (!iso) return "—";
    const [y, m, d] = iso.split("-");
    const base = `${d} ${MONTH_NAMES[Number(m) - 1] || m}`;
    return withYear ? `${base} '${y.slice(2)}` : base;
  };

  function buildNiftyMatrixTable(kind, cols, periodsMap, activeKey) {
    const nm = data.niftyMatrix;
    const isYr = kind === "yearly";
    const headerCells = cols.map((col) => {
      const p = periodsMap[col.key];
      const sub = p ? `C ${fmtNum(p.close, 0)}` : "Upcoming";
      return `<th class="${col.key === activeKey ? "nm-active-col" : ""}">${col.label}<span class="nm-sub">${sub}</span></th>`;
    }).join("");

    const bodyRows = PIVOT_ROWS.map((pr) => {
      const activePeriod = periodsMap[activeKey] || Object.values(periodsMap).sort((a, b) => a.key.localeCompare(b.key)).at(-1);
      const activeLvl = activePeriod?.levels?.[pr.lk] ?? null;
      const distPct = activeLvl != null ? ((nm.latestClose - activeLvl) / activeLvl) * 100 : null;

      let hitCols = 0, availCols = 0, latestHit = null, latestStatus = null;
      for (const col of cols) {
        const p = periodsMap[col.key];
        if (!p) continue;
        availCols++;
        const pv = p.pivots[pr.key];
        if (pv?.hit) {
          hitCols++;
          if (!latestHit || pv.lastHitDate >= latestHit) {
            latestHit = pv.lastHitDate;
            latestStatus = pv.status;
          }
        }
      }

      const cells = cols.map((col) => {
        const p = periodsMap[col.key];
        if (!p) return `<td class="nm-cell upcoming">—</td>`;
        const pv = p.pivots[pr.key];
        if (!pv.hit) {
          return `<td class="nm-cell pre" data-kind="${kind}" data-col="${col.key}" data-piv="${pr.key}">·<span class="nm-lvl">${fmtNum(pv.level, 0)}</span></td>`;
        }
        const hitTxt = fmtShortDt(pv.firstHitDate, false);
        const crossSub = pv.firstCrossDate && pv.firstCrossDate !== pv.firstHitDate
          ? `✕ ${fmtShortDt(pv.firstCrossDate, false)}`
          : STATUS_LABEL[pv.status];
        return `<td class="nm-cell st-${pv.status}" data-kind="${kind}" data-col="${col.key}" data-piv="${pr.key}">
          <span class="nm-dt">${hitTxt}</span>
          <span class="nm-tag">${crossSub}</span>
          <span class="nm-lvl">${fmtNum(pv.level, 0)} · ${pv.hitDays}d</span>
        </td>`;
      }).join("");

      return `<tr>
        <td class="nm-sticky nm-c1"><span class="nm-piv-badge ${pr.key}">${pr.key}</span><span class="cell-s">${pr.role}</span></td>
        <td class="nm-sticky nm-c2"><span class="cell-m">${activeLvl != null ? fmtNum(activeLvl, 0) : "—"}</span><span class="cell-s ${pctCls(distPct)}">${distPct != null ? fmtPct(distPct) : ""}</span></td>
        <td class="nm-sticky nm-c3"><span class="cell-m">${hitCols}/${availCols}</span><span class="cell-s">${isYr ? "yrs" : "mos"}</span></td>
        <td class="nm-sticky nm-c4"><span class="cell-m">${latestHit ? fmtShortDt(latestHit, isYr) : "—"}</span><span class="cell-s">${latestStatus ? STATUS_LABEL[latestStatus] : "No hit"}</span></td>
        ${cells}
      </tr>`;
    }).join("");

    return `<div class="nm-wrap">
      <table class="nm-table">
        <thead><tr>
          <th class="nm-sticky nm-c1">Level</th>
          <th class="nm-sticky nm-c2">Active (${activeKey})</th>
          <th class="nm-sticky nm-c3">Hits</th>
          <th class="nm-sticky nm-c4">Latest Hit</th>
          ${headerCells}
        </tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>`;
  }

  function renderNiftyMatrix() {
    const nm = data.niftyMatrix;
    const card = el("niftyMatrixCard");
    if (!nm || !nm.monthlyPeriods) { card.classList.add("hidden"); return; }
    card.classList.remove("hidden");

    const yrSel = el("niftyYearSelect");
    if (yrSel.options.length !== nm.availableMonthlyYears.length) {
      yrSel.innerHTML = nm.availableMonthlyYears.map((y) => `<option value="${y}">${y}${y === nm.activeYear ? " (Active)" : ""}</option>`).join("");
    }
    yrSel.value = state.niftyYear;

    el("niftyPriceBadge").textContent = `${fmtNum(nm.latestClose, 2)} (${fmtShortDt(nm.lastDate, true)})`;

    const mActive = nm.monthlyPeriods[nm.activeMonth];
    const yActive = nm.yearlyPeriods[nm.activeYear];
    const chips = [];
    if (mActive?.levels) {
      const l = mActive.levels;
      chips.push(`<span class="lvl-chip m">M-${nm.activeMonth.slice(5)}: S4 ${fmtNum(l.s4, 0)} · S3 ${fmtNum(l.s3, 0)} · R3 ${fmtNum(l.r3, 0)} · R4 ${fmtNum(l.r4, 0)}</span>`);
    }
    if (yActive?.levels) {
      const l = yActive.levels;
      chips.push(`<span class="lvl-chip a">CY ${nm.activeYear}: S4 ${fmtNum(l.s4, 0)} · S3 ${fmtNum(l.s3, 0)} · R3 ${fmtNum(l.r3, 0)} · R4 ${fmtNum(l.r4, 0)}</span>`);
    }
    el("niftyLevelsStrip").innerHTML = chips.join("");

    const legend = `<span class="nm-legend">
      <span><i class="nm-dot" style="background:var(--amber)"></i>Touched / Rejected</span>
      <span><i class="nm-dot" style="background:var(--emerald)"></i>Reclaimed / Crossed ↑</span>
      <span><i class="nm-dot" style="background:var(--rose)"></i>Crossed ↓</span>
      <span>· Not Hit</span>
    </span>`;

    const blocks = [];
    if (state.niftyView === "both" || state.niftyView === "monthly") {
      const yr = state.niftyYear;
      const mCols = MONTH_NAMES.map((mn, idx) => ({
        key: `${yr}-${String(idx + 1).padStart(2, "0")}`,
        label: `${mn} '${yr.slice(2)}`,
      }));
      blocks.push(`<div>
        <div class="nm-subhead"><span>Monthly Camarilla Pivots — ${yr} (Prev Month OHLC · Daily Hits &amp; Crosses)</span>${legend}</div>
        ${buildNiftyMatrixTable("monthly", mCols, nm.monthlyPeriods, nm.activeMonth)}
      </div>`);
    }
    if (state.niftyView === "both" || state.niftyView === "yearly") {
      const yCols = nm.availableYears.map((y) => ({ key: y, label: `CY ${y}` }));
      blocks.push(`<div>
        <div class="nm-subhead"><span>Yearly Camarilla Pivots — ${nm.availableYears[0]}–${nm.availableYears.at(-1)} (Prev Year OHLC · Daily Hits &amp; Crosses)</span>${state.niftyView === "yearly" ? legend : `<span class="small muted">Hover any cell for exact Hit, Cross &amp; Reclaim dates</span>`}</div>
        ${buildNiftyMatrixTable("yearly", yCols, nm.yearlyPeriods, nm.activeYear)}
      </div>`);
    }
    el("niftyMatrixBody").innerHTML = blocks.join("");

    // Bind interactive hover tooltips matching primary dashboard style
    const tt = el("nmTooltip");
    el("niftyMatrixBody").querySelectorAll("td.nm-cell[data-piv]").forEach((td) => {
      td.onmouseenter = (e) => {
        const kind = td.dataset.kind, colKey = td.dataset.col, pivKey = td.dataset.piv;
        const p = kind === "yearly" ? nm.yearlyPeriods[colKey] : nm.monthlyPeriods[colKey];
        if (!p) return;
        const pv = p.pivots[pivKey];
        const colLabel = kind === "yearly" ? `CY ${colKey}` : `${MONTH_NAMES[Number(colKey.slice(5)) - 1]} ${colKey.slice(0, 4)}`;
        const crossLabel = pivKey.startsWith("S") ? "First Close < Level" : "First Close > Level";
        const turnLabel = pivKey.startsWith("S") ? "First Reclaim (> L)" : "First Reject (< L)";
        tt.innerHTML = `
          <div class="nm-tt-head"><span>NIFTY 50 · ${colLabel}</span><span class="nm-piv-badge ${pivKey}">${pivKey}</span></div>
          <div class="nm-tt-grid">
            <span class="k">Status</span><span class="v">${STATUS_LABEL[pv.status]}</span>
            <span class="k">Level (from ${p.sourceKey})</span><span class="v">${fmtNum(pv.level, 2)}</span>
            <span class="k">First Hit / Touch</span><span class="v">${pv.firstHitDate ? fmtShortDt(pv.firstHitDate, true) + " (" + pv.firstHitDate + ")" : "Not hit"}</span>
            <span class="k">${crossLabel}</span><span class="v">${pv.firstCrossDate ? fmtShortDt(pv.firstCrossDate, true) : "—"}</span>
            <span class="k">${turnLabel}</span><span class="v">${pv.firstTurnDate ? fmtShortDt(pv.firstTurnDate, true) : "—"}</span>
            <span class="k">Last Hit / Days</span><span class="v">${pv.lastHitDate ? `${fmtShortDt(pv.lastHitDate, true)} (${pv.hitDays}d)` : "—"}</span>
            <span class="k">Period H / L</span><span class="v">${fmtNum(p.high, 0)} / ${fmtNum(p.low, 0)}</span>
            <span class="k">Period Close</span><span class="v">${fmtNum(p.close, 2)}</span>
            <span class="k">Close vs Level</span><span class="v ${pctCls(pv.closeVsLevelPct)}">${fmtPct(pv.closeVsLevelPct)}</span>
          </div>`;
        tt.classList.remove("hidden");
        positionNmTip(e);
      };
      td.onmousemove = positionNmTip;
      td.onmouseleave = () => tt.classList.add("hidden");
    });
  }

  function positionNmTip(e) {
    const tt = el("nmTooltip");
    const pad = 14;
    let x = e.clientX + pad, y = e.clientY + pad;
    const r = tt.getBoundingClientRect();
    if (x + r.width > window.innerWidth - 10) x = e.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 10) y = e.clientY - r.height - pad;
    tt.style.left = `${Math.max(8, x)}px`;
    tt.style.top = `${Math.max(8, y)}px`;
  }

  function render() {
    renderNiftyMatrix();
    el("asOfBadge").textContent = `Updated ${data.generatedAt.slice(0, 10)} · ${data.fundamentalsCovered}/${data.uniqueStocks} stocks with fundamentals`;
    el("cntMonthly").textContent = mSnap()?.stocks?.length || 0;
    el("cntAnnual").textContent = ySnap()?.stocks?.length || 0;
    el("cntNews").textContent = buildUnifiedNews().length;
    el("cntDeals").textContent = (mSnap()?.nse?.bulkDeals?.length || 0) + (mSnap()?.nse?.blockDeals?.length || 0) + (mSnap()?.nse?.foBan?.length || 0);

    el("newsScopeGroup").classList.toggle("hidden", state.tab !== "news");
    el("newsSentGroup").classList.toggle("hidden", state.tab !== "news");
    el("monthPeriodBox").classList.toggle("hidden", state.tab === "annual");
    el("yearPeriodBox").classList.toggle("hidden", state.tab === "monthly");
    el("summaryHint").textContent = state.tab === "macro" ? "MoM & YoY from 2y Yahoo monthly bars" : "";

    let html = "";
    if (state.tab === "macro") html = renderMacroTab();
    else if (state.tab === "monthly") html = renderWatchlistTab("monthly");
    else if (state.tab === "annual") html = renderWatchlistTab("annual");
    else if (state.tab === "news") html = renderNewsTab();
    else html = renderDealsTab();
    el("viewContainer").innerHTML = html;
  }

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
  bindPills("newsScopeGroup", "newsScope");
  bindPills("newsSentGroup", "newsSent");
  bindPills("niftyViewGroup", "niftyView");
  el("niftyYearSelect").onchange = (e) => { state.niftyYear = e.target.value; renderNiftyMatrix(); };
  el("toggleNiftyBtn").onclick = () => {
    const body = el("niftyMatrixBody");
    const hidden = body.classList.toggle("hidden");
    el("toggleNiftyBtn").textContent = hidden ? "Show" : "Hide";
  };
  el("monthSelect").onchange = (e) => { state.monthKey = e.target.value; render(); };
  el("yearSelect").onchange = (e) => { state.yearKey = e.target.value; render(); };
  el("searchInput").oninput = (e) => { state.search = e.target.value; render(); };
  el("exportBtn").onclick = exportCsv;
  el("infoBtn").onclick = () => el("infoBackdrop").classList.remove("hidden");
  el("closeInfoBtn").onclick = () => el("infoBackdrop").classList.add("hidden");
  el("infoBackdrop").onclick = (e) => { if (e.target === el("infoBackdrop")) el("infoBackdrop").classList.add("hidden"); };
  el("closeDrawerBtn").onclick = closeDrawer;
  el("drawerBackdrop").onclick = closeDrawer;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeDrawer(); el("infoBackdrop").classList.add("hidden"); } });
  el("themeBtn").onclick = () => {
    const nxt = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", nxt); el("themeBtn").textContent = nxt === "dark" ? "☀" : "☾";
  };
  el("viewContainer").onclick = (e) => {
    const tr = e.target.closest("tr.clickable[data-sym]");
    if (tr) openDrawer(tr.dataset.scope, tr.dataset.sym);
  };

  initSelectors();
  render();
})();
