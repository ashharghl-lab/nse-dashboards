import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchMissingBhavcopyDays, patchDailyRecordsWithBhavcopy } from "../nse_bhavcopy_patch.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(__dirname, "data");
const DEL_CACHE_FILE = path.join(DATA_DIR, "delivery_cache.json");
const UNIVERSE_FILE = path.join(ROOT, "multibagger-camarilla-dashboard", "data", "universe.json");
const FUND_CACHE_FILE = path.join(ROOT, "multibagger-camarilla-dashboard", "data", "fundamentals_cache.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36";
const r2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchYahooDaily(ticker, range = "2y", retries = 2) {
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

async function loadRecentDelivery(tradingDates) {
  const cache = fs.existsSync(DEL_CACHE_FILE) ? JSON.parse(fs.readFileSync(DEL_CACHE_FILE, "utf8")) : {};
  // Seed from Monthly dashboard's existing Bhavcopy delivery cache (read-only!) to save fetches
  const monthlyDelPath = path.join(ROOT, "camarilla-s3-screener", "data", "cache", "nse_delivery_cache.json");
  if (fs.existsSync(monthlyDelPath)) {
    try {
      const mCache = JSON.parse(fs.readFileSync(monthlyDelPath, "utf8"));
      for (const dt of tradingDates) {
        if (!cache[dt] && mCache[dt] && Object.keys(mCache[dt]).length > 100) cache[dt] = mCache[dt];
      }
    } catch {}
  }
  const missing = tradingDates.filter((dt) => !cache[dt] || Object.keys(cache[dt]).length < 100);
  if (missing.length) {
    console.log(`   Fetching Official NSE Bhavcopy Delivery % for ${missing.length} day(s)...`);
    await runPool(missing, 4, async (dt) => {
      const [y, m, d] = dt.split("-");
      const url = `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${d}${m}${y}.csv`;
      try {
        const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
        if (!res.ok) return;
        const txt = await res.text();
        const dm = {};
        for (const line of txt.split(/\r?\n/).slice(1)) {
          const p = line.split(",").map((s) => s.trim());
          if ((p[1] === "EQ" || p[1] === "BE") && p[14] && p[14] !== "-") {
            const val = Number(p[14]);
            if (Number.isFinite(val) && (p[1] === "EQ" || dm[p[0]] == null)) dm[p[0]] = val;
          }
        }
        if (Object.keys(dm).length > 500) cache[dt] = dm;
      } catch {}
    });
  }
  // Keep only last 40 days to keep cache compact
  const keep = Object.keys(cache).sort().slice(-40);
  const pruned = {};
  for (const k of keep) pruned[k] = cache[k];
  fs.writeFileSync(DEL_CACHE_FILE, JSON.stringify(pruned));
  return pruned;
}

const sma = (arr, n) => (arr.length < n ? null : arr.slice(-n).reduce((a, b) => a + b, 0) / n);
const avgVol = (bars, end, n) => {
  if (end + 1 < n) return null;
  let s = 0; for (let i = end - n + 1; i <= end; i++) s += bars[i].vol;
  return s / n;
};
const maxH = (bars, end, n) => { let m = -Infinity; for (let i = Math.max(0, end - n + 1); i <= end; i++) if (bars[i].h > m) m = bars[i].h; return m; };
const minL = (bars, end, n) => { let m = Infinity; for (let i = Math.max(0, end - n + 1); i <= end; i++) if (bars[i].l < m) m = bars[i].l; return m; };

async function runPool(items, concurrency, fn) {
  const out = new Array(items.length); let idx = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (idx < items.length) { const i = idx++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

function getDelStats(sym, dt, delCache, sortedDelDates) {
  const delNow = delCache[dt]?.[sym] ?? null;
  const priorDates = sortedDelDates.filter((x) => x < dt).slice(-15);
  const priorVals = priorDates.map((x) => delCache[x]?.[sym]).filter((v) => Number.isFinite(v));
  const avgDel = priorVals.length >= 5 ? r2(priorVals.reduce((a, b) => a + b, 0) / priorVals.length) : null;
  const delRatio = delNow != null && avgDel && avgDel > 0 ? r2(delNow / avgDel) : null;
  return { delNow: delNow != null ? r2(delNow) : null, avgDel, delRatio, isAccum: Boolean((delRatio != null && delRatio >= 1.35) || (delNow != null && delNow >= 55)) };
}

function analyzeStock(rec, delCache, sortedDelDates, fundMap) {
  const bars = rec.bars;
  if (!bars || bars.length < 255) return null;
  const lastIdx = bars.length - 1;
  const latest = bars[lastIdx];
  const adtvCr = r2(bars.slice(-30).reduce((a, b) => a + b.rawC * b.vol, 0) / 30 / 1e7);
  if (adtvCr == null || adtvCr < 2) return null; // liquidity floor

  const closes = bars.map((b) => b.c);
  const s50 = sma(closes, 50);
  const s200 = sma(closes, 200);
  const s200Prev = sma(closes.slice(0, -20), 200);
  const above200 = s200 != null && latest.c >= s200;
  const upNow = Boolean(s50 && s200 && s200Prev && latest.c > s50 && s50 > s200 && s200 >= s200Prev);

  const hi52 = maxH(bars, lastIdx, 252);
  const dd52h = r2(((latest.c / hi52) - 1) * 100);
  const hi20Prev = maxH(bars, lastIdx - 1, 20);
  const lo20Prev = minL(bars, lastIdx - 1, 20);
  const rng20Pct = r2(((hi20Prev - lo20Prev) / latest.c) * 100);
  const av10 = avgVol(bars, lastIdx - 1, 10);
  const av20 = avgVol(bars, lastIdx - 1, 20);
  const av50 = avgVol(bars, lastIdx - 1, 50);
  const volContract = av10 && av50 ? r2(av10 / av50) : null;
  const latestRelVol = av20 ? r2(latest.vol / av20) : null;
  const latestDel = getDelStats(rec.symbol, latest.date, delCache, sortedDelDates);
  const f = fundMap[rec.symbol] || null;

  // Scan the LAST 60 trading days for exact backtested breakout signals (VCP_BO, POCKET_PIVOT, BO_52WH)
  const startScan = Math.max(253, bars.length - 60);
  const signals = [];
  let lastVcp = -99, lastPkt = -99, lastBo = -99;

  for (let i = startScan; i < bars.length; i++) {
    const b = bars[i], pc = bars[i - 1].c;
    const cArr = closes.slice(0, i + 1);
    const iS50 = sma(cArr, 50), iS200 = sma(cArr, 200), iS200P = sma(cArr.slice(0, -20), 200);
    if (!iS50 || !iS200 || !iS200P) continue;
    const iUp = b.c > iS50 && iS50 > iS200 && iS200 >= iS200P;
    if (!iUp) continue;
    const iAv20 = avgVol(bars, i - 1, 20);
    const iAv10 = avgVol(bars, i - 1, 10);
    const iAv50 = avgVol(bars, i - 1, 50);
    if (!iAv20 || iAv20 <= 0) continue;
    const relVol = b.vol / iAv20;
    const hi252P = maxH(bars, i - 1, 252);
    const hi20P = maxH(bars, i - 1, 20);
    const lo20P = minL(bars, i - 1, 20);
    const hi10P = maxH(bars, i - 1, 10);
    const rng20 = ((hi20P - lo20P) / pc) * 100;
    const vCon = iAv50 > 0 ? iAv10 / iAv50 < 0.90 : true;

    const record = (type, label, extra) => {
      let pk = b.c, tr = b.c;
      for (let k = i; k < bars.length; k++) {
        if (bars[k].h > pk) pk = bars[k].h;
        if (bars[k].l < tr) tr = bars[k].l;
      }
      const retPct = r2(((latest.c / b.c) - 1) * 100);
      const peakPct = r2(((pk / b.c) - 1) * 100);
      const maxDD = r2(((tr / b.c) - 1) * 100);
      const daysAgo = bars.length - 1 - i;
      const trigDel = getDelStats(rec.symbol, b.date, delCache, sortedDelDates);
      const trail25 = r2(pk * 0.75);
      signals.push({
        type, label, date: b.date, daysAgo,
        entryPrice: r2(b.c),
        retPct, peakPct, maxDD,
        relVol: r2(relVol),
        baseRange20Pct: r2(rng20),
        trigDelPct: trigDel.delNow,
        trigDelRatio: trigDel.delRatio,
        delAccum: trigDel.isAccum,
        trail25,
        status: latest.c < trail25 ? "Stopped (-25%)" : !above200 ? "< 200 DMA" : daysAgo <= 10 ? "Fresh Signal" : "Active Trend",
        ...extra,
      });
    };

    if (rng20 <= 14 && b.c >= hi252P * 0.85 && b.c > hi20P && relVol >= 1.5 && vCon && i - lastVcp > 15) {
      record("VCP_BO", "VCP Tight-Base BO", { pivotBreak: r2(hi20P) }); lastVcp = i;
    }
    if (rng20 <= 12 && b.c > hi10P && relVol >= 1.8 && i - lastPkt > 15) {
      record("POCKET_PIVOT", "Pocket Pivot", { pivotBreak: r2(hi10P) }); lastPkt = i;
    }
    if (b.c > hi252P && relVol >= 1.5 && i - lastBo > 15) {
      record("BO_52WH", "52WH Breakout", { pivotBreak: r2(hi252P) }); lastBo = i;
    }
  }

  // Pick the most recent signal (prefer VCP_BO > POCKET_PIVOT > BO_52WH on same day)
  const prio = { VCP_BO: 3, POCKET_PIVOT: 2, BO_52WH: 1 };
  signals.sort((a, b) => b.date.localeCompare(a.date) || prio[b.type] - prio[a.type]);
  const latestSig = signals[0] || null;
  const sigTypes = Array.from(new Set(signals.map((x) => x.type)));

  // Pre-Breakout Coiling Watch (tightening RIGHT NOW, hasn't broken out in last 5 days!)
  const coiling = Boolean(
    upNow && rng20Pct != null && rng20Pct <= 13 && dd52h != null && dd52h >= -12 &&
    (volContract == null || volContract < 0.92) &&
    (!latestSig || latestSig.daysAgo > 5)
  );

  // Delivery-only stealth accumulation check (flat price, high delivery spike!)
  const dayChg = bars.length >= 2 ? r2(((latest.c / bars.at(-2).c) - 1) * 100) : 0;
  const stealthAccum = Boolean(
    above200 && latestDel.isAccum && Math.abs(dayChg) <= 4.5 && (latestRelVol != null && latestRelVol >= 1.2)
  );

  if (!latestSig && !coiling && !stealthAccum) return null;

  // Score (0-100)
  let score = 40;
  if (latestSig) {
    score += latestSig.type === "VCP_BO" ? 28 : latestSig.type === "POCKET_PIVOT" ? 26 : 22;
    if (latestSig.daysAgo <= 5) score += 10;
    else if (latestSig.daysAgo <= 12) score += 6;
    if (latestSig.delAccum) score += 8;
    if (latestSig.relVol >= 2.2) score += 5;
    if (sigTypes.length >= 2) score += 6;
    if (latestSig.retPct > 0 && latestSig.retPct <= 15) score += 4;
  } else if (coiling) {
    score = 62 + (rng20Pct <= 8 ? 10 : 5) + (latestDel.isAccum ? 10 : 0) + (dd52h >= -5 ? 6 : 2);
  } else if (stealthAccum) {
    score = 56 + (latestDel.delRatio >= 1.6 ? 12 : 6) + (latestRelVol >= 2 ? 8 : 3);
  }
  score = r2(clamp(score, 0, 100));

  const ret12m = bars.length >= 253 ? r2(((latest.c / closes.at(-253)) - 1) * 100) : null;
  const spark = bars.slice(-75).map((b) => r2(b.c));

  return {
    symbol: rec.symbol,
    companyName: rec.companyName,
    industry: rec.industry,
    tier: rec.tier,
    latestDate: latest.date,
    price: r2(latest.c),
    dayChgPct: dayChg,
    adtvCr,
    hi52: r2(hi52),
    dd52h,
    ret12m,
    sma50: r2(s50),
    sma200: r2(s200),
    above200,
    upNow,
    rng20Pct,
    pivotToWatch: r2(hi20Prev),
    volContract,
    latestRelVol,
    delNow: latestDel.delNow,
    delAvg: latestDel.avgDel,
    delRatio: latestDel.delRatio,
    delAccum: latestDel.isAccum,
    stealthAccum,
    coiling,
    sigTypes,
    latestSig,
    recentSignals: signals.slice(0, 4),
    trail25Stop: r2(hi52 * 0.75),
    score,
    mcapCr: f?.mcapCr ?? null,
    roce: f?.roce ?? null,
    pat3y: f?.pat3y ?? null,
    spark,
  };
}

async function main() {
  const universe = JSON.parse(fs.readFileSync(UNIVERSE_FILE, "utf8")).stocks;
  const fundMap = fs.existsSync(FUND_CACHE_FILE) ? JSON.parse(fs.readFileSync(FUND_CACHE_FILE, "utf8")) : {};
  console.log(`1) Fetching 2Y daily OHLCV for ${universe.length} NSE stocks...`);
  const t0 = Date.now();
  const niftyBars = await fetchYahooDaily("^NSEI", "2y");
  let done = 0;
  const raw = await runPool(universe, 10, async (item) => {
    const bars = await fetchYahooDaily(`${item.symbol}.NS`, "2y");
    done++;
    if (done % 150 === 0 || done === universe.length) console.log(`   fetched ${done}/${universe.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    if (!bars || bars.length < 255) return null;
    return { ...item, bars };
  });

  const valid = raw.filter(Boolean);
  const maxYahooDate = valid.reduce((m, r) => (r.bars.at(-1)?.date > m ? r.bars.at(-1).date : m), "");
  const bhavDays = await fetchMissingBhavcopyDays(maxYahooDate, 7);
  if (bhavDays.length) {
    const added = patchDailyRecordsWithBhavcopy(valid, bhavDays);
    console.log(`   NSE Bhavcopy gap-fill appended ${added} bar(s) for: ${bhavDays.map((d) => d.date).join(", ")}`);
  }

  // Collect last 30 unique trading dates for Official NSE Bhavcopy Delivery %
  const dtSet = new Set();
  for (const r of valid) for (const b of r.bars.slice(-30)) dtSet.add(b.date);
  const recentDates = Array.from(dtSet).sort().slice(-30);
  const delCache = await loadRecentDelivery(recentDates);
  const sortedDelDates = Object.keys(delCache).sort();
  console.log(`   Official NSE Delivery % cached: ${sortedDelDates.length} trading days`);

  const stocks = valid.map((r) => analyzeStock(r, delCache, sortedDelDates, fundMap)).filter(Boolean);
  stocks.sort((a, b) => (a.latestSig?.daysAgo ?? 99) - (b.latestSig?.daysAgo ?? 99) || b.score - a.score);

  const latestDate = stocks.map((s) => s.latestDate).sort().at(-1) || new Date().toISOString().slice(0, 10);
  const cb = (fn) => stocks.filter(fn).length;
  const counts = {
    scanned: valid.length,
    totalTracked: stocks.length,
    fresh10d: cb((s) => s.latestSig && s.latestSig.daysAgo <= 10),
    vcpCount: cb((s) => s.latestSig?.type === "VCP_BO"),
    pocketCount: cb((s) => s.latestSig?.type === "POCKET_PIVOT"),
    bo52Count: cb((s) => s.latestSig?.type === "BO_52WH"),
    coilingCount: cb((s) => s.coiling),
    accumCount: cb((s) => s.stealthAccum || s.latestSig?.delAccum),
    deliveryDays: sortedDelDates.length,
  };

  const bundle = {
    generatedAt: new Date().toISOString(),
    dataAsOf: latestDate,
    niftyPrice: niftyBars?.length ? r2(niftyBars.at(-1).c) : null,
    backtestSummary: {
      vcpTrail25: "23.5% pre / 21.8% post-tax · -17.6% DD",
      pocketPivot: "24.4% pre / 21.1% post-tax · -14.7% DD · 1.66 Calmar",
      bo52Ltcg: "24.2% pre / 22.8% post-tax · -26.1% DD",
      blendWithAnnS3: "24.1% pre / ~21.7% post-tax · 1.15 Sharpe · -16.9% DD",
    },
    counts,
    stocks,
  };

  fs.writeFileSync(path.join(DATA_DIR, "manifest.json"), JSON.stringify({ generatedAt: bundle.generatedAt, dataAsOf: latestDate, counts }, null, 2));
  fs.writeFileSync(path.join(DATA_DIR, "breakout_data.js"), `window.BREAKOUT_DATA = ${JSON.stringify(bundle)};\n`);
  console.log(`\nDONE! As of ${latestDate} | Scanned ${counts.scanned} -> ${counts.totalTracked} tracked`);
  console.log(`Fresh≤10d=${counts.fresh10d} | VCP=${counts.vcpCount} | Pocket=${counts.pocketCount} | 52WH=${counts.bo52Count} | Coiling=${counts.coilingCount} | SmartDeliv=${counts.accumCount}`);
}

main().catch((e) => { console.error("FATAL:", e); process.exit(1); });
