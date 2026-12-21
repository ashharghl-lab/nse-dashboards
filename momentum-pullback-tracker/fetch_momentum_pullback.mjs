import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchMissingBhavcopyDays, patchDailyRecordsWithBhavcopy } from "../nse_bhavcopy_patch.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(__dirname, "data");
const UNIVERSE_FILE = path.join(ROOT, "multibagger-camarilla-dashboard", "data", "universe.json");
const FUND_CACHE_FILE = path.join(ROOT, "multibagger-camarilla-dashboard", "data", "fundamentals_cache.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36";
const r2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchYahooDaily(ticker, range = "4y", retries = 2) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=1d`;
  for (let a = 0; a <= retries; a++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) });
      if (res.status === 429) { await sleep(1000 * (a + 1)); continue; }
      if (!res.ok) return null;
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result?.timestamp?.length) return null;
      const ts = result.timestamp;
      const q = result.indicators?.quote?.[0] || {};
      const adj = result.indicators?.adjclose?.[0]?.adjclose || null;
      const byDate = new Map();
      for (let i = 0; i < ts.length; i++) {
        const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i];
        const ac = adj?.[i];
        if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(h) || !Number.isFinite(l)) continue;
        const ratio = Number.isFinite(ac) && ac > 0 ? ac / c : 1;
        const ist = new Date((ts[i] + 5.5 * 3600) * 1000);
        const dt = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
        byDate.set(dt, {
          date: dt,
          o: Number(((o ?? c) * ratio).toFixed(2)),
          h: Number((h * ratio).toFixed(2)),
          l: Number((l * ratio).toFixed(2)),
          c: Number((c * ratio).toFixed(2)),
          rawC: Number(c.toFixed(2)),
          vol: Math.round(Number(v ?? 0)),
        });
      }
      return Array.from(byDate.values()).sort((x, y) => x.date.localeCompare(y.date));
    } catch {
      if (a === retries) return null;
      await sleep(500 * (a + 1));
    }
  }
  return null;
}

function sma(arr, n) {
  if (arr.length < n) return null;
  let s = 0;
  for (let i = arr.length - n; i < arr.length; i++) s += arr[i];
  return s / n;
}
function ema(arr, n) {
  if (arr.length < n) return null;
  const k = 2 / (n + 1);
  let prev = arr.slice(0, n).reduce((a, b) => a + b, 0) / n;
  for (let i = n; i < arr.length; i++) prev = arr[i] * k + prev * (1 - k);
  return prev;
}
function std(arr, n) {
  if (arr.length < n) return null;
  const sl = arr.slice(-n);
  const mu = sl.reduce((a, b) => a + b, 0) / sl.length;
  return Math.sqrt(sl.reduce((a, b) => a + (b - mu) ** 2, 0) / (sl.length - 1));
}
function calcRSI(closes, period = 14) {
  if (closes.length < period + 2) return null;
  let g = 0, l = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) g += d; else l -= d;
  }
  let ag = g / period, al = l / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  return al === 0 ? 100 : r2(100 - 100 / (1 + ag / al));
}
function calcPivots(h, l, c) {
  const rng = h - l;
  if (rng <= 0 || c <= 0) return null;
  return { s4: r2(c - rng * 0.55), s3: r2(c - rng * 0.275), p: r2((h + l + c) / 3), r3: r2(c + rng * 0.275), r4: r2(c + rng * 0.55) };
}

function retLookback(closes, barsBack) {
  if (closes.length <= barsBack) return null;
  const prev = closes.at(-1 - barsBack);
  return prev > 0 ? r2(((closes.at(-1) / prev) - 1) * 100) : null;
}

async function runPool(items, concurrency, fn) {
  const out = new Array(items.length); let idx = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (idx < items.length) { const i = idx++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

function analyzeStock(rec, fundMap) {
  const bars = rec.bars;
  if (!bars || bars.length < 126) return null; // >= ~6 months listing history

  const latest = bars.at(-1);
  const prev = bars.at(-2);
  const closes = bars.map((b) => b.c);
  const adtvCr = r2(bars.slice(-30).reduce((a, b) => a + b.rawC * b.vol, 0) / Math.min(30, bars.length) / 1e7);
  if (adtvCr == null || adtvCr < 2) return null; // liquidity floor ₹2 Cr/day

  const ret1m = retLookback(closes, 21);
  const ret3m = retLookback(closes, 63);
  const ret6m = retLookback(closes, 126);
  const ret1y = retLookback(closes, 252);
  const ret2y = retLookback(closes, 504);
  const ret3y = retLookback(closes, 756);

  // Listing horizon tags & qualification: "good momentum in past 3 years or less"
  const horizons = [];
  if (ret3y != null && ret3y >= 80) horizons.push("3Y");
  if (ret2y != null && ret2y >= 55) horizons.push("2Y");
  if (ret1y != null && ret1y >= 35) horizons.push("1Y");
  if (ret6m != null && ret6m >= 25) horizons.push("6M");
  if (horizons.length === 0) return null; // not a strong momentum leader!

  // Primary horizon label (longest qualified window or shortest if newer listing)
  const primaryHorizon = horizons.includes("3Y") ? "3Y Leader" : horizons.includes("2Y") ? "2Y Leader" : horizons.includes("1Y") ? "1Y Leader" : "6M Rocket";

  // Monthly OHLC grouping for Annual & Monthly Camarilla + positive-month consistency
  const byMonth = new Map();
  for (const b of bars) {
    const mk = b.date.slice(0, 7);
    if (!byMonth.has(mk)) byMonth.set(mk, []);
    byMonth.get(mk).push(b);
  }
  const mKeys = Array.from(byMonth.keys()).sort();
  const mBars = mKeys.map((mk) => {
    const a = byMonth.get(mk);
    return { mk, yr: mk.slice(0, 4), h: Math.max(...a.map((x) => x.h)), l: Math.min(...a.map((x) => x.l)), c: a.at(-1).c };
  });

  // Positive months ratio (trailing 12 completed/active months)
  const tailM = mBars.slice(-13);
  let posM = 0, totM = 0;
  for (let i = 1; i < tailM.length; i++) {
    totM++;
    if (tailM[i].c > tailM[i - 1].c) posM++;
  }
  const consistencyPct = totM > 0 ? r2((posM / totM) * 100) : 50;

  // Volatility (1Y annualized)
  const dRets = [];
  for (let i = 1; i < closes.length; i++) dRets.push(closes[i] / closes[i - 1] - 1);
  const vol1y = dRets.length >= 126 ? r2(std(dRets, Math.min(252, dRets.length)) * Math.sqrt(252) * 100) : null;

  // Momentum Score (0-100): rewards strong multi-window gains + volatility-adjusted efficiency + consistency
  const w3 = ret3y != null ? clamp((ret3y / 250) * 30, 0, 30) : 0;
  const w2 = ret2y != null ? clamp((ret2y / 160) * 24, 0, 24) : 0;
  const w1 = ret1y != null ? clamp((ret1y / 100) * 22, 0, 22) : 0;
  const w6 = ret6m != null ? clamp((ret6m / 60) * 16, 0, 16) : 0;
  const availMax = (ret3y != null ? 30 : 0) + (ret2y != null ? 24 : 0) + (ret1y != null ? 22 : 0) + (ret6m != null ? 16 : 0);
  const normRetPts = availMax > 0 ? ((w3 + w2 + w1 + w6) / availMax) * 70 : 0;
  const consPts = (consistencyPct / 100) * 15;
  const sharpeLike = ret1y != null && vol1y ? clamp(((ret1y / vol1y) / 2.5) * 15, 0, 15) : 7;
  const momScore = r2(clamp(normRetPts + consPts + sharpeLike, 0, 100));

  // Technicals & Pullback Levels
  const ema20 = r2(ema(closes, 20));
  const sma50 = r2(sma(closes, 50));
  const sma100 = r2(sma(closes, 100));
  const sma200 = r2(sma(closes, 200));
  const sma200Prev = closes.length >= 220 ? sma(closes.slice(0, -20), 200) : null;
  const s200Rising = sma200 != null && sma200Prev != null ? sma200 >= sma200Prev : null;
  const above200 = sma200 != null ? latest.c >= sma200 : null;
  const above50 = sma50 != null ? latest.c >= sma50 : null;
  const rsi = calcRSI(closes, 14);
  const hi52 = r2(Math.max(...bars.slice(-Math.min(252, bars.length)).map((b) => b.h)));
  const hi3y = r2(Math.max(...bars.slice(-Math.min(756, bars.length)).map((b) => b.h)));
  const dd52h = r2(((latest.c / hi52) - 1) * 100);
  const dd3y = r2(((latest.c / hi3y) - 1) * 100);
  const dist50 = sma50 ? r2(((latest.c / sma50) - 1) * 100) : null;
  const dist100 = sma100 ? r2(((latest.c / sma100) - 1) * 100) : null;
  const dist200 = sma200 ? r2(((latest.c / sma200) - 1) * 100) : null;
  const trail25Stop = r2(hi52 * 0.75);

  // Camarilla Monthly & Annual Pivots
  const curYr = latest.date.slice(0, 4), prevYr = String(Number(curYr) - 1);
  const curMk = latest.date.slice(0, 7);
  const [yy, mm] = curMk.split("-").map(Number);
  const pd = new Date(Date.UTC(yy, mm - 2, 1));
  const prevMk = `${pd.getUTCFullYear()}-${String(pd.getUTCMonth() + 1).padStart(2, "0")}`;

  const prevYM = mBars.filter((m) => m.yr === prevYr);
  const annLv = prevYM.length >= 10 ? calcPivots(Math.max(...prevYM.map((m) => m.h)), Math.min(...prevYM.map((m) => m.l)), prevYM.at(-1).c) : null;
  const prevMB = byMonth.get(prevMk) || [];
  const monLv = prevMB.length >= 10 ? calcPivots(Math.max(...prevMB.map((b) => b.h)), Math.min(...prevMB.map((b) => b.l)), prevMB.at(-1).c) : null;

  const distMonS3 = monLv ? r2(((latest.c / monLv.s3) - 1) * 100) : null;
  const distAnnS3 = annLv ? r2(((latest.c / annLv.s3) - 1) * 100) : null;

  // Support kisses & reversal confirmation
  const near50 = dist50 != null && dist50 >= -3.5 && dist50 <= 3.5;
  const near100 = dist100 != null && dist100 >= -3.5 && dist100 <= 3.5;
  const near200 = dist200 != null && dist200 >= -4.0 && dist200 <= 5.0;
  const nearMonS3 = distMonS3 != null && distMonS3 >= -2.5 && distMonS3 <= 4.0;
  const nearAnnS3 = distAnnS3 != null && distAnnS3 >= -3.0 && distAnnS3 <= 5.0;

  const supports = [];
  if (near50) supports.push("50 DMA");
  if (near100) supports.push("100 DMA");
  if (near200) supports.push("200 DMA");
  if (nearMonS3) supports.push("Mon S3");
  if (nearAnnS3) supports.push("Ann S3");

  const greenCandle = latest.c >= latest.o;
  const brokePrevHigh = prev ? latest.c > prev.h : false;
  const wickBounce = latest.h > latest.l ? (latest.c - latest.l) / (latest.h - latest.l) >= 0.6 : false;
  const reversed = greenCandle && (brokePrevHigh || wickBounce || (prev && latest.c > prev.c));
  const rsiReset = rsi != null && rsi >= 33 && rsi <= 58;
  const inPullback = dd52h != null && dd52h <= -7 && dd52h >= -35;
  const deepPullback = dd52h != null && dd52h < -35;

  // Pullback Entry Classification & Concrete Entry Plan
  let stage = "EXTENDED";
  let stageLabel = "Extended (Wait)";
  let entryScore = 30;
  let actionPlan = "";
  let triggerLevel = ema20 ?? sma50 ?? latest.c;

  if (above200 === false && s200Rising === false && deepPullback) {
    stage = "BROKEN"; stageLabel = "Broken Trend"; entryScore = 10;
    actionPlan = `Avoid fresh buy — below falling 200 DMA (₹${sma200}). Re-evaluate only if price reclaims ₹${sma200}.`;
    triggerLevel = sma200;
  } else if (inPullback && supports.length >= 2 && (above200 !== false) && reversed && rsiReset) {
    stage = "PRIME_ENTRY"; stageLabel = "Prime Pullback Entry"; entryScore = 95;
    actionPlan = `Enter 50% now near ${supports.join(" + ")} (${dd52h}% off 52W high, RSI ${rsi}, reversal candle). Add 50% on close > ₹${ema20 ?? prev.h}. Stop: close < ₹${sma200 ?? trail25Stop}.`;
    triggerLevel = latest.c;
  } else if (inPullback && supports.length >= 1 && (above200 !== false) && (rsiReset || reversed)) {
    stage = "BUY_ZONE"; stageLabel = "Pullback Buy Zone"; entryScore = 82;
    actionPlan = `Staggered buy zone at ${supports.join(" / ")} (${dd52h}% off high). ${reversed ? "Bounce confirmed — start 30–50%." : `Watch for green close > ₹${r2(prev.h)}.`} Stop: close < ₹${sma200 ?? trail25Stop}.`;
    triggerLevel = prev.h;
  } else if (inPullback && (above200 !== false || s200Rising)) {
    stage = "WATCH_WAIT"; stageLabel = "Pulling Back — Wait"; entryScore = 62;
    const nextSup = [sma50, sma100, sma200, monLv?.s3].filter((v) => v != null && v <= latest.c).sort((a, b) => b - a)[0];
    actionPlan = nextSup
      ? `In pullback (${dd52h}%) but no bounce yet. Wait for test of ₹${r2(nextSup)} or daily close > ₹${r2(prev.h)}.`
      : `In pullback (${dd52h}%). Wait for green close > ₹${r2(prev.h)} & RSI stabilizing.`;
    triggerLevel = nextSup ?? prev.h;
  } else if (above200 === false) {
    stage = "WATCH_WAIT"; stageLabel = "Below 200 DMA (Wait)"; entryScore = 38;
    actionPlan = `Trading below 200 DMA (₹${sma200}). Wait for reclaim above ₹${sma200} before entering.`;
    triggerLevel = sma200;
  } else {
    stage = "EXTENDED"; stageLabel = "Near Highs (Don't Chase)"; entryScore = 44;
    const idealZone = [monLv?.s3, sma50, ema20].filter((v) => v != null && v < latest.c).sort((a, b) => b - a)[0];
    actionPlan = `Strong momentum near highs (${dd52h}%). Don't chase — wait for dip toward ₹${idealZone ? r2(idealZone) : r2(latest.c * 0.9)}.`;
    triggerLevel = idealZone ?? r2(latest.c * 0.9);
  }

  // Refine entryScore
  if (stage === "PRIME_ENTRY" || stage === "BUY_ZONE") {
    if (s200Rising) entryScore += 2;
    if (dd52h <= -12 && dd52h >= -24) entryScore += 3;
    if (reversed) entryScore += 2;
  }
  entryScore = r2(clamp(entryScore, 0, 100));

  const f = fundMap[rec.symbol] || null;
  const spark = bars.slice(-90).map((b) => r2(b.c));

  return {
    symbol: rec.symbol,
    companyName: rec.companyName,
    industry: rec.industry,
    tier: rec.tier,
    latestDate: latest.date,
    price: r2(latest.c),
    dayChgPct: prev?.c > 0 ? r2(((latest.c / prev.c) - 1) * 100) : null,
    adtvCr,
    horizons,
    primaryHorizon,
    barsCount: bars.length,
    ret1m, ret3m, ret6m, ret1y, ret2y, ret3y,
    consistencyPct, vol1y, rsi,
    momScore, entryScore,
    hi52, dd52h, hi3y, dd3y,
    ema20, sma50, sma100, sma200, above200, above50, s200Rising,
    dist50, dist100, dist200, distMonS3, distAnnS3,
    monS3: monLv?.s3 ?? null, monP: monLv?.p ?? null, annS3: annLv?.s3 ?? null, annS4: annLv?.s4 ?? null,
    trail25Stop,
    supports, reversed, rsiReset,
    stage, stageLabel, actionPlan, triggerLevel: r2(triggerLevel),
    mcapCr: f?.mcapCr ?? null,
    roce: f?.roce ?? null,
    roe: f?.roe ?? null,
    pat3y: f?.pat3y ?? null,
    spark,
  };
}

async function main() {
  const universe = JSON.parse(fs.readFileSync(UNIVERSE_FILE, "utf8")).stocks;
  const fundMap = fs.existsSync(FUND_CACHE_FILE) ? JSON.parse(fs.readFileSync(FUND_CACHE_FILE, "utf8")) : {};
  console.log(`1) Fetching 4Y daily OHLCV for ${universe.length} NSE stocks...`);
  const t0 = Date.now();
  const niftyBars = await fetchYahooDaily("^NSEI", "4y");
  let done = 0;
  const raw = await runPool(universe, 10, async (item) => {
    const bars = await fetchYahooDaily(`${item.symbol}.NS`, "4y");
    done++;
    if (done % 150 === 0 || done === universe.length) console.log(`   fetched ${done}/${universe.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    if (!bars || bars.length < 126) return null;
    return { ...item, bars };
  });

  const valid = raw.filter(Boolean);
  const maxYahooDate = valid.reduce((m, r) => (r.bars.at(-1)?.date > m ? r.bars.at(-1).date : m), "");
  const bhavDays = await fetchMissingBhavcopyDays(maxYahooDate, 7);
  if (bhavDays.length) {
    const added = patchDailyRecordsWithBhavcopy(valid, bhavDays);
    console.log(`   NSE Bhavcopy gap-fill appended ${added} bar(s) for: ${bhavDays.map((d) => d.date).join(", ")}`);
  }

  const stocks = valid.map((r) => analyzeStock(r, fundMap)).filter(Boolean);
  stocks.sort((a, b) => b.momScore - a.momScore);

  const latestDate = stocks.map((s) => s.latestDate).sort().at(-1) || new Date().toISOString().slice(0, 10);
  const cb = (fn) => stocks.filter(fn).length;
  const counts = {
    scanned: valid.length,
    totalLeaders: stocks.length,
    primeEntry: cb((s) => s.stage === "PRIME_ENTRY"),
    buyZone: cb((s) => s.stage === "BUY_ZONE"),
    watchWait: cb((s) => s.stage === "WATCH_WAIT"),
    extended: cb((s) => s.stage === "EXTENDED"),
    broken: cb((s) => s.stage === "BROKEN"),
    h3y: cb((s) => s.horizons.includes("3Y")),
    h2y: cb((s) => s.horizons.includes("2Y")),
    h1y: cb((s) => s.horizons.includes("1Y")),
    h6m: cb((s) => s.horizons.includes("6M")),
  };

  const bundle = {
    generatedAt: new Date().toISOString(),
    dataAsOf: latestDate,
    niftyPrice: niftyBars?.length ? r2(niftyBars.at(-1).c) : null,
    rules: "3Y ≥ +80% · 2Y ≥ +55% · 1Y ≥ +35% · 6M ≥ +25% · ADTV ≥ ₹2 Cr/day",
    counts,
    stocks,
  };

  fs.writeFileSync(path.join(DATA_DIR, "manifest.json"), JSON.stringify({ generatedAt: bundle.generatedAt, dataAsOf: latestDate, counts }, null, 2));
  fs.writeFileSync(path.join(DATA_DIR, "momentum_data.js"), `window.MOMENTUM_DATA = ${JSON.stringify(bundle)};\n`);
  console.log(`\nDONE! As of ${latestDate} | Scanned ${counts.scanned} -> ${counts.totalLeaders} momentum leaders`);
  console.log(`Entries: PRIME=${counts.primeEntry} | BUY_ZONE=${counts.buyZone} | WAIT=${counts.watchWait} | EXT=${counts.extended} | BROKEN=${counts.broken}`);
}

main().catch((e) => { console.error("FATAL:", e); process.exit(1); });
