import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(__dirname, "data");
const LEDGER_FILE = path.join(DATA_DIR, "picks_ledger.json");
const MAX_PICKS_PER_DAY = 5;
const MIN_CONVICTION = 68; // Never force 5 weak picks!
const COOLDOWN_DAYS = 14;  // Don't re-pick same active stock within 14 days
fs.mkdirSync(DATA_DIR, { recursive: true });

const r2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function loadGlobal(filePath, varName) {
  if (!fs.existsSync(filePath)) return null;
  const code = fs.readFileSync(filePath, "utf8");
  const ctx = { window: {} };
  vm.runInNewContext(code, ctx, { timeout: 5000 });
  return ctx.window[varName] || null;
}

function daysBetween(isoA, isoB) {
  return Math.max(0, Math.round((new Date(isoB) - new Date(isoA)) / 86400000));
}

function main() {
  const annBundle = loadGlobal(path.join(ROOT, "camarilla-annual-screener", "data", "annual_data.js"), "ANNUAL_CAMARILLA_DATA");
  const monBundle = loadGlobal(path.join(ROOT, "camarilla-s3-screener", "data", "dashboard_data.js"), "CAMARILLA_DATA");
  const intBundle = loadGlobal(path.join(ROOT, "market-intel-dashboard", "data", "intel_data.js"), "MARKET_INTEL_DATA");
  const mbBundle  = loadGlobal(path.join(ROOT, "multibagger-camarilla-dashboard", "data", "multibagger_data.js"), "MULTIBAGGER_DATA");
  const mpBundle  = loadGlobal(path.join(ROOT, "momentum-pullback-tracker", "data", "momentum_data.js"), "MOMENTUM_DATA");
  const bvBundle  = loadGlobal(path.join(ROOT, "breakout-vcp-tracker", "data", "breakout_data.js"), "BREAKOUT_DATA");

  if (!monBundle && !mbBundle && !annBundle) {
    throw new Error("No upstream dashboard data found.");
  }

  const annSnap = annBundle?.years?.[annBundle.activeYear] || null;
  const monSnap = monBundle?.months?.[monBundle.activeMonth] || null;
  const intSnap = intBundle?.months?.[intBundle.activeMonth] || null;

  const dataAsOf = [mbBundle?.dataAsOf, monSnap?.dataAsOf, annSnap?.dataAsOf].filter(Boolean).sort().at(-1) || new Date().toISOString().slice(0, 10);
  const niftyPrice = mbBundle?.niftyPrice ?? intSnap?.macro?.find((m) => m.name === "Nifty 50")?.level ?? null;
  const foBan = new Set((intSnap?.nse?.foBan || []).map((s) => String(s).toUpperCase()));

  // Bulk/block buy map from Market Intel
  const dealBuy = new Set();
  const dealSell = new Set();
  for (const d of [...(intSnap?.nse?.bulkDeals || []), ...(intSnap?.nse?.blockDeals || [])]) {
    if (!d?.symbol) continue;
    const sym = String(d.symbol).toUpperCase();
    if (/buy/i.test(d.side)) dealBuy.add(sym);
    if (/sell/i.test(d.side)) dealSell.add(sym);
  }

  // Index each dashboard by symbol
  const annBySym = new Map((annSnap?.rows || []).map((r) => [r.symbol, r]));
  const monBySym = new Map((monSnap?.rows || []).map((r) => [r.symbol, r]));
  const intBySym = new Map((intBundle?.stocks || []).map((r) => [r.symbol, r]));
  const mbBySym  = new Map((mbBundle?.stocks || []).map((r) => [r.symbol, r]));
  const mpBySym  = new Map((mpBundle?.stocks || []).map((r) => [r.symbol, r]));
  const bvBySym  = new Map((bvBundle?.stocks || []).map((r) => [r.symbol, r]));

  const allSyms = new Set([...annBySym.keys(), ...monBySym.keys(), ...intBySym.keys(), ...mbBySym.keys(), ...mpBySym.keys(), ...bvBySym.keys()]);

  // Load persistent ledger (never wipes past picks!)
  const ledger = fs.existsSync(LEDGER_FILE)
    ? JSON.parse(fs.readFileSync(LEDGER_FILE, "utf8"))
    : { createdAt: new Date().toISOString(), picks: [] };
  if (!Array.isArray(ledger.picks)) ledger.picks = [];

  const activeRecently = new Set(
    ledger.picks
      .filter((p) => p.status !== "CLOSED" && daysBetween(p.pickDate, dataAsOf) < COOLDOWN_DAYS)
      .map((p) => p.symbol)
  );

  // Score every candidate across ALL 4 dashboards
  const candidates = [];
  for (const sym of allSyms) {
    const a = annBySym.get(sym) || null;
    const m = monBySym.get(sym) || null;
    const intel = intBySym.get(sym) || null;
    const mb = mbBySym.get(sym) || null;
    const mp = mpBySym.get(sym) || null;
    const bv = bvBySym.get(sym) || null;

    const price = mb?.price ?? mp?.price ?? bv?.price ?? m?.latestClose ?? a?.latestClose ?? intel?.latestClose ?? null;
    if (!price || price <= 0) continue;

    // --- HARD SAFETY KILL SWITCHES ---
    const rejects = [];
    if (foBan.has(sym)) rejects.push("NSE F&O Ban");
    if (mb?.signal === "AVOID") rejects.push("MB AVOID");
    if (mp?.stage === "BROKEN") rejects.push("Mom Pullback BROKEN");
    if (mb?.ann?.belowS4 || (a && a.latestClose < a.levels?.s4)) rejects.push("Below Ann S4");
    const sma200 = mb?.sma200 ?? m?.tech?.sma200 ?? null;
    const above200 = mb?.above200 ?? m?.tech?.above200 ?? true;
    const s200Rising = mb?.s200Rising ?? m?.tech?.sma200Rising ?? true;
    if (!above200 && s200Rising === false) rejects.push("Below falling 200 DMA");

    const f = mb?.fundamentals || {};
    const inf = intel?.fundamentals || {};
    const isLender = Boolean(mb?.isLender);
    const pledged = f.pledgedPct ?? inf.pledgedPct ?? null;
    if (pledged != null && pledged > 15) rejects.push(`High pledge ${pledged}%`);
    if (!isLender && f.cfoPat3y != null && f.cfoPat3y < 0.4) rejects.push(`Weak CFO/PAT (${f.cfoPat3y}x)`);
    if (!isLender && f.debtToEquity != null && f.debtToEquity > 1.2) rejects.push(`High D/E (${f.debtToEquity})`);
    if (f.qPatYoY != null && f.qPatYoY < -10) rejects.push(`Falling Qtr PAT (${f.qPatYoY}%)`);
    if (mb?.adtvCr != null && mb.adtvCr < 2) rejects.push(`Low liquidity ₹${mb.adtvCr}Cr`);
    if (m?.enrichment?.verdict === "RED" || a?.enrichment?.verdict === "RED") rejects.push("Fundamental RED flag");
    if (mb?.ann?.zone === "Above R4" && mb?.mon?.zone === "Above R4") rejects.push("Extended above both R4");
    if (a?.priorRangePct >= 75) rejects.push(`Wide annual range (${a.priorRangePct}%)`);
    if (rejects.length) continue;

    // --- 4-DASHBOARD CONFLUENCE SCORING (0-100) ---
    const dashboards = [];
    const reasons = [];
    const risks = [];

    // 1) Cross-Dashboard Alignment (max 35 pts)
    let alignPts = 0;
    const annGreen = a?.trafficLight === "GREEN";
    const annZoneOk = Boolean(mb?.ann?.inBuyZone || mb?.ann?.nearS3 || (a && a.latestClose >= a.levels.s3 && a.latestClose <= a.levels.r3));
    if (annGreen) {
      alignPts += 11; dashboards.push("Annual S3");
      reasons.push(`Annual S3: GREEN (${a.triggerType?.toUpperCase()} ${a.triggerMonth || ""}, ${a.currentRetPct >= 0 ? "+" : ""}${a.currentRetPct}% vs S3, Sec #${a.sectorRank})`);
    } else if (annZoneOk && mb?.ann?.triggered && mb?.ann?.pitAboveTrend) {
      alignPts += 7; dashboards.push("Annual S3");
      reasons.push(`Annual S3: PIT uptrend reclaim (${mb.ann.zone}, ΔS3 ${mb.ann.distToS3Pct}%)`);
    }

    const monGreen = m?.trafficLight === "GREEN";
    const monGolden = Boolean(m?.hasGoldenConfluence || mb?.goldenConfluence);
    if (monGreen) {
      alignPts += 11; dashboards.push("Monthly S3");
      reasons.push(`Monthly S3: GREEN (${m.triggerType?.toUpperCase()} ${m.triggerDate}, R:R ${m.planner?.rrRatio ?? "—"}${m.hasGoldenConfluence ? ", ★ Golden Confluence" : ""})`);
    } else if (mb?.signal === "PRIME_BUY" || mb?.signal === "MON_S3_PULLBACK") {
      alignPts += 6; dashboards.push("Monthly S3");
      reasons.push(`Monthly S3: ${mb.signalLabel} (ΔS3 ${mb.mon?.distToS3Pct}%)`);
    }

    if (mb && (mb.trafficLight === "GREEN" || (mb.mbScore != null && mb.mbScore >= 60))) {
      alignPts += mb.mbScore >= 70 ? 9 : 6; dashboards.push("Multibagger");
      reasons.push(`Multibagger: ${mb.tier}${mb.mbScore != null ? `, MB Score ${Math.round(mb.mbScore)}/100` : `, Action ${Math.round(mb.actionScore)}`}`);
    }

    if (intel) {
      const news = intel.news || [];
      const posN = news.filter((n) => n.sentiment === "positive").length;
      const negN = news.filter((n) => n.sentiment === "negative").length;
      if (negN === 0) { alignPts += 4; dashboards.push("Market Intel"); }
      if (posN > negN && posN > 0) reasons.push(`Market Intel: ${posN} positive headline${posN > 1 ? "s" : ""}, clean F&O ban check`);
    }

    if (mp && (mp.stage === "PRIME_ENTRY" || mp.stage === "BUY_ZONE")) {
      alignPts += mp.stage === "PRIME_ENTRY" ? 8 : 5;
      dashboards.push("Mom Pullback");
      const r3Txt = mp.ret3y != null ? `3Y ${mp.ret3y > 0 ? "+" : ""}${mp.ret3y}%, ` : "";
      const r1Txt = mp.ret1y != null ? `1Y ${mp.ret1y > 0 ? "+" : ""}${mp.ret1y}%` : "";
      reasons.push(`Mom Pullback: ${mp.stageLabel} — ${mp.primaryHorizon} (${r3Txt}${r1Txt}), @ ${mp.supports.join(" + ") || "support"}, RSI ${mp.rsi}`);
    }

    if (bv?.latestSig && bv.latestSig.daysAgo <= 12) {
      alignPts += bv.latestSig.type === "VCP_BO" || bv.latestSig.type === "POCKET_PIVOT" ? 8 : 5;
      dashboards.push("Breakout/VCP");
      reasons.push(`Breakout/VCP: ${bv.latestSig.label} on ${bv.latestSig.date} (${bv.latestSig.relVol}x vol, ${bv.latestSig.baseRange20Pct}% base${bv.latestSig.delAccum ? `, Deliv ${bv.latestSig.trigDelPct}%` : ""})`);
    }
    alignPts = Math.min(35, alignPts);

    // Need confirmation from AT LEAST 2 dashboards!
    if (dashboards.length < 2) continue;

    // 2) Entry Timing Quality (max 25 pts)
    let timePts = 0;
    if (monGolden) { timePts += 10; reasons.push("Dual-timeframe Golden Confluence (Annual S3–P + Monthly S3)"); }
    else if (mb?.signal === "ANN_S3_BUY") timePts += 8;
    else if (mb?.signal === "MON_S3_PULLBACK") timePts += 6;
    else if (a?.latestClose >= a?.levels?.s3 && a?.latestClose <= a?.levels?.p) timePts += 6;

    if (above200) timePts += s200Rising ? 6 : 3;
    if (mp?.stage === "PRIME_ENTRY") timePts += 4;
    else if (mp?.stage === "BUY_ZONE") timePts += 2;
    if (bv?.latestSig && bv.latestSig.daysAgo <= 10) timePts += 3;
    if (m?.triggerType === "touch" || a?.triggerType === "touch") timePts += 4;
    if (mb?.dd52h != null && mb.dd52h >= -28 && mb.dd52h <= -6) {
      timePts += 3;
      reasons.push(`Healthy pullback (${mb.dd52h}% from 52W high) — not chasing tops`);
    }
    if (mb?.mon?.aboveR3 && mb?.ann?.aboveR3) {
      timePts -= 5;
      risks.push("Currently extended above R3 on both timeframes (consider staggered entry)");
    } else if (m?.planner?.rrRatio != null && m.planner.rrRatio >= 1.5) {
      timePts += 2;
    }
    timePts = clamp(timePts, 0, 25);

    // 3) Fundamentals & Multibagger Quality (max 25 pts)
    let fundPts = 0;
    const roce = f.roce ?? inf.roce ?? null;
    const roe = f.roe ?? inf.roe ?? null;
    const pat3y = f.pat3y ?? inf.profitGrowth3y ?? null;
    const sales3y = f.sales3y ?? inf.salesGrowth3y ?? null;
    const qPat = f.qPatYoY ?? null;
    const peg = f.peg ?? null;
    const mcap = f.mcapCr ?? inf.marketCapCr ?? null;
    if (mb?.mbScore != null) {
      fundPts = clamp(Math.round((mb.mbScore / 100) * 25), 0, 25);
      const bits = [];
      if (!isLender && roce != null) bits.push(`ROCE ${roce}%`);
      if (isLender && roe != null) bits.push(`ROE ${roe}%`);
      if (sales3y != null) bits.push(`Sales3Y ${sales3y}%`);
      if (pat3y != null) bits.push(`PAT3Y ${pat3y}%`);
      if (qPat != null) bits.push(`QtrPAT ${qPat >= 0 ? "+" : ""}${qPat}%`);
      if (peg != null) bits.push(`PEG ${peg}`);
      if (bits.length) reasons.push(`Fundamentals: ${bits.join(" · ")}`);
    } else if (roce != null || roe != null) {
      if (!isLender && roce >= 16) fundPts += 10;
      if (roe >= 15) fundPts += 6;
      if (pat3y >= 15) fundPts += 5;
      if (fundPts > 0) reasons.push(`Quality: ${roce != null && !isLender ? `ROCE ${roce}% ` : ""}${roe != null ? `ROE ${roe}% ` : ""}${pat3y != null ? `PAT3Y ${pat3y}%` : ""}`.trim());
    } else {
      fundPts += 8; // neutral baseline when unenriched
      risks.push("Fundamentals not cached yet — verify ROCE, CFO/PAT & RPTs on Screener.in");
    }
    if (mcap != null && mcap >= 500 && mcap <= 10000) reasons.push(`Multibagger mcap sweet spot (₹${Math.round(mcap).toLocaleString("en-IN")} Cr)`);
    if (!isLender && f.cfoPat3y != null && f.cfoPat3y >= 0.8) reasons.push(`Strong cash conversion (3Y CFO/PAT ${f.cfoPat3y}x)`);
    if (isLender) risks.push("Lender: manually confirm GNPA < 2%, NNPA < 0.5%, ROA > 1.2%");

    // 4) Institutional / Delivery / News Flow (max 15 pts)
    let flowPts = 0;
    const delPct = m?.triggerDelPct ?? m?.latestDelPct ?? intel?.delPct ?? null;
    if (delPct != null) {
      if (delPct >= 60) { flowPts += 8; reasons.push(`High NSE Delivery on trigger: ${delPct.toFixed(1)}%`); }
      else if (delPct >= 45) { flowPts += 5; reasons.push(`Solid NSE Delivery: ${delPct.toFixed(1)}%`); }
      else if (delPct < 35) { flowPts -= 2; risks.push(`Lower trigger delivery (${delPct.toFixed(1)}%)`); }
    }
    if (dealBuy.has(sym)) { flowPts += 4; reasons.push("Recent NSE Bulk/Block BUY deal spotted"); }
    if (dealSell.has(sym) && !dealBuy.has(sym)) { flowPts -= 3; risks.push("Recent Bulk/Block SELL deal — verify seller"); }
    if (f.instChg3q != null && f.instChg3q >= 1.0) { flowPts += 4; reasons.push(`FII+DII rising (+${f.instChg3q}% over 3Q)`); }
    const negNews = (intel?.news || []).filter((n) => n.sentiment === "negative").length;
    if (negNews >= 2) { flowPts -= 6; risks.push(`${negNews} negative news headlines in Market Intel`); }
    flowPts = clamp(flowPts, 0, 15);

    const conviction = r2(clamp(alignPts + timePts + fundPts + flowPts, 0, 100));
    if (conviction < MIN_CONVICTION) continue;

    // Slight tiebreak preference for fresh ideas not picked in last 14 days
    if (activeRecently.has(sym)) continue;

    const hi52 = mb?.hi52 ?? price;
    candidates.push({
      symbol: sym,
      companyName: mb?.companyName ?? m?.companyName ?? a?.companyName ?? intel?.companyName ?? sym,
      industry: mb?.industry ?? m?.industry ?? a?.industry ?? intel?.industry ?? "Other",
      tier: mb?.tier ?? "Nifty 500",
      isLender,
      price: r2(price),
      conviction,
      breakdown: { alignment: alignPts, timing: timePts, fundamentals: fundPts, flow: flowPts },
      dashboards,
      reasons,
      risks,
      metrics: {
        mbScore: mb?.mbScore ?? null,
        actionScore: mb?.actionScore ?? null,
        mcapCr: mcap,
        roce, roe, sales3y, pat3y, qPatYoY: qPat, peg,
        debtToEquity: isLender ? null : (f.debtToEquity ?? null),
        cfoPat3y: isLender ? null : (f.cfoPat3y ?? null),
        delPct: delPct != null ? r2(delPct) : null,
        adtvCr: mb?.adtvCr ?? null,
        dd52h: mb?.dd52h ?? null,
        sma200: r2(sma200),
        s3Ann: mb?.ann?.s3 ?? a?.levels?.s3 ?? null,
        s4Ann: mb?.ann?.s4 ?? a?.levels?.s4 ?? null,
        r3Ann: mb?.ann?.r3 ?? a?.levels?.r3 ?? null,
        s3Mon: mb?.mon?.s3 ?? m?.levels?.s3 ?? null,
        r3Mon: mb?.mon?.r3 ?? m?.levels?.r3 ?? null,
        trail25Stop: r2(Math.max(price, hi52) * 0.75),
        annZone: mb?.ann?.zone ?? m?.annualZone ?? null,
        monZone: mb?.mon?.zone ?? null,
        momStage: mp?.stageLabel ?? null,
        momHorizon: mp?.primaryHorizon ?? null,
        momScore: mp?.momScore ?? null,
        ret3y: mp?.ret3y ?? null,
        ret1y: mp?.ret1y ?? null,
        momSupports: mp?.supports ?? [],
        momActionPlan: mp?.actionPlan ?? null,
      },
    });
  }

  candidates.sort((x, y) => y.conviction - x.conviction || (y.dashboards.length - x.dashboards.length) || ((y.metrics.mbScore ?? 0) - (x.metrics.mbScore ?? 0)));

  // Pick up to MAX_PICKS_PER_DAY for this trading date ONLY if not already generated for `dataAsOf`!
  const existingToday = ledger.picks.filter((p) => p.pickDate === dataAsOf);
  let newlyAdded = [];
  if (existingToday.length === 0) {
    const selected = candidates.slice(0, MAX_PICKS_PER_DAY);
    for (const c of selected) {
      const entry = {
        id: `${dataAsOf}_${c.symbol}`,
        pickDate: dataAsOf,
        recommendedAt: new Date().toISOString(),
        symbol: c.symbol,
        companyName: c.companyName,
        industry: c.industry,
        tier: c.tier,
        isLender: c.isLender,
        entryPrice: c.price,
        entryNifty: niftyPrice,
        conviction: c.conviction,
        breakdown: c.breakdown,
        dashboards: c.dashboards,
        reasons: c.reasons,
        risks: c.risks,
        entryMetrics: c.metrics,
        status: "OPEN",
        latestDate: dataAsOf,
        latestPrice: c.price,
        retPct: 0,
        niftyRetPct: 0,
        alphaPct: 0,
        peakPrice: c.price,
        peakRetPct: 0,
        troughPrice: c.price,
        maxDrawdownPct: 0,
        daysHeld: 0,
        exitAlert: "Fresh Entry",
        history: [{ date: dataAsOf, c: c.price, retPct: 0 }],
      };
      ledger.picks.unshift(entry);
      newlyAdded.push(entry);
    }
    ledger.lastPickDate = dataAsOf;
    ledger.lastPickCount = selected.length;
    ledger.lastNote = selected.length === MAX_PICKS_PER_DAY
      ? `Found full ${MAX_PICKS_PER_DAY} high-conviction setups (≥ ${MIN_CONVICTION}/100).`
      : selected.length > 0
        ? `Only ${selected.length} stock${selected.length > 1 ? "s" : ""} cleared the ${MIN_CONVICTION}/100 conviction bar — never forcing weak picks.`
        : `0 stocks cleared all safety checks + ${MIN_CONVICTION}/100 conviction bar today — stay patient in cash.`;
  }

  // Update live tracking for ALL existing picks in ledger!
  for (const p of ledger.picks) {
    const mb = mbBySym.get(p.symbol);
    const mp = mpBySym.get(p.symbol);
    const m = monBySym.get(p.symbol);
    const a = annBySym.get(p.symbol);
    const livePx = mb?.price ?? mp?.price ?? m?.latestClose ?? a?.latestClose ?? p.latestPrice ?? p.entryPrice;
    const liveDt = mb?.latestDate ?? mp?.latestDate ?? m?.latestDate ?? a?.latestDate ?? dataAsOf;
    if (mp) {
      p.liveMomStage = mp.stageLabel;
      p.liveMomHorizon = mp.primaryHorizon;
      p.liveMomSupports = mp.supports || [];
    }
    if (!livePx || livePx <= 0) continue;

    p.latestDate = liveDt;
    p.latestPrice = r2(livePx);
    p.retPct = r2(((livePx / p.entryPrice) - 1) * 100);
    if (p.entryNifty && niftyPrice) {
      p.niftyRetPct = r2(((niftyPrice / p.entryNifty) - 1) * 100);
      p.alphaPct = r2(p.retPct - p.niftyRetPct);
    }
    p.peakPrice = r2(Math.max(p.peakPrice ?? p.entryPrice, livePx));
    p.peakRetPct = r2(((p.peakPrice / p.entryPrice) - 1) * 100);
    p.troughPrice = r2(Math.min(p.troughPrice ?? p.entryPrice, livePx));
    p.maxDrawdownPct = r2(((p.troughPrice / p.entryPrice) - 1) * 100);
    p.daysHeld = daysBetween(p.pickDate, liveDt);
    p.liveSma200 = mb?.sma200 ?? m?.tech?.sma200 ?? null;
    p.liveAnnS4 = mb?.ann?.s4 ?? a?.levels?.s4 ?? p.entryMetrics?.s4Ann ?? null;
    p.liveAnnR3 = mb?.ann?.r3 ?? a?.levels?.r3 ?? p.entryMetrics?.r3Ann ?? null;
    p.liveTrail25 = r2(p.peakPrice * 0.75);
    p.taxBand = p.daysHeld > 365 ? "LTCG 12.5%" : `STCG (${366 - p.daysHeld}d)`;

    // Live exit check (NO R3 hard sell cap!)
    const alerts = [];
    if (p.liveAnnS4 && livePx < p.liveAnnS4) alerts.push("Below Ann S4");
    if (livePx < p.liveTrail25) alerts.push("Hit -25% Trail");
    if (p.liveSma200 && livePx < p.liveSma200) alerts.push("< 200 DMA");
    if (alerts.length) p.exitAlert = alerts.join(" · ");
    else if (p.daysHeld === 0) p.exitAlert = "Fresh Entry";
    else if (p.liveAnnR3 && livePx >= p.liveAnnR3) p.exitAlert = "Above R3 · Ride!";
    else p.exitAlert = "Hold Trend";

    if (!Array.isArray(p.history)) p.history = [];
    const existingPt = p.history.find((h) => h.date === liveDt);
    if (existingPt) { existingPt.c = p.latestPrice; existingPt.retPct = p.retPct; }
    else if (liveDt >= p.pickDate) p.history.push({ date: liveDt, c: p.latestPrice, retPct: p.retPct });
    p.history.sort((x, y) => x.date.localeCompare(y.date));
  }

  // Save ledger permanently
  ledger.updatedAt = new Date().toISOString();
  ledger.dataAsOf = dataAsOf;
  fs.writeFileSync(LEDGER_FILE, JSON.stringify(ledger, null, 2));

  // Build aggregate track record stats
  const picks = ledger.picks;
  const n = picks.length;
  const wins = picks.filter((p) => p.retPct > 0).length;
  const avgRet = n ? r2(picks.reduce((s, p) => s + p.retPct, 0) / n) : 0;
  const avgAlpha = n ? r2(picks.reduce((s, p) => s + (p.alphaPct ?? 0), 0) / n) : 0;
  const best = n ? [...picks].sort((a, b) => b.retPct - a.retPct)[0] : null;
  const worst = n ? [...picks].sort((a, b) => a.retPct - b.retPct)[0] : null;
  const todayPicks = picks.filter((p) => p.pickDate === dataAsOf);
  const dates = Array.from(new Set(picks.map((p) => p.pickDate))).sort().reverse();
  const trackDates = Array.from(new Set(picks.flatMap((p) => (p.history || []).map((h) => h.date)))).sort();

  const summary = {
    totalPicks: n,
    todayCount: todayPicks.length,
    totalDays: dates.length,
    winRatePct: n ? r2((wins / n) * 100) : 0,
    avgRetPct: avgRet,
    avgAlphaPct: avgAlpha,
    bestPick: best ? { symbol: best.symbol, retPct: best.retPct } : null,
    worstPick: worst ? { symbol: worst.symbol, retPct: worst.retPct } : null,
    qualifiedPool: candidates.length,
    minConviction: MIN_CONVICTION,
    maxPerDay: MAX_PICKS_PER_DAY,
    cooldownDays: COOLDOWN_DAYS,
    note: ledger.lastNote || "",
  };

  const bundle = {
    generatedAt: ledger.updatedAt,
    dataAsOf,
    niftyPrice,
    summary,
    dates,
    trackDates,
    runnerUp: candidates.filter((c) => !todayPicks.some((t) => t.symbol === c.symbol)).slice(0, 8),
    picks,
  };

  fs.writeFileSync(path.join(DATA_DIR, "manifest.json"), JSON.stringify({ generatedAt: bundle.generatedAt, dataAsOf, summary }, null, 2));
  fs.writeFileSync(path.join(DATA_DIR, "top5_data.js"), `window.TOP5_DATA = ${JSON.stringify(bundle)};\n`);

  console.log(`=== Daily Top-5 Picks Generator (${dataAsOf}) ===`);
  console.log(`Qualified pool (≥${MIN_CONVICTION}, passed all safety gates): ${candidates.length}`);
  console.log(`Today's picks (${todayPicks.length}/${MAX_PICKS_PER_DAY}): ${todayPicks.map((p) => `${p.symbol} (${p.conviction})`).join(", ") || "NONE"}`);
  console.log(`Newly added to ledger: ${newlyAdded.length} | Total tracked all-time: ${n}`);
  console.log(`Bundle ready: data/top5_data.js`);
}

main();
