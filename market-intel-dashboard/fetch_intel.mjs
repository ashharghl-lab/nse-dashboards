import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "data");
const ARCHIVE_MO = path.join(DATA_DIR, "archive", "monthly");
const ARCHIVE_YR = path.join(DATA_DIR, "archive", "annual");
const SCREENER_CACHE = path.join(DATA_DIR, "cache", "screener_cache.json");
fs.mkdirSync(ARCHIVE_MO, { recursive: true });
fs.mkdirSync(ARCHIVE_YR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, "cache"), { recursive: true });

const MONTHLY_DATA_JS = path.join(__dirname, "..", "camarilla-s3-screener", "data", "dashboard_data.js");
const ANNUAL_DATA_JS = path.join(__dirname, "..", "camarilla-annual-screener", "data", "annual_data.js");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

const MACRO_SYMBOLS = [
  { group: "indices", name: "Nifty 50", ticker: "^NSEI", unit: "pts" },
  { group: "indices", name: "Bank Nifty", ticker: "^NSEBANK", unit: "pts" },
  { group: "indices", name: "S&P 500", ticker: "^GSPC", unit: "pts" },
  { group: "indices", name: "Nasdaq", ticker: "^IXIC", unit: "pts" },
  { group: "indices", name: "Dow Jones", ticker: "^DJI", unit: "pts" },
  { group: "indices", name: "Nikkei 225", ticker: "^N225", unit: "pts" },
  { group: "indices", name: "Hang Seng", ticker: "^HSI", unit: "pts" },
  { group: "indices", name: "FTSE 100", ticker: "^FTSE", unit: "pts" },
  { group: "indices", name: "DAX", ticker: "^GDAXI", unit: "pts" },
  { group: "commodities", name: "Brent Crude", ticker: "BZ=F", unit: "USD/bbl" },
  { group: "commodities", name: "WTI Crude", ticker: "CL=F", unit: "USD/bbl" },
  { group: "commodities", name: "Gold", ticker: "GC=F", unit: "USD/oz" },
  { group: "commodities", name: "Silver", ticker: "SI=F", unit: "USD/oz" },
  { group: "commodities", name: "Copper", ticker: "HG=F", unit: "USD/lb" },
  { group: "commodities", name: "Natural Gas", ticker: "NG=F", unit: "USD/mmBtu" },
  { group: "fx_rates", name: "USD / INR", ticker: "INR=X", unit: "₹" },
  { group: "fx_rates", name: "DXY Dollar Index", ticker: "DX-Y.NYB", unit: "pts" },
  { group: "fx_rates", name: "US 10Y Yield", ticker: "^TNX", unit: "%" },
  { group: "fx_rates", name: "India VIX", ticker: "^INDIAVIX", unit: "pts" },
];

const POS_WORDS = /\b(surge|rally|jump|gain|beat|record|profit rises|upgrade|outperform|buy|order win|contract win|bags|expands|strong|growth|boost|approves|dividend|buyback|raises guidance|milestone|all-time high|soars)\b/i;
const NEG_WORDS = /\b(fall|drop|plunge|slip|miss|loss|downgrade|underperform|sell|probe|penalty|notice|ban|usfda|warning|recall|cuts guidance|decline|slump|fraud|resign|pledge|default|debt|dispute|lawsuit|downturn|weak)\b/i;

function round2(v) { return Number.isFinite(v) ? Number(v.toFixed(2)) : null; }
function num(s) { if (s == null) return null; const n = Number(String(s).replace(/[,%₹\s]/g, "")); return Number.isFinite(n) ? n : null; }
function decodeXml(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").trim();
}
function sentimentOf(title) {
  const p = POS_WORDS.test(title), n = NEG_WORDS.test(title);
  if (p && !n) return "positive";
  if (n && !p) return "negative";
  return "neutral";
}

function loadWindowGlobal(filePath, varName) {
  if (!fs.existsSync(filePath)) return null;
  const code = fs.readFileSync(filePath, "utf8");
  const idx = code.indexOf("=");
  if (idx === -1) return null;
  let json = code.slice(idx + 1).trim();
  if (json.endsWith(";")) json = json.slice(0, -1);
  return JSON.parse(json);
}

function getFilteredStocks() {
  const mData = loadWindowGlobal(MONTHLY_DATA_JS, "CAMARILLA_DATA");
  const aData = loadWindowGlobal(ANNUAL_DATA_JS, "ANNUAL_CAMARILLA_DATA");
  const mKey = mData?.activeMonth;
  const aKey = aData?.activeYear;
  const mSnap = mKey ? mData.months[mKey] : null;
  const aSnap = aKey ? aData.years[aKey] : null;

  // Match the EXACT default filters saved by the user on BOTH dashboards:
  // GREEN + Touch & Reclaim + Hide Red-Flag Traps (0 traps)
  const monthly = (mSnap?.rows || [])
    .filter((r) => r.trafficLight === "GREEN" && r.triggerType === "touch" && (r.traps?.length || 0) === 0)
    .sort((a, b) => b.triggerDate.localeCompare(a.triggerDate) || b.readinessScore - a.readinessScore)
    .map((r) => ({
      symbol: r.symbol, companyName: r.companyName, industry: r.industry,
      triggerDate: r.triggerDate, triggerClose: r.triggerClose, latestClose: r.latestClose,
      retPct: r.currentRetPct, peakPct: r.peakRetPct, readinessScore: r.readinessScore,
      delPct: r.triggerDelPct, latestDelPct: r.latestDelPct,
      hasGoldenConfluence: r.hasGoldenConfluence, annualZone: r.annualZone,
      rrRatio: r.planner?.rrRatio ?? null, s3: r.levels?.s3, s4: r.levels?.s4, r3: r.levels?.r3,
      rsi: r.tech?.rsi, rsVsNifty: r.tech?.rsVsNifty, sectorRank: r.sectorRank,
      status: r.status,
    }));

  const annual = (aSnap?.rows || [])
    .filter((r) => r.trafficLight === "GREEN" && r.triggerType === "touch" && (r.traps?.length || 0) === 0)
    .sort((a, b) => b.triggerMonth.localeCompare(a.triggerMonth) || b.readinessScore - a.readinessScore)
    .map((r) => ({
      symbol: r.symbol, companyName: r.companyName, industry: r.industry,
      triggerMonth: r.triggerMonth, triggerDate: r.triggerDate || null,
      triggerClose: r.triggerClose, latestClose: r.latestClose,
      retPct: r.currentRetPct, peakPct: r.peakRetPct, readinessScore: r.readinessScore,
      rrRatio: r.planner?.rrRatio ?? null, s3: r.levels?.s3, s4: r.levels?.s4, r3: r.levels?.r3,
      rsi: r.tech?.rsi, rsVsNifty: r.tech?.rsVsNifty, sectorRank: r.sectorRank,
      prevYearRetPct: r.prevYearRetPct, status: r.status,
    }));

  return {
    monthKey: mKey || "2026-12",
    monthLabel: mSnap?.label || mKey,
    monthAsOf: mSnap?.dataAsOf || "",
    yearKey: aKey || "2026",
    yearLabel: aSnap?.label || aKey,
    yearAsOf: aSnap?.dataAsOf || "",
    monthly,
    annual,
  };
}

async function fetchMacro() {
  const results = [];
  await runPool(MACRO_SYMBOLS, 6, async (item) => {
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.ticker)}?range=2y&interval=1mo`;
      const res = await fetch(url, { headers: { "User-Agent": UA } });
      if (!res.ok) return;
      const json = await res.json();
      const r = json?.chart?.result?.[0];
      if (!r?.timestamp?.length) return;
      const closes = r.indicators?.quote?.[0]?.close || [];
      const ts = r.timestamp;
      const bars = [];
      for (let i = 0; i < ts.length; i++) {
        if (Number.isFinite(closes[i]) && closes[i] > 0) bars.push({ ts: ts[i], c: Number(closes[i]) });
      }
      if (!bars.length) return;
      const last = r.meta?.regularMarketPrice ?? bars.at(-1).c;
      const prevDay = r.meta?.chartPreviousClose ?? null;
      const prevMo = bars.length >= 2 ? bars.at(-2).c : null;
      const prevYr = bars.length >= 13 ? bars.at(-13).c : bars[0].c;
      const dChg = prevDay && prevDay > 0 ? round2(((last - prevDay) / prevDay) * 100) : null;
      // More reliable 1-day change from daily chart for indices/commodities
      results.push({
        group: item.group, name: item.name, ticker: item.ticker, unit: item.unit,
        level: round2(last),
        dayChgPct: null,
        momPct: prevMo ? round2(((last - prevMo) / prevMo) * 100) : null,
        yoyPct: prevYr ? round2(((last - prevYr) / prevYr) * 100) : null,
        asOf: r.meta?.regularMarketTime ? new Date((r.meta.regularMarketTime + 5.5 * 3600) * 1000).toISOString().slice(0, 10) : null,
      });
    } catch {}
  });
  // Preserve configured display order
  const order = new Map(MACRO_SYMBOLS.map((m, i) => [m.ticker, i]));
  results.sort((a, b) => (order.get(a.ticker) ?? 99) - (order.get(b.ticker) ?? 99));
  return results;
}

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

async function fetchNseArchiveSnapshot(asOfIso) {
  // Try asOfIso and walk back up to 5 days to find the latest published NSE file
  const candidates = [];
  const start = asOfIso ? new Date(asOfIso + "T12:00:00Z") : new Date();
  for (let i = 0; i < 6; i++) {
    const d = new Date(start.getTime() - i * 86400000);
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = d.getUTCFullYear();
    candidates.push({ ddmmyyyy: `${dd}${mm}${yyyy}`, iso: `${yyyy}-${mm}-${dd}` });
  }

  let indices = [], indexDate = null;
  for (const c of candidates) {
    try {
      const r = await fetch(`https://nsearchives.nseindia.com/content/indices/ind_close_all_${c.ddmmyyyy}.csv`, { headers: { "User-Agent": UA } });
      if (!r.ok) continue;
      const lines = (await r.text()).split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 5) continue;
      const wanted = /^(Nifty 50|Nifty Next 50|Nifty 100|Nifty 500|Nifty Bank|Nifty IT|Nifty Pharma|Nifty Auto|Nifty FMCG|Nifty Metal|Nifty Realty|Nifty Energy|Nifty Healthcare|Nifty Midcap 100|Nifty Smallcap 100|India VIX)$/i;
      indices = lines.slice(1).map(parseCsvLine).filter((p) => wanted.test(p[0])).map((p) => ({
        name: p[0], date: p[1], close: num(p[5]), changePct: num(p[7]),
        turnoverCr: num(p[9]), pe: num(p[10]), pb: num(p[11]), divYield: num(p[12]),
      }));
      indexDate = c.iso;
      break;
    } catch {}
  }

  let participantOI = [], oiDate = null;
  for (const c of candidates) {
    try {
      const r = await fetch(`https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_${c.ddmmyyyy}.csv`, { headers: { "User-Agent": UA } });
      if (!r.ok) continue;
      const lines = (await r.text()).split(/\r?\n/).filter((l) => l.trim());
      const rows = lines.slice(2).map(parseCsvLine).filter((p) => /^(Client|DII|FII|Pro|TOTAL)$/i.test(p[0]));
      if (rows.length >= 4) {
        participantOI = rows.map((p) => {
          const futIdxL = num(p[1]) || 0, futIdxS = num(p[2]) || 0;
          const futStkL = num(p[3]) || 0, futStkS = num(p[4]) || 0;
          const optCallL = num(p[5]) || 0, optPutL = num(p[6]) || 0;
          const optCallS = num(p[7]) || 0, optPutS = num(p[8]) || 0;
          return {
            type: p[0],
            futIdxLong: futIdxL, futIdxShort: futIdxS,
            futIdxNet: futIdxL - futIdxS,
            futIdxLongPct: futIdxL + futIdxS ? round2((futIdxL / (futIdxL + futIdxS)) * 100) : null,
            futStkLong: futStkL, futStkShort: futStkS, futStkNet: futStkL - futStkS,
            optIdxCallNet: optCallL - optCallS, optIdxPutNet: optPutL - optPutS,
            totalLong: num(p[13]) || 0, totalShort: num(p[14]) || 0,
          };
        });
        oiDate = c.iso;
        break;
      }
    } catch {}
  }

  // F&O Ban List
  let foBan = [], foBanDate = null;
  try {
    const r = await fetch("https://nsearchives.nseindia.com/content/fo/fo_secban.csv", { headers: { "User-Agent": UA } });
    if (r.ok) {
      const lines = (await r.text()).split(/\r?\n/).filter((l) => l.trim());
      const hdr = lines[0] || "";
      foBanDate = hdr.match(/(\d{2}-[A-Z]{3}-\d{4})/i)?.[1] || null;
      foBan = lines.slice(1).map((l) => l.split(",")[1]?.trim()).filter(Boolean);
    }
  } catch {}

  // Bulk & Block Deals
  async function fetchDeals(file) {
    try {
      const r = await fetch(`https://nsearchives.nseindia.com/content/equities/${file}`, { headers: { "User-Agent": UA } });
      if (!r.ok) return [];
      const lines = (await r.text()).split(/\r?\n/).filter((l) => l.trim());
      return lines.slice(1).map(parseCsvLine).filter((p) => p.length >= 7 && p[1]).map((p) => {
        const qty = num(p[5]) || 0, price = num(p[6]) || 0;
        return { date: p[0], symbol: p[1], security: p[2], client: p[3], side: p[4], qty, price, valueCr: round2((qty * price) / 1e7) };
      });
    } catch { return []; }
  }
  const [bulkDeals, blockDeals] = await Promise.all([fetchDeals("bulk.csv"), fetchDeals("block.csv")]);

  return { indexDate, indices, oiDate, participantOI, foBanDate, foBan, bulkDeals, blockDeals };
}

function parseScreenerTable(sectionHtml, rowPatterns) {
  if (!sectionHtml) return { headers: [], rows: {} };
  const headers = [...sectionHtml.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)]
    .map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim())
    .filter(Boolean);
  const rows = {};
  for (const tr of sectionHtml.match(/<tr[\s\S]*?<\/tr>/g) || []) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)]
      .map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim());
    if (!cells.length) continue;
    const key = cells[0].replace(/\+$/, "").trim();
    for (const pat of rowPatterns) {
      if (pat.re.test(key) && !rows[pat.key]) {
        rows[pat.key] = cells.slice(1).map(num);
      }
    }
  }
  return { headers, rows };
}

function extractBalancedSection(html, id) {
  const start = html.indexOf(`<section id="${id}"`);
  if (start === -1) return "";
  const end = html.indexOf("</section>", start);
  return end === -1 ? "" : html.slice(start, end + 10);
}

async function fetchScreenerFundamentals(symbol) {
  for (const suffix of ["/consolidated/", "/"]) {
    const url = `https://www.screener.in/company/${encodeURIComponent(symbol)}${suffix}`;
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA } });
      if (!res.ok) continue;
      const html = await res.text();
      if (!html.includes("id=\"top-ratios\"")) continue;

      const ratioUl = html.match(/id="top-ratios"[\s\S]*?<\/ul>/)?.[0] || "";
      const ratios = {};
      for (const m of ratioUl.matchAll(/<span class="name">\s*([^<]+?)\s*<\/span>[\s\S]*?<span class="number">([^<]+)<\/span>/g)) {
        ratios[m[1].trim().toLowerCase()] = num(m[2]);
      }
      // Also capture high/low pair if present
      const hlMatch = ratioUl.match(/High\s*\/\s*Low[\s\S]*?<span class="number">([^<]+)<\/span>[\s\S]*?<span class="number">([^<]+)<\/span>/i);

      // Quarterly results
      const qSec = extractBalancedSection(html, "quarters");
      const qTbl = parseScreenerTable(qSec, [
        { key: "sales", re: /^(Sales|Revenue)$/i },
        { key: "opm", re: /^OPM\s*%$/i },
        { key: "netProfit", re: /^Net Profit$/i },
        { key: "eps", re: /^EPS in Rs$/i },
      ]);
      const qH = qTbl.headers;
      const nQ = qTbl.rows.sales?.length || qTbl.rows.netProfit?.length || 0;
      const latestQLabel = qH.length ? qH.at(-1) : null;
      const qCalc = (arr) => {
        if (!arr || arr.length === 0) return { latest: null, qoqPct: null, yoyPct: null };
        const lat = arr.at(-1);
        const prevQ = arr.length >= 2 ? arr.at(-2) : null;
        const prevY = arr.length >= 5 ? arr.at(-5) : null;
        return {
          latest: lat,
          qoqPct: prevQ != null && prevQ !== 0 ? round2(((lat - prevQ) / Math.abs(prevQ)) * 100) : null,
          yoyPct: prevY != null && prevY !== 0 ? round2(((lat - prevY) / Math.abs(prevY)) * 100) : null,
          trend5: arr.slice(-5),
        };
      };

      // Shareholding pattern (Quarterly table = first table inside #shareholding; Annual = second table)
      const shSec = extractBalancedSection(html, "shareholding");
      const shTables = shSec.match(/<table[\s\S]*?<\/table>/g) || [];
      const parseSh = (tblHtml) => {
        if (!tblHtml) return null;
        const t = parseScreenerTable(tblHtml, [
          { key: "promoter", re: /^Promoters$/i },
          { key: "fii", re: /^FIIs$/i },
          { key: "dii", re: /^DIIs$/i },
          { key: "gov", re: /^Government$/i },
          { key: "public", re: /^Public$/i },
        ]);
        const latest = (arr) => (arr?.length ? arr.at(-1) : null);
        const delta = (arr, back) => (arr && arr.length > back && arr.at(-1) != null && arr.at(-1 - back) != null ? round2(arr.at(-1) - arr.at(-1 - back)) : null);
        return {
          periods: t.headers.slice(-4),
          latestPeriod: t.headers.at(-1) || null,
          promoter: latest(t.rows.promoter), promoterChg: delta(t.rows.promoter, 1),
          fii: latest(t.rows.fii), fiiChg: delta(t.rows.fii, 1),
          dii: latest(t.rows.dii), diiChg: delta(t.rows.dii, 1),
          public: latest(t.rows.public), publicChg: delta(t.rows.public, 1),
          fiiYoY: delta(t.rows.fii, 4),
          diiYoY: delta(t.rows.dii, 4),
          promoterYoY: delta(t.rows.promoter, 4),
        };
      };
      const shQuarterly = parseSh(shTables[0]);
      const shAnnual = parseSh(shTables[1]);

      if (ratios["market cap"] == null && nQ === 0 && !shQuarterly) continue;

      return {
        basis: suffix.includes("consolidated") ? "consolidated" : "standalone",
        url,
        marketCapCr: ratios["market cap"] ?? null,
        pe: ratios["stock p/e"] ?? null,
        bookValue: ratios["book value"] ?? null,
        divYield: ratios["dividend yield"] ?? null,
        roce: ratios["roce"] ?? null,
        roe: ratios["roe"] ?? null,
        high52: hlMatch ? num(hlMatch[1]) : null,
        low52: hlMatch ? num(hlMatch[2]) : null,
        latestQuarter: latestQLabel,
        quarterLabels: qH.slice(-5),
        sales: qCalc(qTbl.rows.sales),
        netProfit: qCalc(qTbl.rows.netProfit),
        opm: qCalc(qTbl.rows.opm),
        eps: qCalc(qTbl.rows.eps),
        shareholdingQ: shQuarterly,
        shareholdingY: shAnnual,
        pledgePct: null, // Not exposed in unauthenticated Screener HTML; direct link provided
      };
    } catch {}
  }
  return null;
}

async function fetchGoogleNews(query, maxItems = 5) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [];
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      if (items.length >= maxItems) break;
      const block = m[1];
      const titleRaw = decodeXml(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "");
      const link = decodeXml(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] || "");
      const pubDate = decodeXml(block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || "");
      const source = decodeXml(block.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || "");
      // Clean trailing " - Publisher" from Google News title
      const title = source && titleRaw.endsWith(` - ${source}`) ? titleRaw.slice(0, -(` - ${source}`).length) : titleRaw;
      const dt = pubDate ? new Date(pubDate) : null;
      items.push({
        title,
        source: source || "News",
        link,
        date: dt && !isNaN(dt) ? dt.toISOString().slice(0, 10) : "",
        ts: dt && !isNaN(dt) ? dt.getTime() : 0,
        sentiment: sentimentOf(title),
      });
    }
    return items.sort((a, b) => b.ts - a.ts);
  } catch {
    return [];
  }
}

async function fetchNiftyPivotMatrix() {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent("^NSEI")}?range=10y&interval=1d`;
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) return null;
  const r = (await res.json())?.chart?.result?.[0];
  if (!r?.timestamp?.length) return null;

  const ts = r.timestamp, q = r.indicators?.quote?.[0] || {};
  const byDate = new Map();
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(h) || !Number.isFinite(l)) continue;
    const ist = new Date((ts[i] + 5.5 * 3600) * 1000);
    const key = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
    const prev = byDate.get(key);
    if (!prev) byDate.set(key, { key, o: round2(Number(o ?? c)), h: round2(Number(h)), l: round2(Number(l)), c: round2(Number(c)), ts: ts[i] });
    else byDate.set(key, { key, o: prev.o, h: round2(Math.max(prev.h, Number(h))), l: round2(Math.min(prev.l, Number(l))), c: ts[i] >= prev.ts ? round2(Number(c)) : prev.c, ts: Math.max(prev.ts, ts[i]) });
  }
  const dailyAll = Array.from(byDate.values()).sort((a, b) => a.key.localeCompare(b.key)).map(({ ts: _, ...rest }) => rest);
  if (dailyAll.length < 30) return null;

  const cam = (bars) => {
    const h = Math.max(...bars.map((b) => b.h));
    const l = Math.min(...bars.map((b) => b.l));
    const c = bars.at(-1).c;
    const rng = h - l;
    return {
      s4: round2(c - rng * 0.55), s3: round2(c - rng * 0.275),
      pivot: round2((h + l + c) / 3),
      r3: round2(c + rng * 0.275), r4: round2(c + rng * 0.55),
      h: round2(h), l: round2(l), c: round2(c),
    };
  };

  const evaluatePivot = (bars, level, isSupport) => {
    let firstHitDate = null, lastHitDate = null, firstCrossDate = null, firstTurnDate = null, hitDays = 0;
    let extreme = null;
    for (const b of bars) {
      const hit = isSupport ? b.l <= level : b.h >= level;
      const cross = isSupport ? b.c < level : b.c > level;
      if (hit) {
        if (!firstHitDate) firstHitDate = b.key;
        lastHitDate = b.key;
        hitDays++;
        const ex = isSupport ? b.l : b.h;
        if (extreme == null || (isSupport ? ex < extreme : ex > extreme)) extreme = ex;
      }
      if (cross && !firstCrossDate) firstCrossDate = b.key;
      if (firstHitDate && !firstTurnDate) {
        const turned = isSupport ? b.c > level : b.c < level;
        if (turned) firstTurnDate = b.key;
      }
    }
    const close = bars.at(-1).c;
    const status = !firstHitDate
      ? "untouched"
      : firstCrossDate
        ? (isSupport ? (close > level ? "reclaimed" : "crossed_below") : (close < level ? "rejected" : "crossed_above"))
        : "touched";
    return {
      level,
      hit: Boolean(firstHitDate),
      firstHitDate,
      firstCrossDate,
      firstTurnDate,
      lastHitDate,
      hitDays,
      extreme: extreme != null ? round2(extreme) : null,
      closeVsLevelPct: round2(((close - level) / level) * 100),
      status,
    };
  };

  const buildPeriod = (key, sourceKey, prevBars, curBars) => {
    const levels = cam(prevBars);
    const close = curBars.at(-1).c;
    const high = Math.max(...curBars.map((b) => b.h));
    const low = Math.min(...curBars.map((b) => b.l));
    return {
      key,
      sourceKey,
      tradingDays: curBars.length,
      open: curBars[0].o,
      high: round2(high),
      low: round2(low),
      close: round2(close),
      levels,
      pivots: {
        R4: evaluatePivot(curBars, levels.r4, false),
        R3: evaluatePivot(curBars, levels.r3, false),
        S3: evaluatePivot(curBars, levels.s3, true),
        S4: evaluatePivot(curBars, levels.s4, true),
      },
    };
  };

  // Group daily bars by month and by year
  const byMonth = new Map();
  const byYear = new Map();
  for (const b of dailyAll) {
    const mk = b.key.slice(0, 7);
    const yk = b.key.slice(0, 4);
    if (!byMonth.has(mk)) byMonth.set(mk, []);
    byMonth.get(mk).push(b);
    if (!byYear.has(yk)) byYear.set(yk, []);
    byYear.get(yk).push(b);
  }

  const mKeys = Array.from(byMonth.keys()).sort();
  const monthlyPeriods = {};
  for (let i = 1; i < mKeys.length; i++) {
    const pk = mKeys[i - 1], ck = mKeys[i];
    const pBars = byMonth.get(pk), cBars = byMonth.get(ck);
    if (pBars.length >= 10 && cBars.length >= 1) {
      monthlyPeriods[ck] = buildPeriod(ck, pk, pBars, cBars);
    }
  }

  const yKeys = Array.from(byYear.keys()).sort();
  const yearlyPeriods = {};
  for (let i = 1; i < yKeys.length; i++) {
    const pk = yKeys[i - 1], ck = yKeys[i];
    const pBars = byYear.get(pk), cBars = byYear.get(ck);
    if (pBars.length >= 200 && cBars.length >= 1) {
      yearlyPeriods[ck] = buildPeriod(ck, pk, pBars, cBars);
    }
  }

  const latestDate = dailyAll.at(-1).key;
  const activeMonth = latestDate.slice(0, 7);
  const activeYear = latestDate.slice(0, 4);
  const availableMonthlyYears = Array.from(new Set(Object.keys(monthlyPeriods).map((k) => k.slice(0, 4)))).sort().reverse();
  const availableYears = Object.keys(yearlyPeriods).sort();

  return {
    symbol: "NIFTY 50",
    lastDate: latestDate,
    latestClose: dailyAll.at(-1).c,
    activeMonth,
    activeYear,
    availableMonthlyYears,
    availableYears,
    monthlyPeriods,
    yearlyPeriods,
  };
}

async function runPool(items, concurrency, fn) {
  const out = new Array(items.length); let idx = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (idx < items.length) { const i = idx++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

async function main() {
  const lists = getFilteredStocks();
  const uniqueMap = new Map();
  for (const s of [...lists.monthly, ...lists.annual]) {
    if (!uniqueMap.has(s.symbol)) uniqueMap.set(s.symbol, { symbol: s.symbol, companyName: s.companyName });
  }
  const uniqueStocks = Array.from(uniqueMap.values());
  console.log(`Synced to Camarilla presets: Monthly=${lists.monthly.length} | Annual=${lists.annual.length} | Unique=${uniqueStocks.length} stocks.`);

  console.log("Fetching Nifty 50 Camarilla Matrix, Macro (Yahoo Finance), NSE Archive CSVs & Macro News...");
  const [niftyMatrix, macro, nse, macroNews] = await Promise.all([
    fetchNiftyPivotMatrix(),
    fetchMacro(),
    fetchNseArchiveSnapshot(lists.monthAsOf),
    fetchGoogleNews("India stock market Nifty Sensex FII DII RBI inflation", 10),
  ]);
  console.log(`  Nifty Matrix: ${niftyMatrix ? `months=${Object.keys(niftyMatrix.monthlyPeriods).length} years=${niftyMatrix.availableYears.length} (${niftyMatrix.availableYears[0]}–${niftyMatrix.availableYears.at(-1)})` : "n/a"} | Macro: ${macro.length} | NSE Indices: ${nse.indices.length} | OI rows: ${nse.participantOI.length} | Ban: ${nse.foBan.length} | Bulk: ${nse.bulkDeals.length} | Block: ${nse.blockDeals.length} | Macro News: ${macroNews.length}`);

  // Cache Screener fundamentals per day so re-runs stay super polite & fast
  const todayIso = new Date().toISOString().slice(0, 10);
  const scrCache = fs.existsSync(SCREENER_CACHE) ? JSON.parse(fs.readFileSync(SCREENER_CACHE, "utf8")) : {};
  const fundamentals = {};
  const newsBySym = {};

  console.log(`Fetching News (Google News RSS) + Fundamentals & Shareholding (Screener.in) for ${uniqueStocks.length} filtered stocks...`);
  let done = 0;
  await runPool(uniqueStocks, 2, async ({ symbol, companyName }) => {
    // News: fresh every run
    const cleanName = (companyName || symbol).replace(/\b(Limited|Ltd\.?|India)\b/gi, "").trim();
    newsBySym[symbol] = await fetchGoogleNews(`${symbol} OR "${cleanName}" NSE stock`, 5);

    // Fundamentals: cached per day to avoid hammering Screener.in
    if (scrCache[symbol]?.fetchedOn === todayIso && scrCache[symbol]?.data) {
      fundamentals[symbol] = scrCache[symbol].data;
    } else {
      await new Promise((r) => setTimeout(r, 420));
      const f = await fetchScreenerFundamentals(symbol);
      if (f) {
        fundamentals[symbol] = f;
        scrCache[symbol] = { fetchedOn: todayIso, data: f };
      } else if (scrCache[symbol]?.data) {
        fundamentals[symbol] = scrCache[symbol].data;
      }
    }
    done++;
    if (done % 10 === 0 || done === uniqueStocks.length) {
      console.log(`  processed ${done}/${uniqueStocks.length} stocks`);
    }
  });
  fs.writeFileSync(SCREENER_CACHE, JSON.stringify(scrCache));

  const foBanSet = new Set(nse.foBan);
  const enrich = (arr, scope) => arr.map((st) => {
    const f = fundamentals[st.symbol] || null;
    const nws = newsBySym[st.symbol] || [];
    const deals = [...nse.bulkDeals, ...nse.blockDeals].filter((d) => d.symbol === st.symbol);
    const pos = nws.filter((n) => n.sentiment === "positive").length;
    const neg = nws.filter((n) => n.sentiment === "negative").length;
    return {
      ...st,
      scope,
      inFoBan: foBanSet.has(st.symbol),
      deals,
      fundamentals: f,
      news: nws,
      newsSentiment: { pos, neg, neu: nws.length - pos - neg },
      links: {
        screener: f?.url || `https://www.screener.in/company/${encodeURIComponent(st.symbol)}/`,
        nse: `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(st.symbol)}`,
        trendlynePledge: `https://trendlyne.com/equity/share-holding/${encodeURIComponent(st.symbol)}/`,
      },
    };
  });

  const monthlySnap = {
    monthKey: lists.monthKey,
    label: lists.monthLabel,
    dataAsOf: lists.monthAsOf,
    generatedAt: new Date().toISOString(),
    macro,
    nse,
    macroNews,
    stocks: enrich(lists.monthly, "monthly"),
  };
  const annualSnap = {
    year: lists.yearKey,
    label: lists.yearLabel,
    dataAsOf: lists.yearAsOf,
    generatedAt: new Date().toISOString(),
    macro,
    nse,
    macroNews,
    stocks: enrich(lists.annual, "annual"),
  };

  fs.writeFileSync(path.join(ARCHIVE_MO, `${lists.monthKey}.json`), JSON.stringify(monthlySnap, null, 2));
  fs.writeFileSync(path.join(ARCHIVE_YR, `${lists.yearKey}.json`), JSON.stringify(annualSnap, null, 2));

  // Build unified offline JS bundle from all saved monthly & annual archives
  const moFiles = fs.readdirSync(ARCHIVE_MO).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort().reverse();
  const yrFiles = fs.readdirSync(ARCHIVE_YR).filter((f) => /^\d{4}\.json$/.test(f)).sort().reverse();
  const months = {}, years = {};
  const moManifest = [], yrManifest = [];
  for (const f of moFiles) {
    const s = JSON.parse(fs.readFileSync(path.join(ARCHIVE_MO, f), "utf8"));
    months[s.monthKey] = s;
    moManifest.push({ key: s.monthKey, label: s.label, dataAsOf: s.dataAsOf, stockCount: s.stocks.length, isActive: s.monthKey === lists.monthKey });
  }
  for (const f of yrFiles) {
    const s = JSON.parse(fs.readFileSync(path.join(ARCHIVE_YR, f), "utf8"));
    years[s.year] = s;
    yrManifest.push({ key: s.year, label: s.label, dataAsOf: s.dataAsOf, stockCount: s.stocks.length, isActive: s.year === lists.yearKey });
  }

  const fundCount = Object.keys(fundamentals).length;
  const bundle = {
    activeMonth: lists.monthKey,
    activeYear: lists.yearKey,
    generatedAt: new Date().toISOString(),
    uniqueStocks: uniqueStocks.length,
    fundamentalsCovered: fundCount,
    sources: [
      "Yahoo Finance (Macro / FX / Commodities / VIX)",
      "Official NSE Archives (Index P/E, FII/DII Participant OI, F&O Ban, Bulk/Block Deals)",
      "Screener.in Public Pages (Fundamentals, Quarterly Results, Shareholding)",
      "Google News RSS (Filtered Stock & Macro Headlines)",
    ],
    moManifest, yrManifest, months, years, niftyMatrix,
  };
  fs.writeFileSync(path.join(DATA_DIR, "intel_data.js"), `window.MARKET_INTEL_DATA = ${JSON.stringify(bundle)};\n`);
  console.log(`Bundle ready: data/intel_data.js | Fundamentals: ${fundCount}/${uniqueStocks.length} | Monthly: ${lists.monthly.length} | Annual: ${lists.annual.length}`);
}

main().catch((e) => { console.error("FATAL:", e); process.exit(1); });
