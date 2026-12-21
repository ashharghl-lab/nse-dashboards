// Official NSE Bhavcopy gap-filler: appends recent completed trading days
// whenever Yahoo Finance returns null/stale bars after market close.
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36";

function getRecentWeekdaysIST(daysBack = 7) {
  const out = [];
  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
  for (let d = daysBack; d >= 0; d--) {
    const dt = new Date(nowIst.getTime() - d * 86400 * 1000);
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const iso = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
    out.push(iso);
  }
  return out;
}

export async function fetchMissingBhavcopyDays(latestYahooDate, daysBack = 7) {
  const candidates = getRecentWeekdaysIST(daysBack).filter((iso) => !latestYahooDate || iso > latestYahooDate);
  const days = [];
  for (const iso of candidates) {
    const [y, m, d] = iso.split("-");
    const url = `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${d}${m}${y}.csv`;
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
      if (!res.ok) continue; // holiday or not published yet
      const txt = await res.text();
      const lines = txt.split(/\r?\n/).slice(1);
      const map = {};
      const delMap = {};
      for (const line of lines) {
        if (!line.trim()) continue;
        const p = line.split(",").map((s) => s.trim());
        const sym = p[0], series = p[1];
        if (!sym || (series !== "EQ" && series !== "BE")) continue;
        if (series === "BE" && map[sym]) continue; // prefer EQ over BE
        const o = Number(p[4]), h = Number(p[5]), l = Number(p[6]), c = Number(p[8]), vol = Number(p[10]);
        const del = p[14] && p[14] !== "-" ? Number(p[14]) : null;
        if (!Number.isFinite(c) || c <= 0 || !Number.isFinite(h) || !Number.isFinite(l)) continue;
        map[sym] = {
          date: iso,
          o: Number.isFinite(o) && o > 0 ? Number(o.toFixed(2)) : Number(c.toFixed(2)),
          h: Number(h.toFixed(2)),
          l: Number(l.toFixed(2)),
          c: Number(c.toFixed(2)),
          rawC: Number(c.toFixed(2)),
          vol: Number.isFinite(vol) ? Math.round(vol) : 0,
          delPct: Number.isFinite(del) ? del : null,
        };
        if (Number.isFinite(del)) delMap[sym] = del;
      }
      if (Object.keys(map).length > 500) {
        days.push({ date: iso, rows: map, delMap });
      }
    } catch { /* skip transiently unreachable day */ }
  }
  return days;
}

export function patchDailyRecordsWithBhavcopy(records, bhavDays, nseDelByDate = null) {
  let patchedBars = 0;
  for (const day of bhavDays) {
    if (nseDelByDate && !nseDelByDate[day.date]) nseDelByDate[day.date] = day.delMap;
    for (const rec of records) {
      const row = day.rows[rec.symbol];
      if (!row) continue;
      if (rec.bars.some((b) => b.date === day.date)) continue;
      rec.bars.push({ date: day.date, o: row.o, h: row.h, l: row.l, c: row.c, rawC: row.rawC, vol: row.vol });
      patchedBars++;
    }
  }
  if (patchedBars > 0) {
    for (const rec of records) rec.bars.sort((a, b) => a.date.localeCompare(b.date));
  }
  return patchedBars;
}

export function patchMonthlyRecordsWithBhavcopy(records, bhavDays) {
  let patched = 0;
  for (const day of bhavDays) {
    const mk = day.date.slice(0, 7);
    for (const rec of records) {
      const row = day.rows[rec.symbol];
      if (!row) continue;
      const existing = rec.bars.find((b) => b.key === mk);
      if (existing) {
        existing.h = Math.max(existing.h, row.h);
        existing.l = Math.min(existing.l, row.l);
        existing.c = row.c;
      } else {
        rec.bars.push({ key: mk, o: row.o, h: row.h, l: row.l, c: row.c, vol: row.vol, ts: Date.now() / 1000 });
      }
      if (!rec.lastTradeDate || day.date > rec.lastTradeDate) rec.lastTradeDate = day.date;
      patched++;
    }
  }
  return patched;
}
