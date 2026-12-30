import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "data");
const ARCHIVE_DIR = path.join(DATA_DIR, "archive");
const UNIVERSE_FILE = path.join(DATA_DIR, "nifty500_universe.json");
fs.mkdirSync(ARCHIVE_DIR, { recursive: true });

const TARGET_YEARS = ["2017", "2018", "2019", "2020", "2021", "2022", "2023", "2024"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function round2(v) { return Number.isFinite(v) ? Number(v.toFixed(2)) : null; }

async function fetchYahoo(ticker, rangeOrRangeObj, interval, retries = 2) {
  const qs = typeof rangeOrRangeObj === "string"
    ? `range=${rangeOrRangeObj}&interval=${interval}`
    : `period1=${rangeOrRangeObj.period1}&period2=${rangeOrRangeObj.period2}&interval=${interval}`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?${qs}`;
  for (let a = 0; a <= retries; a++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(12000),
      });
      if (res.status === 429) { await new Promise((r) => setTimeout(r, 1200 * (a + 1))); continue; }
      if (!res.ok) return null;
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result?.timestamp?.length) return null;
      const ts = result.timestamp;
      const q = result.indicators?.quote?.[0] || {};
      const byPeriod = new Map();
      for (let i = 0; i < ts.length; i++) {
        const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i];
        if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(h) || !Number.isFinite(l)) continue;
        const ist = new Date((ts[i] + 5.5 * 3600) * 1000);
        const key = interval === "1mo"
          ? `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`
          : `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
        const prev = byPeriod.get(key);
        if (!prev) {
          byPeriod.set(key, { key, o: Number(o ?? c), h: Number(h), l: Number(l), c: Number(c), vol: Number(v ?? 0), ts: ts[i] });
        } else {
          byPeriod.set(key, {
            key, o: prev.o, h: Math.max(prev.h, Number(h)), l: Math.min(prev.l, Number(l)),
            c: ts[i] >= prev.ts ? Number(c) : prev.c, vol: prev.vol + Number(v ?? 0), ts: Math.max(prev.ts, ts[i]),
          });
        }
      }
      const bars = Array.from(byPeriod.values()).sort((x, y) => x.key.localeCompare(y.key));
      const regTime = result.meta?.regularMarketTime
        ? new Date((result.meta.regularMarketTime + 5.5 * 3600) * 1000).toISOString().slice(0, 10)
        : null;
      return { bars, lastTradeDate: regTime };
    } catch {
      if (a === retries) return null;
      await new Promise((r) => setTimeout(r, 500 * (a + 1)));
    }
  }
  return null;
}

function sma(arr, n) {
  if (arr.length < n) return null;
  let s = 0; for (let i = arr.length - n; i < arr.length; i++) s += arr[i];
  return s / n;
}

function emaSeries(arr, n) {
  const k = 2 / (n + 1);
  const out = [];
  let prev = null;
  for (let i = 0; i < arr.length; i++) {
    if (prev == null) prev = arr[i];
    else prev = arr[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

function calcRSI(closes, period = 14) {
  if (closes.length < period + 2) return { rsi: null, prevRsi: null, divergence: false };
  const rsis = [];
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d; else losses -= d;
  }
  let avgG = gains / period, avgL = losses / period;
  rsis.push(avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL));
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (period - 1) + (d > 0 ? d : 0)) / period;
    avgL = (avgL * (period - 1) + (d < 0 ? -d : 0)) / period;
    rsis.push(avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL));
  }
  const last = rsis[rsis.length - 1];
  const prev = rsis[rsis.length - 2];
  let divergence = false;
  if (rsis.length >= 6 && closes.length >= 6) {
    const cTail = closes.slice(-6);
    const rTail = rsis.slice(-6);
    const recentLowIdx = cTail.indexOf(Math.min(...cTail.slice(3)), 3);
    const earlyLowIdx = cTail.slice(0, 3).indexOf(Math.min(...cTail.slice(0, 3)));
    if (cTail[recentLowIdx] <= cTail[earlyLowIdx] * 1.01 && rTail[recentLowIdx] > rTail[earlyLowIdx] + 2) {
      divergence = true;
    }
  }
  return { rsi: round2(last), prevRsi: round2(prev), divergence };
}

function calcMACD(closes) {
  if (closes.length < 28) return { macd: null, signal: null, hist: null, histRising: false };
  const e12 = emaSeries(closes, 12);
  const e26 = emaSeries(closes, 26);
  const macdLine = closes.map((_, i) => e12[i] - e26[i]);
  const sigLine = emaSeries(macdLine, 9);
  const i = closes.length - 1;
  const hist = macdLine[i] - sigLine[i];
  const prevHist = macdLine[i - 1] - sigLine[i - 1];
  return { macd: round2(macdLine[i]), signal: round2(sigLine[i]), hist: round2(hist), histRising: hist > prevHist };
}

function trafficLight(traps, readiness) {
  if (traps.includes("FUNDAMENTAL_RED") || (traps.includes("BELOW_FALLING_200DMA") && traps.includes("WEAK_SECTOR"))) return "RED";
  if (readiness >= 62 && traps.length === 0) return "GREEN";
  if (readiness >= 55 && traps.length <= 1 && !traps.includes("LOW_RR")) return "GREEN";
  if (traps.length >= 3 || readiness < 38) return "RED";
  return "AMBER";
}

function buildAnnualSnapshot(year, records, niftyBars, enrichMap, isArchived) {
  const yearStr = String(year);
  const prevYear = String(Number(year) - 1);
  const prevPrevYear = String(Number(year) - 2);

  const niftyByMonth = new Map((niftyBars || []).map((b) => [b.key, b]));
  const observedSet = new Set();
  for (const rec of records) for (const b of rec.bars) if (b.key.startsWith(yearStr + "-")) observedSet.add(b.key);
  const activeMonths = Array.from(observedSet).sort();
  if (!activeMonths.length) return null;

  const lastMonthNum = Number(activeMonths[activeMonths.length - 1].slice(5, 7));
  const calendarColumns = [];
  for (let m = 1; m <= 12; m++) {
    calendarColumns.push({
      monthKey: `${yearStr}-${String(m).padStart(2, "0")}`,
      monthNum: m,
      label: `${MONTHS[m - 1]} ${yearStr.slice(2)}`,
      status: m <= lastMonthNum ? "traded" : "upcoming",
    });
  }

  const latestMk = activeMonths[activeMonths.length - 1];
  const nLatest = niftyByMonth.get(latestMk)?.c;
  const n6mMk = activeMonths.length >= 6 ? activeMonths[activeMonths.length - 6] : activeMonths[0];
  const n6m = niftyByMonth.get(n6mMk)?.c;
  const nifty6mRet = nLatest && n6m ? ((nLatest - n6m) / n6m) * 100 : 0;

  let latestTradeDate = null;
  const preRows = [];
  const approaching = [];

  for (const rec of records) {
    if (rec.lastTradeDate && rec.lastTradeDate.startsWith(yearStr) && (!latestTradeDate || rec.lastTradeDate > latestTradeDate)) {
      latestTradeDate = rec.lastTradeDate;
    }
    const prevBars = rec.bars.filter((b) => b.key.startsWith(prevYear + "-"));
    const prevPrevBars = rec.bars.filter((b) => b.key.startsWith(prevPrevYear + "-"));
    const currBars = rec.bars.filter((b) => b.key.startsWith(yearStr + "-"));
    if (prevBars.length < 10 || currBars.length === 0) continue;

    const prevH = Math.max(...prevBars.map((b) => b.h));
    const prevL = Math.min(...prevBars.map((b) => b.l));
    const prevC = prevBars[prevBars.length - 1].c;
    const range = prevH - prevL;
    if (range <= 0) continue;
    const priorRangePct = round2((range / prevC) * 100);

    const prevStartC = prevPrevBars.length ? prevPrevBars[prevPrevBars.length - 1].c : prevBars[0].o;
    const prevYearRetPct = prevStartC > 0 ? round2(((prevC - prevStartC) / prevStartC) * 100) : null;
    const isPriorWinner = prevYearRetPct != null && prevYearRetPct >= 20;

    const s3 = prevC - range * 0.275;
    const s4 = prevC - range * 0.55;
    const r3 = prevC + range * 0.275;
    const r4 = prevC + range * 0.55;
    const pivot = (prevH + prevL + prevC) / 3;

    const upToYear = rec.bars.filter((b) => b.key <= latestMk);
    const closes = upToYear.map((b) => b.c);
    const sma10 = sma(closes, 10);
    const sma10Prev = closes.length >= 13 ? sma(closes.slice(0, -3), 10) : null;
    const sma10Rising = sma10 != null && sma10Prev != null ? sma10 >= sma10Prev : true;
    const { rsi, divergence: rsiDiv } = calcRSI(closes, 14);
    const { macd, signal: macdSig, histRising } = calcMACD(closes);

    const latestBar = currBars[currBars.length - 1];
    const aboveTrend = sma10 != null ? latestBar.c >= sma10 : true;
    const bar6m = currBars.length >= 6 ? currBars[currBars.length - 6] : currBars[0];
    const stock6mRet = bar6m?.c > 0 ? ((latestBar.c - bar6m.c) / bar6m.c) * 100 : 0;
    const rsVsNifty = round2(stock6mRet - nifty6mRet);

    let s3CrossIdx = -1, s3TouchIdx = -1;
    let reclaimedAfterS4 = false;
    let dippedBelowS4 = false;
    for (let i = 0; i < currBars.length; i++) {
      const b = currBars[i];
      const priorC = i === 0 ? prevC : currBars[i - 1].c;
      if (b.l <= s4) dippedBelowS4 = true;
      const xS3 = priorC < s3 && b.c >= s3;
      const tS3 = b.l <= s3 && b.c >= s3;
      if (xS3 && s3CrossIdx === -1) { s3CrossIdx = i; if (dippedBelowS4) reclaimedAfterS4 = true; }
      if (tS3 && s3TouchIdx === -1) { s3TouchIdx = i; if (dippedBelowS4) reclaimedAfterS4 = true; }
    }

    const s3Idx = s3TouchIdx !== -1 && (s3CrossIdx === -1 || s3TouchIdx <= s3CrossIdx) ? s3TouchIdx : s3CrossIdx;
    const triggerType = s3Idx === -1 ? null : (s3Idx === s3CrossIdx ? "cross" : "touch");

    const distFromS3Pct = round2(((latestBar.c - s3) / s3) * 100);
    if (s3Idx === -1 && distFromS3Pct >= -3.0 && distFromS3Pct <= 4.5) {
      const wickRatio = latestBar.h > latestBar.l ? round2((latestBar.c - latestBar.l) / (latestBar.h - latestBar.l)) : 0.5;
      const stop = round2(Math.min(latestBar.l, s4));
      const risk = latestBar.c - stop;
      const reward = r3 - latestBar.c;
      const rr = risk > 0 && reward > 0 ? round2(reward / risk) : null;
      approaching.push({
        symbol: rec.symbol, companyName: rec.companyName, industry: rec.industry,
        latestClose: round2(latestBar.c), s3: round2(s3), s4: round2(s4), pivot: round2(pivot), r3: round2(r3), r4: round2(r4),
        distFromS3Pct, zone: latestBar.c >= s3 ? "Above S3 (Watch)" : "Just Below S3",
        aboveTrend, sma10Rising, rsi, rsiDiv, histRising, rsVsNifty,
        priorRangePct, isPriorWinner, wickRatio, rr,
        enrichment: enrichMap[rec.symbol] || null,
      });
    }

    if (s3Idx === -1) continue;

    const triggerBar = currBars[s3Idx];
    const triggerClose = triggerBar.c;
    const abovePivotOnTrig = triggerClose >= pivot;
    const wickRatio = triggerBar.h > triggerBar.l ? round2((triggerBar.c - triggerBar.l) / (triggerBar.h - triggerBar.l)) : 0.5;
    const trigGreen = triggerBar.c >= triggerBar.o;

    const barByMonth = new Map(currBars.map((b) => [b.key, b]));
    const monthly = {};
    let monthsTracked = 0, monthsHeld = 0;
    let peakHigh = triggerClose, troughLow = triggerClose;
    let hitR3Month = null, hitR4Month = null;

    for (let i = 0; i < activeMonths.length; i++) {
      const mk = activeMonths[i];
      const b = barByMonth.get(mk);
      if (!b) continue;
      const priorC = i === 0 ? prevC : (barByMonth.get(activeMonths[i - 1])?.c ?? prevC);
      const momChgPct = priorC > 0 ? round2(((b.c - priorC) / priorC) * 100) : null;
      if (mk < triggerBar.key) {
        monthly[mk] = { state: "pre", o: round2(b.o), h: round2(b.h), l: round2(b.l), c: round2(b.c), vol: b.vol, momChgPct, retPct: null, isTrigger: false, hitR3: false, hitR4: false };
      } else {
        monthsTracked++;
        if (b.c >= s3) monthsHeld++;
        if (b.h > peakHigh) peakHigh = b.h;
        if (b.l < troughLow) troughLow = b.l;
        if (!hitR3Month && b.h >= r3 && mk > triggerBar.key) hitR3Month = mk;
        if (!hitR4Month && b.h >= r4 && mk > triggerBar.key) hitR4Month = mk;
        const retPct = mk === triggerBar.key ? 0 : round2(((b.c - triggerClose) / triggerClose) * 100);
        monthly[mk] = {
          state: mk === triggerBar.key ? "trigger" : b.c >= r4 ? "above_r4" : b.c >= r3 ? "above_r3" : b.c >= s3 ? "above_s3" : "below_s3",
          o: round2(b.o), h: round2(b.h), l: round2(b.l), c: round2(b.c), vol: b.vol, momChgPct, retPct,
          isTrigger: mk === triggerBar.key, hitR3: b.h >= r3, hitR4: b.h >= r4,
        };
      }
    }

    const currentRetPct = round2(((latestBar.c - triggerClose) / triggerClose) * 100);
    const peakRetPct = round2(((peakHigh - triggerClose) / triggerClose) * 100);
    const maxDrawdownPct = round2(((troughLow - triggerClose) / triggerClose) * 100);
    const holdRatePct = monthsTracked > 0 ? round2((monthsHeld / monthsTracked) * 100) : 0;

    const entry50 = round2(triggerClose);
    const hardStop = round2(Math.min(triggerBar.l, s4));
    const addOnAtPivot = round2(pivot);
    const riskAmt = latestBar.c - hardStop;
    const rewardR3 = r3 - latestBar.c;
    const rrRatio = riskAmt >= latestBar.c * 0.01 && rewardR3 > 0 ? round2(rewardR3 / riskAmt) : (latestBar.c >= r3 ? 0 : null);

    let status = "Holding S3";
    if (hitR4Month && latestBar.c >= s3) status = "Hit R4";
    else if (hitR3Month && latestBar.c >= s3) status = "Hit R3";
    else if (latestBar.c >= s3) status = "Holding S3";
    else status = "Below S3";

    preRows.push({
      symbol: rec.symbol, companyName: rec.companyName, industry: rec.industry,
      triggerType, triggerMonth: triggerBar.key, triggerClose: round2(triggerClose),
      reclaimedAfterS4, abovePivotOnTrig, trigGreen, wickRatio,
      priorRangePct, prevYearRetPct, isPriorWinner,
      prevYear: { year: prevYear, h: round2(prevH), l: round2(prevL), c: round2(prevC), range: round2(range) },
      levels: { s4: round2(s4), s3: round2(s3), pivot: round2(pivot), r3: round2(r3), r4: round2(r4) },
      planner: { entry50, hardStop, addOnAtPivot, target1: round2(r3), target2: round2(r4), rrRatio },
      tech: { sma10: round2(sma10), aboveTrend, sma10Rising, rsi, rsiDiv, macd, macdSig, histRising, rsVsNifty },
      latestMonth: latestBar.key, latestClose: round2(latestBar.c),
      currentRetPct, peakRetPct, maxDrawdownPct,
      monthsTracked, monthsHeld, holdRatePct,
      hitR3Month, hitR4Month, status, monthly,
      enrichment: enrichMap[rec.symbol] || null,
    });
  }

  const indBuckets = new Map();
  for (const r of preRows) {
    if (!indBuckets.has(r.industry)) indBuckets.set(r.industry, []);
    indBuckets.get(r.industry).push(r.currentRetPct);
  }
  const sectorStats = Array.from(indBuckets.entries())
    .map(([industry, vals]) => ({
      industry,
      count: vals.length,
      avgRetPct: round2(vals.reduce((a, b) => a + b, 0) / vals.length),
      winRatePct: round2((vals.filter((v) => v > 0).length / vals.length) * 100),
    }))
    .sort((a, b) => b.avgRetPct - a.avgRetPct);
  sectorStats.forEach((s, i) => { s.rank = i + 1; });
  const sectorMap = new Map(sectorStats.map((s) => [s.industry, s]));

  const totalSectors = sectorStats.length || 1;
  for (const r of preRows) {
    const sec = sectorMap.get(r.industry);
    r.sectorRank = sec?.rank ?? null;
    r.sectorAvgRet = sec?.avgRetPct ?? null;
    r.sectorQuartile = sec ? (sec.rank <= Math.ceil(totalSectors * 0.35) ? "top" : sec.rank > Math.ceil(totalSectors * 0.7) ? "bottom" : "mid") : "mid";

    const traps = [];
    if (!r.tech.aboveTrend && !r.tech.sma10Rising) traps.push("BELOW_FALLING_200DMA");
    if (r.priorRangePct >= 70) traps.push("WIDE_RANGE_70");
    if (r.sectorQuartile === "bottom" && sec?.avgRetPct < 2) traps.push("WEAK_SECTOR");
    if (r.planner.rrRatio != null && r.planner.rrRatio < 1.2 && r.latestClose < r.levels.r3) traps.push("LOW_RR");
    if (r.enrichment?.verdict === "RED") traps.push("FUNDAMENTAL_RED");
    r.traps = traps;

    const trendPts = (r.tech.aboveTrend ? 12 : 0) + (r.tech.sma10Rising ? 5 : 0) + clamp(((r.tech.rsVsNifty + 15) / 30) * 8, 0, 8);
    const rejPts = (r.triggerType === "touch" ? 10 : 5) + (r.abovePivotOnTrig ? 8 : 0) + (r.trigGreen ? 3 : 0) + clamp(r.wickRatio * 4, 0, 4);
    const momPts = (r.tech.rsi != null && r.tech.rsi >= 40 && r.tech.rsi <= 68 ? 8 : r.tech.rsi >= 32 ? 4 : 0) + (r.tech.rsiDiv ? 6 : 0) + (r.tech.histRising ? 6 : 0);
    const secPts = sec ? clamp(((totalSectors - sec.rank + 1) / totalSectors) * 15, 0, 15) : 7.5;
    const volPts = (r.priorRangePct >= 45 && r.priorRangePct < 70 ? 8 : r.priorRangePct < 45 ? 6 : 2) + (r.isPriorWinner ? 4 : 0) + (r.reclaimedAfterS4 ? 3 : 0);
    r.readinessScore = round2(clamp(trendPts + rejPts + momPts + secPts + volPts, 0, 100));
    r.readinessBreakdown = { trendPts: round2(trendPts), rejPts: round2(rejPts), momPts: round2(momPts), secPts: round2(secPts), volPts: round2(volPts) };

    const retScore = clamp(((r.currentRetPct + 15) / 60) * 40, 0, 40);
    const peakScore = clamp((r.peakRetPct / 60) * 20, 0, 20);
    const holdScore = clamp((r.holdRatePct / 100) * 20, 0, 20);
    const tgtScore = r.hitR4Month ? 10 : r.hitR3Month ? 7 : r.latestClose >= r.levels.s3 ? 4 : 0;
    const sigScore = clamp((r.triggerType === "touch" ? 7 : 5) + (r.reclaimedAfterS4 ? 3 : 0), 0, 10);
    r.rankScore = round2(retScore + peakScore + holdScore + tgtScore + sigScore);
    r.scoreBreakdown = { returnPts: round2(retScore), peakPts: round2(peakScore), holdPts: round2(holdScore), targetPts: round2(tgtScore), signalPts: round2(sigScore) };

    r.trafficLight = trafficLight(traps, r.readinessScore);
  }

  const byPerf = [...preRows].sort((a, b) => b.rankScore - a.rankScore || b.currentRetPct - a.currentRetPct);
  byPerf.forEach((r, i) => { r.rank = i + 1; });
  const byReady = [...preRows].sort((a, b) => b.readinessScore - a.readinessScore || b.currentRetPct - a.currentRetPct);
  byReady.forEach((r, i) => { r.readyRank = i + 1; });

  for (const a of approaching) {
    const sec = sectorMap.get(a.industry);
    a.sectorRank = sec?.rank ?? null;
    a.sectorAvgRet = sec?.avgRetPct ?? null;
    a.sectorQuartile = sec ? (sec.rank <= Math.ceil(totalSectors * 0.35) ? "top" : sec.rank > Math.ceil(totalSectors * 0.7) ? "bottom" : "mid") : "mid";
    const traps = [];
    if (!a.aboveTrend && !a.sma10Rising) traps.push("BELOW_FALLING_200DMA");
    if (a.priorRangePct >= 70) traps.push("WIDE_RANGE_70");
    if (a.sectorQuartile === "bottom" && sec?.avgRetPct < 2) traps.push("WEAK_SECTOR");
    if (a.rr != null && a.rr < 1.2) traps.push("LOW_RR");
    a.traps = traps;
    const pts = (a.aboveTrend ? 18 : 0) + (a.sma10Rising ? 8 : 0) + clamp(((a.rsVsNifty + 15) / 30) * 14, 0, 14) +
      (a.rsiDiv ? 12 : 0) + (a.histRising ? 10 : 0) + clamp(a.wickRatio * 10, 0, 10) +
      (sec ? clamp(((totalSectors - sec.rank + 1) / totalSectors) * 16, 0, 16) : 8) +
      (a.isPriorWinner ? 6 : 0) + (a.priorRangePct >= 45 && a.priorRangePct < 70 ? 6 : a.priorRangePct < 45 ? 4 : 0);
    a.readinessScore = round2(clamp(pts, 0, 100));
    a.trafficLight = trafficLight(traps, a.readinessScore);
  }
  approaching.sort((a, b) => b.readinessScore - a.readinessScore);

  const avgRet = preRows.length ? round2(preRows.reduce((s, r) => s + r.currentRetPct, 0) / preRows.length) : 0;
  const winCount = preRows.filter((r) => r.currentRetPct > 0).length;
  const greenCount = preRows.filter((r) => r.trafficLight === "GREEN").length;
  const holdingS3 = preRows.filter((r) => r.latestClose >= r.levels.s3).length;
  const hitR3Count = preRows.filter((r) => r.hitR3Month !== null).length;
  const hitR4Count = preRows.filter((r) => r.hitR4Month !== null).length;
  const top = [...preRows].sort((a, b) => b.currentRetPct - a.currentRetPct)[0] || null;
  const touchCount = preRows.filter((r) => r.triggerType === "touch").length;

  return {
    year: yearStr, label: `CY ${yearStr}`, sourceYear: prevYear, archived: isArchived,
    generatedAt: new Date().toISOString(), dataAsOf: latestTradeDate || latestMk,
    activeMonths, calendarColumns, sectorStats,
    approaching, newTriggers: [],
    summary: {
      totalTracked: preRows.length,
      touchCount, crossCount: preRows.length - touchCount,
      s4SpringBonusCount: preRows.filter((r) => r.reclaimedAfterS4).length,
      greenCount,
      trapCount: preRows.filter((r) => r.traps.length > 0).length,
      approachingCount: approaching.length,
      holdingS3, holdingPct: preRows.length ? round2((holdingS3 / preRows.length) * 100) : 0,
      winRatePct: preRows.length ? round2((winCount / preRows.length) * 100) : 0,
      hitR3Count, hitR4Count, avgRetPct: avgRet,
      topPerformer: top ? { symbol: top.symbol, retPct: top.currentRetPct } : null,
    },
    rows: byReady,
  };
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (idx < items.length) { const i = idx++; results[i] = await fn(items[i], i); }
  }));
  return results;
}

function rebuildBundle() {
  const prevManifest = fs.existsSync(path.join(DATA_DIR, "manifest.json"))
    ? JSON.parse(fs.readFileSync(path.join(DATA_DIR, "manifest.json"), "utf8"))
    : {};
  const archiveFiles = fs.readdirSync(ARCHIVE_DIR).filter((f) => /^\d{4}\.json$/.test(f)).sort().reverse();
  const years = {}, manifest = [];
  for (const f of archiveFiles) {
    const snap = JSON.parse(fs.readFileSync(path.join(ARCHIVE_DIR, f), "utf8"));
    years[snap.year] = snap;
    manifest.push({
      year: snap.year, label: snap.label, archived: snap.archived, sourceYear: snap.sourceYear,
      dataAsOf: snap.dataAsOf, ...snap.summary,
    });
  }
  const activeYear = prevManifest.activeYear || manifest[0]?.year;
  const generatedAt = new Date().toISOString();
  const bundle = {
    activeYear,
    generatedAt,
    universeTotal: prevManifest.universeTotal || 500,
    universeValid: prevManifest.universeValid || 0,
    universeSource: "Official NSE Nifty 500 CSV + Yahoo Finance (.NS) Monthly OHLC",
    monthlyLink: "../camarilla-s3-screener/index.html",
    manifest,
    years,
  };
  fs.writeFileSync(
    path.join(DATA_DIR, "manifest.json"),
    JSON.stringify({ activeYear, generatedAt, universeTotal: bundle.universeTotal, universeValid: bundle.universeValid, manifest }, null, 2)
  );
  fs.writeFileSync(
    path.join(DATA_DIR, "annual_data.js"),
    `window.ANNUAL_CAMARILLA_DATA = ${JSON.stringify(bundle)};\n`
  );
  const mb = (fs.statSync(path.join(DATA_DIR, "annual_data.js")).size / (1024 * 1024)).toFixed(2);
  console.log(`\nBundle rebuilt: data/annual_data.js (${manifest.length} years: ${manifest.map((m) => m.year).join(", ")}, ${mb} MB)`);
}

async function main() {
  const force = process.argv.includes("--force");
  const bundleOnly = process.argv.includes("--bundle-only");
  if (bundleOnly) { rebuildBundle(); return; }

  const universe = JSON.parse(fs.readFileSync(UNIVERSE_FILE, "utf8")).stocks;
  const yearsToBuild = TARGET_YEARS.filter((yr) => force || !fs.existsSync(path.join(ARCHIVE_DIR, `${yr}.json`)));
  if (!yearsToBuild.length) {
    console.log("All target historical archives (2021–2024) already exist. Pass --force to rebuild.");
    rebuildBundle();
    return;
  }

  console.log(`Backfilling CY ${yearsToBuild.join(", ")} for ${universe.length} Nifty 500 stocks (max monthly OHLC)...`);
  const nifty = await fetchYahoo("^NSEI", "max", "1mo");
  const t0 = Date.now();
  let done = 0;
  const records = await runPool(universe, 10, async (item) => {
    const res = await fetchYahoo(`${item.symbol}.NS`, "max", "1mo");
    done++;
    if (done % 100 === 0 || done === universe.length) {
      console.log(`  monthly fetched ${done}/${universe.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    }
    if (!res || res.bars.length < 12) return null;
    return { ...item, bars: res.bars, lastTradeDate: res.lastTradeDate };
  });
  const valid = records.filter(Boolean);
  console.log(`Valid stocks with monthly data: ${valid.length}/${universe.length}`);

  const snaps = [];
  const symToFetch = new Set();
  for (const yr of yearsToBuild) {
    // Point-in-time: empty enrichMap so 2026 fundamentals do not leak into 2021–2024 archives
    const snap = buildAnnualSnapshot(yr, valid, nifty?.bars || [], {}, true);
    if (!snap) { console.warn(`No data for CY ${yr}`); continue; }
    // Ensure archived dataAsOf reflects YYYY-12 (matching 2025.json format)
    snap.dataAsOf = snap.activeMonths.at(-1);
    const outPath = path.join(ARCHIVE_DIR, `${yr}.json`);
    snaps.push({ outPath, snap });
    for (const r of snap.rows) symToFetch.add(r.symbol);
    console.log(`  Built CY ${yr}: ${snap.summary.totalTracked} S3 | ${snap.summary.greenCount} GREEN | Win ${snap.summary.winRatePct}% | Avg ${snap.summary.avgRetPct}% | Top ${snap.summary.topPerformer?.symbol} (${snap.summary.topPerformer?.retPct}%)`);
  }

  const minYr = Math.min(...yearsToBuild.map(Number));
  const maxYr = Math.max(...yearsToBuild.map(Number));
  const dailyRange = {
    period1: Math.floor(Date.UTC(minYr, 0, 1) / 1000),
    period2: Math.floor(Date.UTC(maxYr + 1, 0, 5) / 1000),
  };
  console.log(`\nFetching daily bars (${minYr}–${maxYr}) for ${symToFetch.size} triggered symbols to pin exact S3 touch dates...`);
  const t1 = Date.now();
  let dDone = 0;
  const dailyBySym = new Map();
  const symArr = Array.from(symToFetch);
  await runPool(symArr, 10, async (sym) => {
    const res = await fetchYahoo(`${sym}.NS`, dailyRange, "1d");
    dDone++;
    if (dDone % 100 === 0 || dDone === symArr.length) {
      console.log(`  daily fetched ${dDone}/${symArr.length} (${((Date.now() - t1) / 1000).toFixed(1)}s)`);
    }
    if (res?.bars?.length) dailyBySym.set(sym, res.bars);
  });

  for (const { outPath, snap } of snaps) {
    let pinned = 0;
    for (const r of snap.rows) {
      const dBars = dailyBySym.get(r.symbol);
      if (!dBars?.length) continue;
      const mBars = dBars.filter((b) => b.key.startsWith(r.triggerMonth + "-"));
      const s3 = r.levels.s3;
      let firstTouch = null, firstReclaim = null;
      for (let i = 0; i < mBars.length; i++) {
        const b = mBars[i];
        if (!firstTouch && b.l <= s3) firstTouch = b.key;
        if (!firstReclaim && b.c >= s3 && (b.l <= s3 || (i > 0 && mBars[i - 1].c < s3) || r.triggerType === "cross")) {
          firstReclaim = b.key;
        }
      }
      const exactDate = firstTouch || firstReclaim || null;
      if (exactDate) {
        r.triggerDate = exactDate;
        r.triggerTouchDate = firstTouch || null;
        r.triggerReclaimDate = firstReclaim || exactDate;
        if (r.monthly?.[r.triggerMonth]) {
          r.monthly[r.triggerMonth].triggerDate = exactDate;
          r.monthly[r.triggerMonth].triggerTouchDate = firstTouch || null;
          r.monthly[r.triggerMonth].triggerReclaimDate = firstReclaim || exactDate;
        }
        pinned++;
      }
    }
    fs.writeFileSync(outPath, JSON.stringify(snap));
    console.log(`  Saved ${snap.year}.json (pinned ${pinned}/${snap.rows.length} exact S3 dates)`);
  }

  rebuildBundle();
}

main().catch((e) => { console.error("FATAL:", e); process.exit(1); });
