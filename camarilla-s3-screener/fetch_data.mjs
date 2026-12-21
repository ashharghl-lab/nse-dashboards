import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchMissingBhavcopyDays, patchDailyRecordsWithBhavcopy } from "../nse_bhavcopy_patch.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "data");
const ARCHIVE_DIR = path.join(DATA_DIR, "archive");
const ENRICH_FILE = path.join(DATA_DIR, "enrichment.json");
const NSE_DEL_CACHE_FILE = path.join(DATA_DIR, "cache", "nse_delivery_cache.json");
const UNIVERSE_FILE = path.join(DATA_DIR, "nifty500_universe.json");
const BSE500_EXTRA_FILE = path.join(DATA_DIR, "bse500_extra.json");
const ANNUAL_ZONES_FILE = path.join(__dirname, "..", "camarilla-annual-screener", "data", "annual_zones.json");
fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, "cache"), { recursive: true });

const NIFTY500_CSV_URL = "https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv";

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function round2(v) { return Number.isFinite(v) ? Number(v.toFixed(2)) : null; }

function parseCsvLine(line) {
  const out = []; let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { inQ = !inQ; continue; }
    if (ch === "," && !inQ) { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

async function fetchNifty500List() {
  try {
    const res = await fetch(NIFTY500_CSV_URL, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const csv = await res.text();
    const lines = csv.split(/\r?\n/).filter((l) => l.trim());
    const header = parseCsvLine(lines[0]);
    const iName = header.findIndex((h) => /company name/i.test(h));
    const iInd = header.findIndex((h) => /industry/i.test(h));
    const iSym = header.findIndex((h) => /^symbol$/i.test(h));
    const stocks = [];
    for (let i = 1; i < lines.length; i++) {
      const c = parseCsvLine(lines[i]);
      if (c[iSym]) stocks.push({ symbol: c[iSym], companyName: c[iName] || c[iSym], industry: c[iInd] || "Other" });
    }
    if (stocks.length >= 400) {
      fs.writeFileSync(UNIVERSE_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), stocks }, null, 2));
      return stocks;
    }
  } catch (e) { console.warn(`CSV fallback: ${e.message}`); }
  if (fs.existsSync(UNIVERSE_FILE)) return JSON.parse(fs.readFileSync(UNIVERSE_FILE, "utf8")).stocks;
  throw new Error("No Nifty 500 list available.");
}

async function fetchYahooDaily(ticker, retries = 2) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1y&interval=1d`;
  for (let a = 0; a <= retries; a++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (res.status === 429) { await new Promise((r) => setTimeout(r, 1200 * (a + 1))); continue; }
      if (!res.ok) return null;
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result?.timestamp?.length) return null;
      const ts = result.timestamp;
      const q = result.indicators?.quote?.[0] || {};
      const byDate = new Map();
      for (let i = 0; i < ts.length; i++) {
        const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i];
        if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(h) || !Number.isFinite(l)) continue;
        const ist = new Date((ts[i] + 5.5 * 3600) * 1000);
        const dt = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
        byDate.set(dt, { date: dt, o: Number(o ?? c), h: Number(h), l: Number(l), c: Number(c), vol: Number(v ?? 0) });
      }
      return Array.from(byDate.values()).sort((x, y) => x.date.localeCompare(y.date));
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
  const k = 2 / (n + 1), out = []; let prev = null;
  for (let i = 0; i < arr.length; i++) { prev = prev == null ? arr[i] : arr[i] * k + prev * (1 - k); out.push(prev); }
  return out;
}
function calcRSI(closes, period = 14) {
  if (closes.length < period + 2) return { rsi: null, divergence: false };
  const rsis = []; let g = 0, l = 0;
  for (let i = 1; i <= period; i++) { const d = closes[i] - closes[i - 1]; if (d >= 0) g += d; else l -= d; }
  let ag = g / period, al = l / period;
  rsis.push(al === 0 ? 100 : 100 - 100 / (1 + ag / al));
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
    rsis.push(al === 0 ? 100 : 100 - 100 / (1 + ag / al));
  }
  let divergence = false;
  if (rsis.length >= 12 && closes.length >= 12) {
    const ct = closes.slice(-12), rt = rsis.slice(-12);
    const earlyMin = Math.min(...ct.slice(0, 6)), lateMin = Math.min(...ct.slice(6));
    const ei = ct.slice(0, 6).indexOf(earlyMin), li = ct.slice(6).indexOf(lateMin) + 6;
    if (lateMin <= earlyMin * 1.015 && rt[li] > rt[ei] + 2.5) divergence = true;
  }
  return { rsi: round2(rsis[rsis.length - 1]), divergence };
}
function calcMACD(closes) {
  if (closes.length < 28) return { macd: null, signal: null, histRising: false };
  const e12 = emaSeries(closes, 12), e26 = emaSeries(closes, 26);
  const ml = closes.map((_, i) => e12[i] - e26[i]), sl = emaSeries(ml, 9);
  const i = closes.length - 1;
  return { macd: round2(ml[i]), signal: round2(sl[i]), histRising: (ml[i] - sl[i]) > (ml[i - 1] - sl[i - 1]) };
}
function calcADX(bars, period = 14) {
  if (bars.length < period * 2) return null;
  let trS = 0, pS = 0, mS = 0; const dxs = [];
  for (let i = 1; i < bars.length; i++) {
    const h = bars[i].h, l = bars[i].l, pc = bars[i - 1].c;
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    const up = h - bars[i - 1].h, dn = bars[i - 1].l - l;
    const pdm = up > dn && up > 0 ? up : 0, mdm = dn > up && dn > 0 ? dn : 0;
    if (i <= period) { trS += tr; pS += pdm; mS += mdm; }
    else {
      trS = trS - trS / period + tr;
      pS = pS - pS / period + pdm;
      mS = mS - mS / period + mdm;
      const pdi = trS ? (pS / trS) * 100 : 0, mdi = trS ? (mS / trS) * 100 : 0;
      const dx = pdi + mdi ? (Math.abs(pdi - mdi) / (pdi + mdi)) * 100 : 0;
      dxs.push(dx);
    }
  }
  if (dxs.length < period) return null;
  let adx = dxs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxs.length; i++) adx = (adx * (period - 1) + dxs[i]) / period;
  return round2(adx);
}

function prevMonthKey(mk) {
  const [y, m] = mk.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function monthLabel(mk) {
  const [y, m] = mk.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}
function buildMonthCalendar(mk, observed) {
  const [y, m] = mk.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const obs = new Set(observed), maxObs = observed.at(-1);
  const cols = [];
  for (let d = 1; d <= lastDay; d++) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dow = dt.getUTCDay();
    const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if ((dow === 0 || dow === 6) && !obs.has(iso)) continue;
    if (maxObs && iso <= maxObs && !obs.has(iso)) continue;
    cols.push({ date: iso, day: d, weekday: dt.toLocaleString("en-US", { weekday: "short", timeZone: "UTC" }), status: maxObs && iso <= maxObs ? "traded" : "upcoming" });
  }
  return cols;
}

function trafficLight(traps, readiness) {
  if (traps.includes("FUNDAMENTAL_RED") || (traps.includes("BELOW_FALLING_200DMA") && traps.includes("WEAK_SECTOR"))) return "RED";
  if (readiness >= 62 && traps.length === 0) return "GREEN";
  if (readiness >= 55 && traps.length <= 1 && !traps.includes("LOW_RR")) return "GREEN";
  if (traps.length >= 3 || readiness < 38) return "RED";
  return "AMBER";
}

function buildMonthlySnapshot(mk, records, niftyBars, enrichMap, nseDelByDate, annualZones, isArchived) {
  const prevMk = prevMonthKey(mk);
  const dateSet = new Set();
  for (const r of records) for (const b of r.bars) if (b.date.startsWith(mk + "-")) dateSet.add(b.date);
  const tradingDates = Array.from(dateSet).sort();
  if (!tradingDates.length) return null;
  const calendarColumns = buildMonthCalendar(mk, tradingDates);
  const latestDate = tradingDates.at(-1);

  // Nifty 50 trailing 1-month return for RS calculation
  const nUpTo = (niftyBars || []).filter((b) => b.date <= latestDate);
  const nNow = nUpTo.at(-1)?.c, n20 = nUpTo.length > 21 ? nUpTo.at(-22)?.c : nUpTo[0]?.c;
  const nifty20Ret = nNow && n20 ? ((nNow - n20) / n20) * 100 : 0;

  const preRows = [];
  const approaching = [];

  for (const rec of records) {
    const prevBars = rec.bars.filter((b) => b.date.startsWith(prevMk + "-"));
    const currBars = rec.bars.filter((b) => b.date.startsWith(mk + "-"));
    if (prevBars.length < 10 || !currBars.length) continue;

    const prevH = Math.max(...prevBars.map((b) => b.h));
    const prevL = Math.min(...prevBars.map((b) => b.l));
    const prevC = prevBars.at(-1).c;
    const range = prevH - prevL;
    if (range <= 0) continue;
    const priorRangePct = round2((range / prevC) * 100);

    // Monthly Camarilla pivots (S4 strictly stop-loss reference, NEVER entry trigger!)
    const s3 = prevC - range * 0.275;
    const s4 = prevC - range * 0.55;
    const r3 = prevC + range * 0.275;
    const r4 = prevC + range * 0.55;
    const pivot = (prevH + prevL + prevC) / 3;

    // Indicators using full daily series up to latestDate of this month
    const upTo = rec.bars.filter((b) => b.date <= latestDate);
    const closes = upTo.map((b) => b.c);
    const sma50 = sma(closes, 50);
    const sma200 = sma(closes, 200);
    const sma200Prev = closes.length >= 220 ? sma(closes.slice(0, -20), 200) : null;
    const sma200Rising = sma200 != null && sma200Prev != null ? sma200 >= sma200Prev : true;
    const { rsi, divergence: rsiDiv } = calcRSI(closes, 14);
    const { macd, signal: macdSig, histRising } = calcMACD(closes);
    const adx = calcADX(upTo.slice(-60), 14);

    const latestBar = currBars.at(-1);
    const above200 = sma200 != null ? latestBar.c >= sma200 : true;
    const bar20 = upTo.length > 21 ? upTo.at(-22) : upTo[0];
    const stock20Ret = bar20?.c > 0 ? ((latestBar.c - bar20.c) / bar20.c) * 100 : 0;
    const rsVsNifty = round2(stock20Ret - nifty20Ret);

    const avgVol20 = (() => {
      const s = prevBars.slice(-20).filter((b) => b.vol > 0);
      return s.length ? s.reduce((a, b) => a + b.vol, 0) / s.length : null;
    })();

    const az = annualZones[rec.symbol] || null;
    const enr = enrichMap[rec.symbol] || null;

    // S3-ONLY Triggers (NO standalone S4 entries!)
    let s3CrossIdx = -1, s3TouchIdx = -1;
    let dippedS4 = false, reclaimedAfterS4 = false;
    for (let i = 0; i < currBars.length; i++) {
      const b = currBars[i];
      const priorC = i === 0 ? prevC : currBars[i - 1].c;
      if (b.l <= s4) dippedS4 = true;
      const xS3 = priorC < s3 && b.c >= s3;
      const tS3 = b.l <= s3 && b.c >= s3;
      if (xS3 && s3CrossIdx === -1) { s3CrossIdx = i; if (dippedS4) reclaimedAfterS4 = true; }
      if (tS3 && s3TouchIdx === -1) { s3TouchIdx = i; if (dippedS4) reclaimedAfterS4 = true; }
    }

    const s3Idx = s3TouchIdx !== -1 && (s3CrossIdx === -1 || s3TouchIdx <= s3CrossIdx) ? s3TouchIdx : s3CrossIdx;
    // True distinction: Pure Touch & Reclaim (prevClose >= S3, wicked down & closed >= S3)
    // vs Strict Cross (prevClose < S3, recovered back above S3)
    const triggerType = s3Idx === -1 ? null : (s3Idx === s3CrossIdx ? "cross" : "touch");

    const distFromS3Pct = round2(((latestBar.c - s3) / s3) * 100);
    const hasGoldenConfluence = az ? ["Ann S3–P Zone", "Above Ann P"].includes(az.zone) || (az.distToS3Pct >= -3 && az.distToS3Pct <= 6) : false;

    // Approaching S3 watchlist (BEFORE trigger!)
    if (s3Idx === -1 && distFromS3Pct >= -2.5 && distFromS3Pct <= 3.5) {
      const wickRatio = latestBar.h > latestBar.l ? round2((latestBar.c - latestBar.l) / (latestBar.h - latestBar.l)) : 0.5;
      const stop = round2(Math.min(latestBar.l, s4));
      const risk = latestBar.c - stop, reward = r3 - latestBar.c;
      const rr = risk > 0 && reward > 0 ? round2(reward / risk) : null;
      approaching.push({
        symbol: rec.symbol, companyName: rec.companyName, industry: rec.industry,
        latestClose: round2(latestBar.c), s3: round2(s3), s4: round2(s4), pivot: round2(pivot), r3: round2(r3), r4: round2(r4),
        distFromS3Pct, zone: latestBar.c >= s3 ? "Above S3 (Watch)" : "Just Below S3",
        above200, sma200Rising, rsi, rsiDiv, histRising, adx, rsVsNifty,
        priorRangePct, wickRatio, rr,
        annualZone: az?.zone || null, hasGoldenConfluence, isPriorWinner: az?.isPriorWinner || false,
        deliveryPct: enr?.deliveryPct ?? null, enrichment: enr,
      });
    }

    if (s3Idx === -1) continue;

    const triggerBar = currBars[s3Idx];
    const triggerClose = triggerBar.c;
    const abovePivotOnTrig = triggerClose >= pivot;
    const trigGreen = triggerBar.c >= triggerBar.o;
    const wickRatio = triggerBar.h > triggerBar.l ? round2((triggerBar.c - triggerBar.l) / (triggerBar.h - triggerBar.l)) : 0.5;
    const triggerRelVol = avgVol20 && triggerBar.vol ? round2(triggerBar.vol / avgVol20) : null;
    const triggerDelPct = nseDelByDate?.[triggerBar.date]?.[rec.symbol] ?? enr?.deliveryByDate?.[triggerBar.date] ?? enr?.triggerDeliveryPct ?? null;
    const latestDelPct = nseDelByDate?.[latestDate]?.[rec.symbol] ?? enr?.deliveryByDate?.[latestDate] ?? enr?.deliveryPct ?? null;

    const barByDate = new Map(currBars.map((b) => [b.date, b]));
    const daily = {};
    let daysTracked = 0, daysHeld = 0;
    let peakHigh = triggerClose, troughLow = triggerClose;
    let hitR3Date = null;

    for (let i = 0; i < tradingDates.length; i++) {
      const dt = tradingDates[i];
      const b = barByDate.get(dt);
      if (!b) continue;
      const priorC = i === 0 ? prevC : (barByDate.get(tradingDates[i - 1])?.c ?? prevC);
      const dailyChgPct = priorC > 0 ? round2(((b.c - priorC) / priorC) * 100) : null;
      const delPct = nseDelByDate?.[dt]?.[rec.symbol] ?? enr?.deliveryByDate?.[dt] ?? null;

      if (dt < triggerBar.date) {
        daily[dt] = { state: "pre", o: round2(b.o), h: round2(b.h), l: round2(b.l), c: round2(b.c), vol: b.vol, delPct, dailyChgPct, retPct: null, isTrigger: false, hitR3: false };
      } else {
        daysTracked++;
        if (b.c >= s3) daysHeld++;
        if (b.h > peakHigh) peakHigh = b.h;
        if (b.l < troughLow) troughLow = b.l;
        if (!hitR3Date && b.h >= r3 && dt > triggerBar.date) hitR3Date = dt;
        const retPct = dt === triggerBar.date ? 0 : round2(((b.c - triggerClose) / triggerClose) * 100);
        daily[dt] = {
          state: dt === triggerBar.date ? "trigger" : b.c >= r3 ? "above_r3" : b.c >= s3 ? "above_s3" : "below_s3",
          o: round2(b.o), h: round2(b.h), l: round2(b.l), c: round2(b.c), vol: b.vol, delPct, dailyChgPct, retPct,
          isTrigger: dt === triggerBar.date, hitR3: b.h >= r3,
        };
      }
    }

    const currentRetPct = round2(((latestBar.c - triggerClose) / triggerClose) * 100);
    const peakRetPct = round2(((peakHigh - triggerClose) / triggerClose) * 100);
    const maxDrawdownPct = round2(((troughLow - triggerClose) / triggerClose) * 100);
    const holdRatePct = daysTracked > 0 ? round2((daysHeld / daysTracked) * 100) : 0;

    // Risk:Reward & Scale-In Planner (S4 strictly stop-loss floor!)
    const entry50 = round2(triggerClose);
    const hardStop = round2(Math.min(triggerBar.l, s4));
    const addOnAtPivot = round2(pivot);
    const riskAmt = latestBar.c - hardStop;
    const rewardR3 = r3 - latestBar.c;
    const rrRatio = riskAmt >= latestBar.c * 0.01 && rewardR3 > 0 ? round2(rewardR3 / riskAmt) : (latestBar.c >= r3 ? 0 : null);

    let status = "Holding S3";
    if (hitR3Date && latestBar.c >= s3) status = "Hit R3";
    else if (latestBar.c >= s3) status = "Holding S3";
    else status = "Below S3";

    preRows.push({
      symbol: rec.symbol, companyName: rec.companyName, industry: rec.industry,
      triggerType, triggerDate: triggerBar.date, triggerClose: round2(triggerClose),
      reclaimedAfterS4, abovePivotOnTrig, trigGreen, wickRatio,
      priorRangePct, triggerRelVol, triggerDelPct, latestDelPct,
      prevMonth: { h: round2(prevH), l: round2(prevL), c: round2(prevC), range: round2(range) },
      levels: { s4: round2(s4), s3: round2(s3), pivot: round2(pivot), r3: round2(r3), r4: round2(r4) },
      planner: { entry50, hardStop, addOnAtPivot, target1: round2(r3), target2: round2(r4), rrRatio },
      tech: { sma50: round2(sma50), sma200: round2(sma200), above200, sma200Rising, rsi, rsiDiv, macd, macdSig, histRising, adx, rsVsNifty },
      annualZone: az?.zone || null, annS3: az?.s3 ?? null, annPivot: az?.pivot ?? null,
      annStatus: az?.annStatus || null, isPriorWinner: az?.isPriorWinner || false, hasGoldenConfluence,
      latestDate: latestBar.date, latestClose: round2(latestBar.c),
      currentRetPct, peakRetPct, maxDrawdownPct,
      daysTracked, daysHeld, holdRatePct, hitR3Date, status, daily,
      enrichment: enr,
    });
  }

  // Live sector ranks (uses Annual sector tailwind if available for more stable macro signal, else Monthly avg)
  const indBuckets = new Map();
  for (const r of preRows) {
    if (!indBuckets.has(r.industry)) indBuckets.set(r.industry, []);
    indBuckets.get(r.industry).push(r.currentRetPct);
  }
  const sectorStats = Array.from(indBuckets.entries())
    .map(([industry, vals]) => ({
      industry, count: vals.length,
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
    if (!r.tech.above200 && !r.tech.sma200Rising) traps.push("BELOW_FALLING_200DMA");
    if (r.priorRangePct >= 22) traps.push("WIDE_RANGE"); // >22% single-month swing = high whipsaw
    if (r.triggerDelPct != null && r.triggerDelPct < 40) traps.push("LOW_DELIVERY");
    if (r.planner.rrRatio != null && r.planner.rrRatio < 1.2 && r.latestClose < r.levels.r3) traps.push("LOW_RR");
    if (r.sectorQuartile === "bottom" && sec?.avgRetPct < 0) traps.push("WEAK_SECTOR");
    if (r.enrichment?.verdict === "RED") traps.push("FUNDAMENTAL_RED");
    r.traps = traps;

    // 1) PRE-MOVE READINESS SCORE (0-100)
    const trendPts = (r.tech.above200 ? 12 : 0) + (r.tech.sma200Rising ? 5 : 0) + clamp(((r.tech.rsVsNifty + 8) / 16) * 8, 0, 8);
    const rejPts = (r.triggerType === "touch" ? 9 : 5) + (r.abovePivotOnTrig ? 8 : 0) + (r.trigGreen ? 4 : 0) + clamp(r.wickRatio * 4, 0, 4);
    const momPts = (r.tech.rsi != null && r.tech.rsi >= 40 && r.tech.rsi <= 68 ? 8 : r.tech.rsi >= 32 ? 4 : 0) + (r.tech.rsiDiv ? 6 : 0) + (r.tech.histRising ? 6 : 0);
    const confPts = (r.hasGoldenConfluence ? 10 : 0) + (r.isPriorWinner ? 5 : 0);
    const convPts = (r.triggerDelPct != null ? clamp(((r.triggerDelPct - 30) / 45) * 10, 0, 10) : (r.sectorQuartile === "top" ? 7 : 4)) + (r.reclaimedAfterS4 ? 5 : r.priorRangePct < 22 ? 3 : 0);
    r.readinessScore = round2(clamp(trendPts + rejPts + momPts + confPts + convPts, 0, 100));
    r.readinessBreakdown = { trendPts: round2(trendPts), rejPts: round2(rejPts), momPts: round2(momPts), confPts: round2(confPts), convPts: round2(convPts) };

    // 2) POST-MOVE PERFORMANCE RANK (0-100)
    const retScore = clamp(((r.currentRetPct + 8) / 20) * 35, 0, 35);
    const peakScore = clamp((r.peakRetPct / 15) * 20, 0, 20);
    const holdScore = clamp((r.holdRatePct / 100) * 20, 0, 20);
    const delPts = r.triggerDelPct != null ? clamp(((r.triggerDelPct - 25) / 50) * 15, 0, 15) : (r.hasGoldenConfluence ? 10 : 7);
    const sigPts = clamp((r.triggerType === "touch" ? 7 : 5) + (r.reclaimedAfterS4 ? 3 : 0), 0, 10);
    r.rankScore = round2(retScore + peakScore + holdScore + delPts + sigPts);
    r.scoreBreakdown = { returnPts: round2(retScore), peakPts: round2(peakScore), holdPts: round2(holdScore), delPts: round2(delPts), sigPts: round2(sigPts) };

    r.trafficLight = trafficLight(traps, r.readinessScore);
  }

  const byPerf = [...preRows].sort((a, b) => b.rankScore - a.rankScore || b.currentRetPct - a.currentRetPct);
  byPerf.forEach((r, i) => { r.rank = i + 1; });
  const byReady = [...preRows].sort((a, b) => b.readinessScore - a.readinessScore || b.currentRetPct - a.currentRetPct);
  byReady.forEach((r, i) => { r.readyRank = i + 1; });

  for (const a of approaching) {
    const sec = sectorMap.get(a.industry);
    a.sectorRank = sec?.rank ?? null;
    a.sectorQuartile = sec ? (sec.rank <= Math.ceil(totalSectors * 0.35) ? "top" : sec.rank > Math.ceil(totalSectors * 0.7) ? "bottom" : "mid") : "mid";
    const traps = [];
    if (!a.above200 && !a.sma200Rising) traps.push("BELOW_FALLING_200DMA");
    if (a.priorRangePct >= 22) traps.push("WIDE_RANGE");
    if (a.rr != null && a.rr < 1.2) traps.push("LOW_RR");
    if (a.sectorQuartile === "bottom" && sec?.avgRetPct < 0) traps.push("WEAK_SECTOR");
    a.traps = traps;
    const pts = (a.above200 ? 18 : 0) + (a.sma200Rising ? 8 : 0) + clamp(((a.rsVsNifty + 8) / 16) * 14, 0, 14) +
      (a.rsiDiv ? 12 : 0) + (a.histRising ? 10 : 0) + (a.hasGoldenConfluence ? 18 : 0) +
      (a.isPriorWinner ? 10 : 0) + clamp(a.wickRatio * 10, 0, 10);
    a.readinessScore = round2(clamp(pts, 0, 100));
    a.trafficLight = trafficLight(traps, a.readinessScore);
  }
  approaching.sort((a, b) => b.readinessScore - a.readinessScore);

  const avgRet = preRows.length ? round2(preRows.reduce((s, r) => s + r.currentRetPct, 0) / preRows.length) : 0;
  const winCount = preRows.filter((r) => r.currentRetPct > 0).length;
  const greenCount = preRows.filter((r) => r.trafficLight === "GREEN").length;
  const holdingS3 = preRows.filter((r) => r.latestClose >= r.levels.s3).length;
  const hitR3Count = preRows.filter((r) => r.hitR3Date !== null).length;
  const confCount = preRows.filter((r) => r.hasGoldenConfluence).length;
  const top = [...preRows].sort((a, b) => b.currentRetPct - a.currentRetPct)[0] || null;

  return {
    monthKey: mk, label: monthLabel(mk), sourceMonthKey: prevMk, sourceMonthLabel: monthLabel(prevMk),
    archived: isArchived, generatedAt: new Date().toISOString(), dataAsOf: latestDate,
    tradingDates, calendarColumns, sectorStats, approaching,
    summary: {
      totalTracked: preRows.length,
      touchCount: preRows.filter((r) => r.triggerType === "touch").length,
      crossCount: preRows.filter((r) => r.triggerType === "cross").length,
      s4SpringBonusCount: preRows.filter((r) => r.reclaimedAfterS4).length,
      confluenceCount: confCount,
      greenCount,
      trapCount: preRows.filter((r) => r.traps.length > 0).length,
      approachingCount: approaching.length,
      holdingS3, holdingPct: preRows.length ? round2((holdingS3 / preRows.length) * 100) : 0,
      winRatePct: preRows.length ? round2((winCount / preRows.length) * 100) : 0,
      hitR3Count, avgRetPct: avgRet,
      topPerformer: top ? { symbol: top.symbol, retPct: top.currentRetPct } : null,
    },
    rows: byReady,
  };
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length); let idx = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (idx < items.length) { const i = idx++; results[i] = await fn(items[i], i); }
  }));
  return results;
}

async function loadNseDeliveryForDates(dates) {
  const cache = fs.existsSync(NSE_DEL_CACHE_FILE)
    ? JSON.parse(fs.readFileSync(NSE_DEL_CACHE_FILE, "utf8"))
    : {};
  const missing = dates.filter((dt) => !cache[dt] || Object.keys(cache[dt]).length < 100);
  if (missing.length) {
    console.log(`Fetching Official NSE Bhavcopy Delivery % for ${missing.length} trading day(s)...`);
    await runPool(missing, 4, async (dt) => {
      const [y, m, d] = dt.split("-");
      const url = `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${d}${m}${y}.csv`;
      try {
        const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
        if (!res.ok) return; // holiday/not yet published — skip cleanly
        const txt = await res.text();
        const dayMap = {};
        for (const line of txt.split(/\r?\n/).slice(1)) {
          const p = line.split(",").map((s) => s.trim());
          if (p[1] === "EQ" && p[14] && p[14] !== "-") {
            const val = Number(p[14]);
            if (Number.isFinite(val)) dayMap[p[0]] = val;
          }
        }
        if (Object.keys(dayMap).length > 100) cache[dt] = dayMap;
      } catch {
        // leave uncached so next run retries
      }
    });
    fs.writeFileSync(NSE_DEL_CACHE_FILE, JSON.stringify(cache));
  }
  const covered = dates.filter((dt) => cache[dt] && Object.keys(cache[dt]).length > 100).length;
  console.log(`NSE Bhavcopy Delivery % cached: ${covered}/${dates.length} day(s).`);
  return cache;
}

async function main() {
  const rebuildArchive = process.argv.includes("--rebuild-archive");
  const universe = await fetchNifty500List();
  if (fs.existsSync(BSE500_EXTRA_FILE)) {
    const have = new Set(universe.map((s) => s.symbol));
    for (const s of JSON.parse(fs.readFileSync(BSE500_EXTRA_FILE, "utf8")) || []) {
      const sym = String(s).trim().toUpperCase();
      if (sym && !have.has(sym)) { have.add(sym); universe.push({ symbol: sym, companyName: sym, industry: "BSE 500 Extra" }); }
    }
  }
  const enrichMap = fs.existsSync(ENRICH_FILE) ? JSON.parse(fs.readFileSync(ENRICH_FILE, "utf8")) : {};
  const annualZones = fs.existsSync(ANNUAL_ZONES_FILE) ? JSON.parse(fs.readFileSync(ANNUAL_ZONES_FILE, "utf8")).zones || {} : {};

  console.log(`Fetching Nifty 50 benchmark + ${universe.length} stocks (1y daily OHLC)...`);
  const niftyBars = await fetchYahooDaily("^NSEI");
  const t0 = Date.now(); let done = 0;
  const records = await runPool(universe, 10, async (item) => {
    const bars = await fetchYahooDaily(`${item.symbol}.NS`);
    done++;
    if (done % 100 === 0 || done === universe.length) console.log(`  fetched ${done}/${universe.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    if (!bars || bars.length < 40) return null;
    return { ...item, bars };
  });

  const valid = records.filter(Boolean);
  // Patch any recent completed NSE trading day where Yahoo Finance returned null/lagged bars
  const maxYahooDate = valid.reduce((m, r) => (r.bars.at(-1)?.date > m ? r.bars.at(-1).date : m), "");
  const bhavDays = await fetchMissingBhavcopyDays(maxYahooDate, 7);
  const monthSet = new Set();
  for (const r of valid) for (const b of r.bars) monthSet.add(b.date.slice(0, 7));
  for (const d of bhavDays) monthSet.add(d.date.slice(0, 7));
  const sortedMonths = Array.from(monthSet).sort();
  const activeMonth = sortedMonths.at(-1);
  const targetMonths = sortedMonths.slice(-2);

  // Fetch Official Free NSE Bhavcopy Delivery % for all trading dates in target months
  const targetDates = new Set();
  for (const r of valid) {
    for (const b of r.bars) {
      if (targetMonths.includes(b.date.slice(0, 7))) targetDates.add(b.date);
    }
  }
  const nseDelByDate = await loadNseDeliveryForDates(Array.from(targetDates).sort());
  if (bhavDays.length) {
    const added = patchDailyRecordsWithBhavcopy(valid, bhavDays, nseDelByDate);
    console.log(`NSE Bhavcopy gap-fill appended ${added} bar(s) for: ${bhavDays.map((d) => d.date).join(", ")}`);
  }

  // Track newly triggered stocks
  const prevActivePath = path.join(ARCHIVE_DIR, `${activeMonth}.json`);
  const prevSymbols = new Set();
  if (fs.existsSync(prevActivePath)) {
    const old = JSON.parse(fs.readFileSync(prevActivePath, "utf8"));
    for (const r of old.rows || []) prevSymbols.add(r.symbol);
  }

  for (const mk of targetMonths) {
    const isArchived = mk !== activeMonth;
    const outPath = path.join(ARCHIVE_DIR, `${mk}.json`);
    if (isArchived && fs.existsSync(outPath) && !rebuildArchive) {
      console.log(`Archive preserved: ${mk}.json`);
      continue;
    }
    const snap = buildMonthlySnapshot(mk, valid, niftyBars || [], enrichMap, nseDelByDate, annualZones, isArchived);
    if (!snap) continue;
    snap.newTriggers = isArchived ? [] : snap.rows.filter((r) => !prevSymbols.has(r.symbol)).slice(0, 25).map((r) => r.symbol);
    fs.writeFileSync(outPath, JSON.stringify(snap, null, 2));
    console.log(`Saved ${mk} (${isArchived ? "ARCHIVE" : "LIVE"}): ${snap.summary.totalTracked} S3 stocks | ${snap.summary.greenCount} GREEN | ${snap.summary.confluenceCount} Golden Confluence | ${snap.summary.approachingCount} approaching S3`);
  }

  const archiveFiles = fs.readdirSync(ARCHIVE_DIR).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort().reverse();
  const months = {}, manifest = [];
  for (const f of archiveFiles) {
    const snap = JSON.parse(fs.readFileSync(path.join(ARCHIVE_DIR, f), "utf8"));
    if (snap.monthKey !== activeMonth && !snap.archived) {
      snap.archived = true; fs.writeFileSync(path.join(ARCHIVE_DIR, f), JSON.stringify(snap, null, 2));
    }
    months[snap.monthKey] = snap;
    manifest.push({ monthKey: snap.monthKey, label: snap.label, archived: snap.archived, dataAsOf: snap.dataAsOf, ...snap.summary });
  }

  const activeSnap = months[activeMonth];
  const delCovered = activeSnap ? activeSnap.rows.filter((r) => r.triggerDelPct != null).length : 0;
  const bundle = {
    activeMonth, generatedAt: new Date().toISOString(),
    universeTotal: universe.length, universeValid: valid.length,
    enrichedCount: delCovered,
    deliverySource: "Official NSE Bhavcopy",
    universeSource: "Official NSE Nifty 500 CSV + Yahoo Finance (.NS) Daily OHLC + Official NSE Bhavcopy Delivery %",
    annualLink: "../camarilla-annual-screener/index.html",
    manifest, months,
  };
  fs.writeFileSync(path.join(DATA_DIR, "manifest.json"), JSON.stringify({ activeMonth, generatedAt: bundle.generatedAt, universeTotal: universe.length, universeValid: valid.length, enrichedCount: bundle.enrichedCount, deliverySource: bundle.deliverySource, manifest }, null, 2));
  fs.writeFileSync(path.join(DATA_DIR, "dashboard_data.js"), `window.CAMARILLA_DATA = ${JSON.stringify(bundle)};\n`);
  console.log(`Bundle ready: data/dashboard_data.js (${manifest.length} month(s), ${delCovered}/${activeSnap?.rows.length || 0} active S3 stocks with Official NSE Delivery %).`);
}

main().catch((e) => { console.error("FATAL:", e); process.exit(1); });
