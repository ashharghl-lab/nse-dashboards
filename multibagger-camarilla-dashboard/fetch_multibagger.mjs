import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchMissingBhavcopyDays, patchDailyRecordsWithBhavcopy } from "../nse_bhavcopy_patch.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "data");
const FUND_CACHE_FILE = path.join(DATA_DIR, "fundamentals_cache.json");
const UNIVERSE_FILE = path.join(DATA_DIR, "universe.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

const NSE_CSVS = [
  { tier: "Midcap 150", url: "https://nsearchives.nseindia.com/content/indices/ind_niftymidcap150list.csv" },
  { tier: "Smallcap 250", url: "https://nsearchives.nseindia.com/content/indices/ind_niftysmallcap250list.csv" },
  { tier: "Microcap 250", url: "https://nsearchives.nseindia.com/content/indices/ind_niftymicrocap250_list.csv" },
  { tier: "Nifty 500", url: "https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv" },
];

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

function isLenderStock(industry = "", name = "") {
  const s = `${industry} ${name}`.toLowerCase();
  if (/insurance|amc|asset management|exchange|broker|wealth|rating|finserve|depository|clearing|capital market/i.test(s)) {
    return false;
  }
  return /\bbank\b|banking|nbfc|housing finance|microfinance|credit|lending|finvest|chola|bajaj finance|muthoot|manappuram|shriram finance|sundaram finance|lic housing|pnb housing|can fin|aptus|aadhar|home first|aavas|five-star|sb fc|sbfc|iifl finance|l&t finance|pfc|rec ltd|power finance|irfc|hudco|jio financial/i.test(s);
}

async function fetchUniverse() {
  const bySym = new Map();
  const n500Set = new Set();
  for (const src of NSE_CSVS) {
    try {
      const res = await fetch(src.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const txt = await res.text();
      const lines = txt.split(/\r?\n/).filter((l) => l.trim());
      const hdr = parseCsvLine(lines[0]);
      const iSym = hdr.findIndex((h) => /^symbol$/i.test(h));
      const iName = hdr.findIndex((h) => /company name/i.test(h));
      const iInd = hdr.findIndex((h) => /industry/i.test(h));
      let count = 0;
      for (let i = 1; i < lines.length; i++) {
        const c = parseCsvLine(lines[i]);
        const sym = (c[iSym] || "").trim().toUpperCase();
        if (!sym || sym.includes("DUMMY")) continue;
        count++;
        if (src.tier === "Nifty 500") {
          n500Set.add(sym);
          if (!bySym.has(sym)) {
            bySym.set(sym, { symbol: sym, companyName: c[iName] || sym, industry: c[iInd] || "Other", tier: "Largecap 100", inNifty500: true });
          }
          continue;
        }
        if (!bySym.has(sym)) {
          bySym.set(sym, { symbol: sym, companyName: c[iName] || sym, industry: c[iInd] || "Other", tier: src.tier, inNifty500: false });
        }
      }
      console.log(`  NSE ${src.tier}: ${count} rows`);
    } catch (e) {
      console.warn(`  NSE ${src.tier} failed: ${e.message}`);
    }
  }
  for (const sym of n500Set) if (bySym.has(sym)) bySym.get(sym).inNifty500 = true;

  if (bySym.size >= 400) {
    const list = Array.from(bySym.values());
    fs.writeFileSync(UNIVERSE_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), stocks: list }, null, 2));
    return list;
  }
  if (fs.existsSync(UNIVERSE_FILE)) {
    return JSON.parse(fs.readFileSync(UNIVERSE_FILE, "utf8")).stocks;
  }
  throw new Error("Could not load NSE universe.");
}

async function fetchYahooDaily(ticker, range = "2y", retries = 2) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=1d`;
  for (let a = 0; a <= retries; a++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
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
function std(arr, n) {
  if (arr.length < n) return null;
  const sl = arr.slice(-n);
  const mu = sl.reduce((a, b) => a + b, 0) / sl.length;
  const v = sl.reduce((a, b) => a + (b - mu) ** 2, 0) / (sl.length - 1);
  return Math.sqrt(v);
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

function calcPivots(prevH, prevL, prevC) {
  const range = prevH - prevL;
  if (range <= 0 || prevC <= 0) return null;
  return {
    s4: r2(prevC - range * 0.55),
    s3: r2(prevC - range * 0.275),
    p: r2((prevH + prevL + prevC) / 3),
    r3: r2(prevC + range * 0.275),
    r4: r2(prevC + range * 0.55),
    rangePct: r2((range / prevC) * 100),
    prevH: r2(prevH), prevL: r2(prevL), prevC: r2(prevC),
  };
}

function classifyZone(px, lv) {
  if (!lv) return "Unknown";
  if (px < lv.s4) return "Below S4";
  if (px < lv.s3) return "S4–S3";
  if (px < lv.p) return "S3–P";
  if (px < lv.r3) return "P–R3";
  if (px < lv.r4) return "R3–R4";
  return "Above R4";
}

function parseNum(s) {
  if (s == null) return null;
  const clean = String(s).replace(/[,₹%\s]/g, "");
  if (!clean || clean === "-") return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

async function fetchScreenerFundamentals(sym, preferStandalone = false) {
  const urls = preferStandalone
    ? [`https://www.screener.in/company/${encodeURIComponent(sym)}/`, `https://www.screener.in/company/${encodeURIComponent(sym)}/consolidated/`]
    : [`https://www.screener.in/company/${encodeURIComponent(sym)}/consolidated/`, `https://www.screener.in/company/${encodeURIComponent(sym)}/`];

  let html = "";
  let usedMode = "consolidated";
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
      if (res.status === 429) return { rateLimited: true };
      if (!res.ok) continue;
      const txt = await res.text();
      // Check if consolidated page actually has Market Cap & Profit rows (avoid empty consolidated)
      if (txt.includes('id="top-ratios"') && txt.includes('id="profit-loss"')) {
        const topCheck = txt.match(/<ul id="top-ratios">([\s\S]*?)<\/ul>/)?.[1] || "";
        const mcapCheck = topCheck.match(/Market Cap[\s\S]*?<span class="number">([^<]*)<\/span>/)?.[1]?.trim();
        const bvCheck = topCheck.match(/Book Value[\s\S]*?<span class="number">([^<]*)<\/span>/)?.[1]?.trim();
        html = txt;
        usedMode = url.includes("/consolidated/") ? "consolidated" : "standalone";
        if (mcapCheck && (bvCheck || preferStandalone || url === urls.at(-1))) break;
      }
    } catch { /* try next */ }
  }
  if (!html) return null;

  const top = html.match(/<ul id="top-ratios">([\s\S]*?)<\/ul>/)?.[1] || "";
  const ratioMap = {};
  for (const m of top.matchAll(/<span class="name">([\s\S]*?)<\/span>[\s\S]*?<span class="number">([^<]*)<\/span>/g)) {
    const k = m[1].replace(/\s+/g, " ").trim().toLowerCase();
    ratioMap[k] = parseNum(m[2]);
  }

  // Compounded tables
  const ranges = {};
  for (const m of html.matchAll(/<table class="ranges-table">([\s\S]*?)<\/table>/g)) {
    const title = (m[1].match(/<th[^>]*>([\s\S]*?)<\/th>/)?.[1] || "").replace(/<[^>]+>/g, "").trim().toLowerCase();
    const map = {};
    for (const row of m[1].matchAll(/<tr>\s*<td>([^<]+)<\/td>\s*<td>([^<]+)<\/td>/g)) {
      map[row[1].trim().replace(":", "").toLowerCase()] = parseNum(row[2]);
    }
    ranges[title] = map;
  }

  const secById = (id) => html.match(new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?<\\/section>`))?.[0] || "";
  const parseRow = (secHtml, regex, n = 6) => {
    const tbody = secHtml.match(/<tbody[\s\S]*?<\/tbody>/)?.[0] || secHtml;
    for (const tr of tbody.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
      const label = (tr[0].match(/class="text"[^>]*>([\s\S]*?)<\/td>/)?.[1] || "")
        .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\+/g, "").replace(/\s+/g, " ").trim();
      if (label && regex.test(label)) {
        const vals = [...tr[0].matchAll(/<td(?![^>]*class="text")[^>]*>([\s\S]*?)<\/td>/g)]
          .map((x) => parseNum(x[1].replace(/<[^>]+>/g, "")));
        return vals.slice(-n);
      }
    }
    return [];
  };

  const shSec = secById("shareholding");
  const cfSec = secById("cash-flow");
  const plSec = secById("profit-loss");
  const qSec = secById("quarters");
  const bsSec = secById("balance-sheet");

  const promArr = parseRow(shSec, /^Promoters/i, 5).filter((v) => v != null);
  const fiiArr = parseRow(shSec, /^FIIs/i, 5).filter((v) => v != null);
  const diiArr = parseRow(shSec, /^DIIs/i, 5).filter((v) => v != null);
  const cfoArr = parseRow(cfSec, /Cash from Operating/i, 4);
  const npArr = parseRow(plSec, /^Net Profit/i, 4);
  const qNpArr = parseRow(qSec, /^Net Profit/i, 6);
  const qSalesArr = parseRow(qSec, /^(Sales|Revenue)/i, 6);
  const eqCap = parseRow(bsSec, /^Equity Capital/i, 2).at(-1);
  const resv = parseRow(bsSec, /^Reserves/i, 2).at(-1);
  const borrow = parseRow(bsSec, /^Borrowings/i, 2).at(-1);

  const cfo3y = cfoArr.slice(-3).filter((v) => v != null);
  const np3y = npArr.slice(-3).filter((v) => v != null);
  const cfoSum = cfo3y.length === 3 ? cfo3y.reduce((a, b) => a + b, 0) : null;
  const npSum = np3y.length === 3 ? np3y.reduce((a, b) => a + b, 0) : null;
  const cfoPat3y = cfoSum != null && npSum != null && npSum > 0 ? r2(cfoSum / npSum) : null;

  const equity = eqCap != null && resv != null ? eqCap + resv : null;
  const debtToEquity = borrow != null && equity != null && equity > 0 ? r2(borrow / equity) : null;

  // YoY latest quarter vs 4 quarters prior (index -1 vs -5)
  const qPatYoY = qNpArr.length >= 5 && qNpArr.at(-5) != null && qNpArr.at(-5) > 0 && qNpArr.at(-1) != null
    ? r2(((qNpArr.at(-1) - qNpArr.at(-5)) / Math.abs(qNpArr.at(-5))) * 100) : null;
  const qSalesYoY = qSalesArr.length >= 5 && qSalesArr.at(-5) != null && qSalesArr.at(-5) > 0 && qSalesArr.at(-1) != null
    ? r2(((qSalesArr.at(-1) - qSalesArr.at(-5)) / Math.abs(qSalesArr.at(-5))) * 100) : null;

  const salesG = ranges["compounded sales growth"] || {};
  const profitG = ranges["compounded profit growth"] || {};
  const roeH = ranges["return on equity"] || {};
  const pe = ratioMap["stock p/e"] ?? null;
  const pat3y = profitG["3 years"] ?? null;
  const patTtm = profitG["ttm"] ?? null;
  const pegBase = pat3y != null && pat3y > 0 ? pat3y : (patTtm != null && patTtm > 0 ? patTtm : null);
  const peg = pe != null && pe > 0 && pegBase != null && pegBase > 0 ? r2(pe / pegBase) : null;

  const instNow = (fiiArr.at(-1) ?? 0) + (diiArr.at(-1) ?? 0);
  const instPrev = (fiiArr.length >= 4 ? fiiArr.at(-4) : fiiArr[0] ?? 0) + (diiArr.length >= 4 ? diiArr.at(-4) : diiArr[0] ?? 0);
  const instChg3q = fiiArr.length || diiArr.length ? r2(instNow - instPrev) : null;

  return {
    source: `screener.in (${usedMode})`,
    updatedAt: new Date().toISOString().slice(0, 10),
    mcapCr: ratioMap["market cap"] ?? null,
    pe,
    bookValue: ratioMap["book value"] ?? null,
    divYield: ratioMap["dividend yield"] ?? null,
    roce: ratioMap["roce"] ?? null,
    roe: ratioMap["roe"] ?? roeH["last year"] ?? null,
    roe3y: roeH["3 years"] ?? null,
    sales3y: salesG["3 years"] ?? null,
    sales5y: salesG["5 years"] ?? null,
    salesTtm: salesG["ttm"] ?? null,
    pat3y,
    pat5y: profitG["5 years"] ?? null,
    patTtm,
    qPatYoY,
    qSalesYoY,
    peg,
    debtToEquity,
    cfoPat3y,
    cfo3yPositive: cfoSum != null ? cfoSum > 0 : null,
    promoterPct: promArr.at(-1) ?? null,
    promoterChg3q: promArr.length >= 2 ? r2(promArr.at(-1) - (promArr.length >= 4 ? promArr.at(-4) : promArr[0])) : null,
    fiiPct: fiiArr.at(-1) ?? null,
    diiPct: diiArr.at(-1) ?? null,
    instChg3q,
  };
}

function scoreFundamentals(f, isLender, mcapCr) {
  if (!f) return null;
  let pts = 0;
  const notes = [];
  // 1. Size Runway (15 pts)
  const mc = mcapCr ?? f.mcapCr;
  if (mc != null) {
    if (mc >= 500 && mc <= 10000) { pts += 15; notes.push("Sweet-spot ₹500–10k Cr"); }
    else if (mc > 10000 && mc <= 25000) { pts += 11; }
    else if (mc > 25000 && mc <= 50000) { pts += 6; }
    else if (mc < 500 && mc > 0) { pts += 8; notes.push("Sub-₹500Cr microcap risk"); }
    else pts += 2;
  }

  if (isLender) {
    // Track B: Banks & NBFCs (skip ROCE & D/E!)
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
    // Track A: Non-Financials
    if (f.roce != null) pts += f.roce >= 22 ? 16 : f.roce >= 16 ? 13 : f.roce >= 12 ? 7 : 2;
    if (f.roe != null) pts += f.roe >= 20 ? 8 : f.roe >= 15 ? 6 : f.roe >= 12 ? 3 : 0;
    if (f.sales3y != null) pts += f.sales3y >= 20 ? 10 : f.sales3y >= 15 ? 8 : f.sales3y >= 10 ? 4 : 0;
    if (f.pat3y != null) pts += f.pat3y >= 25 ? 10 : f.pat3y >= 20 ? 8 : f.pat3y >= 12 ? 4 : 0;
    if (f.qPatYoY != null) pts += f.qPatYoY >= 25 ? 10 : f.qPatYoY >= 15 ? 7 : f.qPatYoY >= 0 ? 3 : -2;
    // Operating leverage bonus
    if (f.pat3y != null && f.sales3y != null && f.pat3y > f.sales3y + 5 && f.pat3y >= 18) {
      pts += 4; notes.push("Operating leverage (PAT > Sales)");
    }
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

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (idx < items.length) { const i = idx++; results[i] = await fn(items[i], i); }
  }));
  return results;
}

function analyzeStock(rec, niftyBars) {
  const bars = rec.bars;
  if (!bars || bars.length < 220) return null;
  const latest = bars.at(-1);
  const latestDate = latest.date;
  const curYear = latestDate.slice(0, 4);
  const prevYear = String(Number(curYear) - 1);
  const curMonth = latestDate.slice(0, 7);
  const [yy, mm] = curMonth.split("-").map(Number);
  const prevMD = new Date(Date.UTC(yy, mm - 2, 1));
  const prevMonth = `${prevMD.getUTCFullYear()}-${String(prevMD.getUTCMonth() + 1).padStart(2, "0")}`;

  // Group monthly OHLC
  const byMonth = new Map();
  for (let i = 0; i < bars.length; i++) {
    const mk = bars[i].date.slice(0, 7);
    if (!byMonth.has(mk)) byMonth.set(mk, []);
    byMonth.get(mk).push({ ...bars[i], idx: i });
  }
  const mKeys = Array.from(byMonth.keys()).sort();
  const mBars = mKeys.map((mk) => {
    const a = byMonth.get(mk);
    return {
      mk, yr: mk.slice(0, 4), o: a[0].o,
      h: Math.max(...a.map((x) => x.h)),
      l: Math.min(...a.map((x) => x.l)),
      c: a.at(-1).c, lastIdx: a.at(-1).idx, bars: a,
    };
  });

  // Annual Camarilla (from prevYear)
  const prevYMB = mBars.filter((m) => m.yr === prevYear);
  const curYMB = mBars.filter((m) => m.yr === curYear);
  let ann = null;
  if (prevYMB.length >= 10 && curYMB.length) {
    const lv = calcPivots(Math.max(...prevYMB.map((m) => m.h)), Math.min(...prevYMB.map((m) => m.l)), prevYMB.at(-1).c);
    if (lv) {
      let xi = -1, ti = -1;
      for (let i = 0; i < curYMB.length; i++) {
        const b = curYMB[i], pr = i === 0 ? lv.prevC : curYMB[i - 1].c;
        if (pr < lv.s3 && b.c >= lv.s3 && xi === -1) xi = i;
        if (b.l <= lv.s3 && b.c >= lv.s3 && ti === -1) ti = i;
      }
      const s3Idx = ti !== -1 && (xi === -1 || ti <= xi) ? ti : xi;
      let triggered = s3Idx !== -1;
      let triggerMonth = null, triggerClose = null, triggerType = null, pitAboveTrend = null, pitRising = null, retSinceTrig = null;
      let peakRetPct = null, maxDrawdownPct = null, hitR3Month = null, hitR4Month = null, holdRatePct = null, status = null;
      const monthly = {};
      if (triggered) {
        const tm = curYMB[s3Idx];
        triggerMonth = tm.mk; triggerClose = r2(tm.c); triggerType = s3Idx === xi ? "cross" : "touch";
        // STRICTLY POINT-IN-TIME AT TRIGGER MONTH CLOSE (ZERO LOOK-AHEAD!)
        const hM = mBars.filter((m) => m.mk <= tm.mk).map((m) => m.c);
        const s10 = hM.length >= 10 ? hM.slice(-10).reduce((a, b) => a + b, 0) / 10 : null;
        const s10P = hM.length >= 13 ? hM.slice(-13, -3).reduce((a, b) => a + b, 0) / 10 : null;
        pitAboveTrend = s10 != null ? tm.c >= s10 : true;
        pitRising = s10 != null && s10P != null ? s10 >= s10P : true;
        retSinceTrig = r2(((latest.c - tm.c) / tm.c) * 100);
        let pk = tm.c, tr = tm.c, held = 0, cnt = 0;
        for (let i = 0; i < curYMB.length; i++) {
          const mb = curYMB[i];
          const prC = i === 0 ? lv.prevC : curYMB[i - 1].c;
          const momPct = prC > 0 ? r2(((mb.c - prC) / prC) * 100) : null;
          if (i < s3Idx) {
            monthly[mb.mk] = { pre: true, c: r2(mb.c), momPct };
          } else {
            cnt++;
            if (mb.c >= lv.s3) held++;
            if (mb.h > pk) pk = mb.h;
            if (mb.l < tr) tr = mb.l;
            if (!hitR3Month && mb.h >= lv.r3 && i > s3Idx) hitR3Month = mb.mk;
            if (!hitR4Month && mb.h >= lv.r4 && i > s3Idx) hitR4Month = mb.mk;
            monthly[mb.mk] = {
              c: r2(mb.c), o: r2(mb.o), h: r2(mb.h), l: r2(mb.l),
              momPct,
              retPct: i === s3Idx ? 0 : r2(((mb.c - tm.c) / tm.c) * 100),
              isTrig: i === s3Idx,
              hitR3: mb.h >= lv.r3,
              hitR4: mb.h >= lv.r4,
            };
          }
        }
        peakRetPct = r2(((pk - tm.c) / tm.c) * 100);
        maxDrawdownPct = r2(((tr - tm.c) / tm.c) * 100);
        holdRatePct = cnt > 0 ? r2((held / cnt) * 100) : 0;
        status = hitR4Month && latest.c >= lv.s3 ? "Hit R4" : hitR3Month && latest.c >= lv.s3 ? "Hit R3" : latest.c >= lv.s3 ? "Holding S3" : latest.c >= lv.s4 ? "Below S3" : "Below S4";
      }
      const distToS3Pct = r2(((latest.c - lv.s3) / lv.s3) * 100);
      const distToS4Pct = r2(((latest.c - lv.s4) / lv.s4) * 100);
      const distToR3Pct = r2(((lv.r3 - latest.c) / latest.c) * 100);
      ann = {
        year: curYear, sourceYear: prevYear, ...lv,
        zone: classifyZone(latest.c, lv),
        distToS3Pct, distToS4Pct, distToR3Pct,
        triggered, triggerMonth, triggerClose, triggerType,
        pitAboveTrend, pitRising, retSinceTrig,
        peakRetPct, maxDrawdownPct, hitR3Month, hitR4Month, holdRatePct, status,
        abovePivotOnTrig: triggered ? triggerClose >= lv.p : false,
        monthly: triggered ? monthly : null,
        wideRange: lv.rangePct >= 70,
        nearS3: distToS3Pct >= -3.0 && distToS3Pct <= 5.0,
        inBuyZone: latest.c >= lv.s3 && latest.c <= lv.p,
        aboveR3: latest.c >= lv.r3,
        belowS4: latest.c < lv.s4,
      };
    }
  }

  // Monthly Camarilla (from prevMonth)
  const prevMB = byMonth.get(prevMonth) || [];
  const curMB = byMonth.get(curMonth) || [];
  let mon = null;
  if (prevMB.length >= 10 && curMB.length) {
    const lv = calcPivots(Math.max(...prevMB.map((x) => x.h)), Math.min(...prevMB.map((x) => x.l)), prevMB.at(-1).c);
    if (lv) {
      let xi = -1, ti = -1;
      for (let i = 0; i < curMB.length; i++) {
        const b = curMB[i], pr = i === 0 ? lv.prevC : curMB[i - 1].c;
        if (pr < lv.s3 && b.c >= lv.s3 && xi === -1) xi = i;
        if (b.l <= lv.s3 && b.c >= lv.s3 && ti === -1) ti = i;
      }
      const s3Idx = ti !== -1 && (xi === -1 || ti <= xi) ? ti : xi;
      let triggered = s3Idx !== -1;
      let triggerDate = null, triggerClose = null, triggerType = null, pitAbove200 = null, retSinceTrig = null;
      let peakRetPct = null, maxDrawdownPct = null, hitR3Date = null, hitR4Date = null, holdRatePct = null, status = null;
      const daily = {};
      const allCloses = bars.map((b) => b.c);
      if (triggered) {
        const tb = curMB[s3Idx];
        triggerDate = tb.date; triggerClose = r2(tb.c); triggerType = s3Idx === xi ? "cross" : "touch";
        const s200AtTrig = tb.idx >= 199 ? sma(allCloses.slice(0, tb.idx + 1), 200) : null;
        pitAbove200 = s200AtTrig != null ? tb.c >= s200AtTrig : true;
        retSinceTrig = r2(((latest.c - tb.c) / tb.c) * 100);
        let pk = tb.c, tr = tb.c, held = 0, cnt = 0;
        for (let i = 0; i < curMB.length; i++) {
          const db = curMB[i];
          const prC = i === 0 ? lv.prevC : curMB[i - 1].c;
          const dayPct = prC > 0 ? r2(((db.c - prC) / prC) * 100) : null;
          if (i < s3Idx) {
            daily[db.date] = { pre: true, c: r2(db.c), dayPct };
          } else {
            cnt++;
            if (db.c >= lv.s3) held++;
            if (db.h > pk) pk = db.h;
            if (db.l < tr) tr = db.l;
            if (!hitR3Date && db.h >= lv.r3 && i > s3Idx) hitR3Date = db.date;
            if (!hitR4Date && db.h >= lv.r4 && i > s3Idx) hitR4Date = db.date;
            daily[db.date] = {
              c: r2(db.c), o: r2(db.o), h: r2(db.h), l: r2(db.l),
              dayPct,
              retPct: i === s3Idx ? 0 : r2(((db.c - tb.c) / tb.c) * 100),
              isTrig: i === s3Idx,
              hitR3: db.h >= lv.r3,
              hitR4: db.h >= lv.r4,
            };
          }
        }
        peakRetPct = r2(((pk - tb.c) / tb.c) * 100);
        maxDrawdownPct = r2(((tr - tb.c) / tb.c) * 100);
        holdRatePct = cnt > 0 ? r2((held / cnt) * 100) : 0;
        status = hitR4Date && latest.c >= lv.s3 ? "Hit R4" : hitR3Date && latest.c >= lv.s3 ? "Hit R3" : latest.c >= lv.s3 ? "Holding S3" : latest.c >= lv.s4 ? "Below S3" : "Below S4";
      }
      const distToS3Pct = r2(((latest.c - lv.s3) / lv.s3) * 100);
      const distToS4Pct = r2(((latest.c - lv.s4) / lv.s4) * 100);
      const distToR3Pct = r2(((lv.r3 - latest.c) / latest.c) * 100);
      mon = {
        month: curMonth, sourceMonth: prevMonth, ...lv,
        zone: classifyZone(latest.c, lv),
        distToS3Pct, distToS4Pct, distToR3Pct,
        triggered, triggerDate, triggerClose, triggerType, pitAbove200, retSinceTrig,
        peakRetPct, maxDrawdownPct, hitR3Date, hitR4Date, holdRatePct, status,
        abovePivotOnTrig: triggered ? triggerClose >= lv.p : false,
        daily: triggered ? daily : null,
        wideRange: lv.rangePct >= 22,
        nearS3: distToS3Pct >= -2.5 && distToS3Pct <= 4.0,
        inBuyZone: latest.c >= lv.s3 && latest.c <= lv.p,
        aboveR3: latest.c >= lv.r3,
        belowS4: latest.c < lv.s4,
      };
    }
  }

  // Live Technicals (clearly labeled CURRENT, separate from PIT trigger!)
  const closes = bars.map((b) => b.c);
  const s50 = sma(closes, 50);
  const s200 = sma(closes, 200);
  const s200Prev = closes.length >= 220 ? sma(closes.slice(0, -20), 200) : null;
  const above200 = s200 != null ? latest.c >= s200 : null;
  const s200Rising = s200 != null && s200Prev != null ? s200 >= s200Prev : null;
  const mCloses = mBars.map((m) => m.c);
  const s10m = sma(mCloses, 10);
  const s10mPrev = mCloses.length >= 13 ? sma(mCloses.slice(0, -3), 10) : null;
  const above10m = s10m != null ? latest.c >= s10m : null;
  const s10mRising = s10m != null && s10mPrev != null ? s10m >= s10mPrev : null;
  const rsi = calcRSI(closes, 14);
  const rets = [];
  for (let i = 1; i < closes.length; i++) rets.push(closes[i] / closes[i - 1] - 1);
  const vol1y = closes.length >= 253 ? r2(std(rets, 252) * Math.sqrt(252) * 100) : null;
  const ret6m = closes.length >= 127 ? r2((latest.c / closes.at(-127) - 1) * 100) : null;
  const ret12m = closes.length >= 253 ? r2((latest.c / closes.at(-253) - 1) * 100) : null;
  const ret1m = closes.length >= 22 ? r2((latest.c / closes.at(-22) - 1) * 100) : null;
  const hi52 = Math.max(...bars.slice(-252).map((b) => b.h));
  const lo52 = Math.min(...bars.slice(-252).map((b) => b.l));
  const dd52h = r2((latest.c / hi52 - 1) * 100);
  const adtvCr = r2(bars.slice(-30).reduce((a, b) => a + b.rawC * b.vol, 0) / 30 / 1e7);
  const trail25Stop = r2(hi52 * 0.75);
  const spark = bars.slice(-60).map((b) => r2(b.c));

  // Dual-Timeframe Timing Signal (NO R3 sell cap — R3 is only "don't chase fresh buy")
  const annStrongBuy = Boolean(ann && ann.triggered && ann.pitAboveTrend && ann.pitRising && !ann.wideRange && !ann.belowS4 && above200);
  const annActiveZone = Boolean(ann && (ann.inBuyZone || ann.nearS3) && !ann.wideRange && above200);
  const monPullback = Boolean(mon && mon.triggered && mon.pitAbove200 && !mon.wideRange && !mon.belowS4 && above200);
  const monActiveZone = Boolean(mon && (mon.inBuyZone || mon.nearS3) && !mon.wideRange && above200);
  const goldenConfluence = Boolean(ann && (ann.inBuyZone || ann.nearS3 || (annStrongBuy && !ann.aboveR3 && latest.c <= ann.p * 1.05)) && (monPullback || monActiveZone) && !mon?.aboveR3 && above200 && !ann.belowS4);

  let signal = "TRENDING";
  let signalLabel = "Trending";
  let timingPts = 45;

  if (!above200 && s200Rising === false || (ann && ann.belowS4)) {
    signal = "AVOID"; signalLabel = "Avoid / Broken"; timingPts = 12;
  } else if (goldenConfluence && !mon?.aboveR3) {
    signal = "PRIME_BUY"; signalLabel = "Prime Buy (Ann+Mon)"; timingPts = 96;
  } else if ((annActiveZone || annStrongBuy) && !ann?.aboveR3 && latest.c <= (ann?.p ?? Infinity) * 1.05) {
    signal = "ANN_S3_BUY"; signalLabel = "Annual S3 Buy Zone"; timingPts = 88;
  } else if ((monPullback || monActiveZone) && !mon?.aboveR3 && latest.c <= (mon?.p ?? Infinity) * 1.04) {
    signal = "MON_S3_PULLBACK"; signalLabel = "Monthly S3 Pullback"; timingPts = 80;
  } else if (above200 && ((ann && ann.nearS3) || (mon && mon.nearS3))) {
    signal = "WATCH_S3"; signalLabel = "Watch — Near S3"; timingPts = 68;
  } else if (ann?.aboveR3 && mon?.aboveR3) {
    signal = "EXTENDED"; signalLabel = "Hold (Ext > R3)"; timingPts = 48;
  } else if (above200) {
    signal = "TRENDING"; signalLabel = "Uptrend (Hold)"; timingPts = 58;
  } else {
    signal = "WATCH_S3"; signalLabel = "Recovering / Watch"; timingPts = 38;
  }

  // Refine timingPts with trend & pullback cleanliness
  if (signal !== "AVOID") {
    if (s200Rising) timingPts += 2;
    if (adtvCr != null && adtvCr >= 5) timingPts += 2;
    if (dd52h != null && dd52h >= -25 && dd52h <= -8) timingPts += 2; // pullback sweet spot from our MB data!
  }
  timingPts = r2(clamp(timingPts, 0, 100));

  // Relative strength vs Nifty 50 (6M)
  const nLen = niftyBars?.length || 0;
  const n6m = nLen >= 127 ? (niftyBars.at(-1).c / niftyBars.at(-127).c - 1) * 100 : 0;
  const rs6m = ret6m != null ? r2(ret6m - n6m) : null;

  const isLender = isLenderStock(rec.industry, rec.companyName);

  return {
    symbol: rec.symbol,
    companyName: rec.companyName,
    industry: rec.industry,
    tier: rec.tier,
    inNifty500: Boolean(rec.inNifty500),
    isLender,
    latestDate,
    price: r2(latest.c),
    rawPrice: r2(latest.rawC),
    adtvCr,
    hi52: r2(hi52),
    lo52: r2(lo52),
    dd52h,
    ret1m, ret6m, ret12m, rs6m, vol1y, rsi,
    sma50: r2(s50), sma200: r2(s200), s10m: r2(s10m),
    above200, s200Rising, above10m, s10mRising,
    trail25Stop,
    signal, signalLabel, timingScore: timingPts,
    goldenConfluence,
    ann, mon,
    spark,
  };
}

async function main() {
  const skipFund = process.argv.includes("--no-fundamentals");
  const allFund = process.argv.includes("--all-fundamentals");
  const maxFund = allFund ? 1000 : 200;

  console.log("1) Loading NSE Multibagger Universe (Midcap 150 + Smallcap 250 + Microcap 250 + Nifty 500)...");
  const universe = await fetchUniverse();
  console.log(`   Total unique stocks: ${universe.length}`);

  console.log("2) Fetching Yahoo Finance 2Y daily adjusted OHLCV...");
  const t0 = Date.now();
  const niftyBars = await fetchYahooDaily("^NSEI", "2y");
  console.log(`   ^NSEI bars: ${niftyBars?.length || 0}`);
  let done = 0;
  const rawRecords = await runPool(universe, 8, async (item) => {
    const bars = await fetchYahooDaily(`${item.symbol}.NS`, "2y");
    done++;
    if (done % 100 === 0 || done === universe.length) {
      console.log(`   fetched ${done}/${universe.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    }
    if (!bars || bars.length < 220) return null;
    return { ...item, bars };
  });

  const valid = rawRecords.filter(Boolean);
  const maxYahooDate = valid.reduce((m, r) => (r.bars.at(-1)?.date > m ? r.bars.at(-1).date : m), "");
  const bhavDays = await fetchMissingBhavcopyDays(maxYahooDate, 7);
  if (bhavDays.length) {
    const added = patchDailyRecordsWithBhavcopy(valid, bhavDays);
    console.log(`   NSE Bhavcopy gap-fill appended ${added} bar(s) for: ${bhavDays.map((d) => d.date).join(", ")}`);
  }
  console.log(`   Valid price histories: ${valid.length}/${universe.length}`);

  const stocks = valid.map((r) => analyzeStock(r, niftyBars)).filter(Boolean);

  // Compute NSE-style vol-adjusted momentum percentile (0–100) across valid stocks
  const momRaw = stocks.map((s) => {
    const v = (s.vol1y || 35) / 100;
    const score = ((s.ret12m ?? 0) * 0.5 + (s.ret6m ?? 0) * 0.5) / (v * 100);
    return { sym: s.symbol, score };
  }).sort((a, b) => a.score - b.score);
  const momRank = new Map(momRaw.map((x, i) => [x.sym, r2((i / Math.max(1, momRaw.length - 1)) * 100)]));
  for (const s of stocks) s.momPctRank = momRank.get(s.symbol) ?? 50;

  // 3) Screener.in Real Fundamentals (cached on disk, polite rate limit!)
  const cache = fs.existsSync(FUND_CACHE_FILE) ? JSON.parse(fs.readFileSync(FUND_CACHE_FILE, "utf8")) : {};
  const today = new Date().toISOString().slice(0, 10);
  const isFresh = (entry) => {
    if (!entry?.updatedAt) return false;
    return (new Date(today) - new Date(entry.updatedAt)) / 86400000 <= 7;
  };

  if (!skipFund) {
    // Prioritize: Small/Micro/Midcap actionable Camarilla setups first + top vol-adj momentum
    const prio = [...stocks].sort((a, b) => {
      const capBoost = (x) => (x.tier === "Smallcap 250" || x.tier === "Microcap 250") ? 20 : x.tier === "Midcap 150" ? 12 : 0;
      const sigBoost = (x) => ({ PRIME_BUY: 35, ANN_S3_BUY: 30, MON_S3_PULLBACK: 22, WATCH_S3: 15, TRENDING: 8, EXTENDED: 6, AVOID: 0 })[x.signal] ?? 0;
      return (capBoost(b) + sigBoost(b) + (b.adtvCr >= 2 ? 10 : 0) + b.momPctRank * 0.15) -
             (capBoost(a) + sigBoost(a) + (a.adtvCr >= 2 ? 10 : 0) + a.momPctRank * 0.15);
    });
    const toFetch = prio.filter((s) => !isFresh(cache[s.symbol])).slice(0, maxFund);
    console.log(`3) Enriching real fundamentals from Screener.in (${toFetch.length} to fetch, ${Object.keys(cache).length} already cached)...`);
    let fetchedOk = 0, rateHits = 0, fDone = 0;
    await runPool(toFetch, 2, async (st) => {
      if (rateHits >= 5) return;
      await sleep(220);
      const data = await fetchScreenerFundamentals(st.symbol, st.isLender);
      fDone++;
      if (data?.rateLimited) {
        rateHits++;
        await sleep(1500);
        return;
      }
      if (data) {
        cache[st.symbol] = data;
        fetchedOk++;
      }
      if (fDone % 40 === 0 || fDone === toFetch.length) {
        console.log(`   screener ${fDone}/${toFetch.length} (ok=${fetchedOk}, rateHits=${rateHits})`);
        fs.writeFileSync(FUND_CACHE_FILE, JSON.stringify(cache));
      }
    });
    fs.writeFileSync(FUND_CACHE_FILE, JSON.stringify(cache));
    console.log(`   Fundamentals cached total: ${Object.keys(cache).length}`);
  }

  // Merge fundamentals & compute Final Multibagger Score + Combined Action Score + Camarilla Gate/Traps
  for (const s of stocks) {
    const f = cache[s.symbol] || null;
    s.fundamentals = f;
    const fsRes = scoreFundamentals(f, s.isLender, f?.mcapCr ?? null);
    s.mbScore = fsRes?.score ?? null;
    s.mbNotes = fsRes?.notes ?? [];
    // Combined Action Score: if fundamentals present -> 55% Multibagger + 45% Timing; else capped price-only score so verified multibaggers rank first
    if (s.mbScore != null) {
      s.actionScore = r2(s.mbScore * 0.55 + s.timingScore * 0.45);
    } else {
      s.actionScore = r2(clamp(s.timingScore * 0.55 + s.momPctRank * 0.20, 0, 75));
    }

    // Camarilla-style Red-Flag Traps (point-in-time honest!)
    const traps = [];
    if (!s.above200 && s.s200Rising === false) traps.push("BELOW_FALLING_200DMA");
    if (s.ann?.belowS4) traps.push("BELOW_ANN_S4");
    if (s.ann?.wideRange) traps.push("WIDE_ANN_RANGE");
    if (s.mon?.wideRange) traps.push("WIDE_MON_RANGE");
    if (!s.isLender && f?.cfoPat3y != null && f.cfoPat3y < 0.4) traps.push("WEAK_CFO_PAT");
    if (!s.isLender && f?.debtToEquity != null && f.debtToEquity > 1.0) traps.push("HIGH_DEBT");
    if (f?.pledgedPct != null && f.pledgedPct > 15) traps.push("HIGH_PLEDGE");
    if (f?.qPatYoY != null && f.qPatYoY < -10) traps.push("NEG_QTR_PAT");
    if (f?.mcapCr != null && f.mcapCr < 500) traps.push("SUB_500_MICRO");
    s.traps = traps;

    // Camarilla-style Traffic Light Gate (GREEN / AMBER / RED)
    const hasSevereTrap = traps.includes("BELOW_ANN_S4") || traps.includes("HIGH_PLEDGE") || (traps.includes("BELOW_FALLING_200DMA") && traps.includes("WEAK_CFO_PAT"));
    if (hasSevereTrap || s.signal === "AVOID" || traps.length >= 3) s.trafficLight = "RED";
    else if (s.actionScore >= 62 && traps.length === 0 && (s.above200 || s.goldenConfluence)) s.trafficLight = "GREEN";
    else if (s.actionScore >= 58 && traps.length <= 1 && !traps.includes("BELOW_FALLING_200DMA") && (s.mbScore == null || s.mbScore >= 55)) s.trafficLight = "GREEN";
    else s.trafficLight = "AMBER";
  }

  // Assign post-move performance ranks (Monthly & Annual)
  const monTrigs = stocks.filter((s) => s.mon?.triggered).sort((a, b) => (b.mon.retSinceTrig ?? -999) - (a.mon.retSinceTrig ?? -999));
  monTrigs.forEach((s, i) => { s.monPerfRank = i + 1; });
  const annTrigs = stocks.filter((s) => s.ann?.triggered).sort((a, b) => (b.ann.retSinceTrig ?? -999) - (a.ann.retSinceTrig ?? -999));
  annTrigs.forEach((s, i) => { s.annPerfRank = i + 1; });

  // Build calendar columns for both Monthly (01-31) & Annual (Jan-Dec) Tracking Matrices
  const latestDate = stocks.map((s) => s.latestDate).sort().at(-1) || today;
  const activeMonth = latestDate.slice(0, 7);
  const activeYear = latestDate.slice(0, 4);
  const obsDaySet = new Set();
  for (const s of stocks) if (s.mon?.daily) for (const dt of Object.keys(s.mon.daily)) obsDaySet.add(dt);
  const obsDays = Array.from(obsDaySet).sort();
  const [cy, cm] = activeMonth.split("-").map(Number);
  const lastDom = new Date(Date.UTC(cy, cm, 0)).getUTCDate();
  const calendarDays = [];
  for (let d = 1; d <= lastDom; d++) {
    const dtObj = new Date(Date.UTC(cy, cm - 1, d));
    const dow = dtObj.getUTCDay();
    const iso = `${cy}-${String(cm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if ((dow === 0 || dow === 6) && !obsDaySet.has(iso)) continue;
    if (iso <= latestDate && !obsDaySet.has(iso)) continue;
    calendarDays.push({
      date: iso, day: d,
      weekday: dtObj.toLocaleString("en-US", { weekday: "short", timeZone: "UTC" }),
      status: iso <= latestDate ? "traded" : "upcoming",
    });
  }
  const MONTHS_LBL = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const lastMNum = Number(activeMonth.slice(5, 7));
  const calendarMonths = [];
  for (let m = 1; m <= 12; m++) {
    calendarMonths.push({
      monthKey: `${activeYear}-${String(m).padStart(2, "0")}`,
      label: `${MONTHS_LBL[m - 1]} ${activeYear.slice(2)}`,
      status: m <= lastMNum ? "traded" : "upcoming",
    });
  }

  // Sort default by actionScore desc
  stocks.sort((a, b) => b.actionScore - a.actionScore);

  const countBy = (fn) => stocks.filter(fn).length;
  const newTriggers = stocks.filter((s) => s.mon?.triggerDate === latestDate).slice(0, 12).map((s) => s.symbol);
  const counts = {
    total: stocks.length,
    withFundamentals: countBy((s) => s.fundamentals != null),
    green: countBy((s) => s.trafficLight === "GREEN"),
    primeBuy: countBy((s) => s.signal === "PRIME_BUY"),
    annBuy: countBy((s) => s.signal === "ANN_S3_BUY"),
    monPullback: countBy((s) => s.signal === "MON_S3_PULLBACK"),
    monTriggered: countBy((s) => s.mon?.triggered),
    annTriggered: countBy((s) => s.ann?.triggered),
    watchS3: countBy((s) => s.signal === "WATCH_S3"),
    trending: countBy((s) => s.signal === "TRENDING"),
    extended: countBy((s) => s.signal === "EXTENDED"),
    avoid: countBy((s) => s.signal === "AVOID"),
    midcap: countBy((s) => s.tier === "Midcap 150"),
    smallcap: countBy((s) => s.tier === "Smallcap 250"),
    microcap: countBy((s) => s.tier === "Microcap 250"),
    largecap: countBy((s) => s.tier === "Largecap 100"),
    strongMb: countBy((s) => s.mbScore != null && s.mbScore >= 65),
  };

  const bundle = {
    generatedAt: new Date().toISOString(),
    dataAsOf: latestDate,
    activeMonth,
    activeYear,
    calendarDays,
    calendarMonths,
    newTriggers,
    niftyPrice: niftyBars?.length ? r2(niftyBars.at(-1).c) : null,
    sources: "NSE Midcap 150 / Smallcap 250 / Microcap 250 / Nifty 500 + Yahoo Finance Daily OHLCV + Official NSE Bhavcopy + Screener.in Fundamentals",
    counts,
    stocks,
  };

  fs.writeFileSync(path.join(DATA_DIR, "manifest.json"), JSON.stringify({ generatedAt: bundle.generatedAt, dataAsOf: latestDate, counts }, null, 2));
  fs.writeFileSync(path.join(DATA_DIR, "multibagger_data.js"), `window.MULTIBAGGER_DATA = ${JSON.stringify(bundle)};\n`);
  console.log(`\nDONE! As of ${latestDate} | ${counts.total} stocks | ${counts.withFundamentals} w/ Screener fundamentals`);
  console.log(`Signals: PRIME=${counts.primeBuy} | ANN_S3=${counts.annBuy} | MON_S3=${counts.monPullback} | WATCH=${counts.watchS3} | TREND=${counts.trending} | EXT=${counts.extended} | AVOID=${counts.avoid}`);
  console.log(`Bundle: ${path.join(DATA_DIR, "multibagger_data.js")}`);
}

main().catch((e) => { console.error("FATAL:", e); process.exit(1); });
