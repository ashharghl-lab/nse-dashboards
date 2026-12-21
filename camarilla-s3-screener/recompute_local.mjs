import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clamp, round2, rebuildBundle } from "./fetch_data.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARCHIVE_DIR = path.join(__dirname, "data", "archive");
const DATA_DIR = path.join(__dirname, "data");

// Upgrade existing archived JSON snapshots in-place to include S4 triggers & S4→S3 double reversals
// (Zero API calls needed — uses the full OHLCV already saved inside each row's daily map!)
function upgradeSnapshot(snap) {
  const dates = snap.tradingDates;
  const rows = [];

  for (const r of snap.rows) {
    const s3 = r.levels.s3;
    const s4 = r.levels.s4;
    const r3 = r.levels.r3;
    const prevC = r.prevMonth.c;

    // Reconstruct chronological bars from daily map
    const currBars = dates
      .map((dt) => (r.daily[dt] ? { date: dt, ...r.daily[dt] } : null))
      .filter(Boolean);
    if (!currBars.length) continue;

    let s3CrossIdx = -1, s3TouchIdx = -1;
    let s4CrossIdx = -1, s4TouchIdx = -1;
    const allTriggers = [];

    for (let i = 0; i < currBars.length; i++) {
      const b = currBars[i];
      const priorC = i === 0 ? prevC : currBars[i - 1].c;
      const xS3 = priorC < s3 && b.c >= s3;
      const tS3 = b.l <= s3 && b.c >= s3;
      const xS4 = priorC < s4 && b.c >= s4;
      const tS4 = b.l <= s4 && b.c >= s4;

      if (xS3 && s3CrossIdx === -1) s3CrossIdx = i;
      if (tS3 && s3TouchIdx === -1) s3TouchIdx = i;
      if (xS4 && s4CrossIdx === -1) s4CrossIdx = i;
      if (tS4 && s4TouchIdx === -1) s4TouchIdx = i;

      if (xS4 || tS4) allTriggers.push({ date: b.date, level: "S4", type: xS4 ? "cross" : "touch", close: round2(b.c) });
      if (xS3 || tS3) allTriggers.push({ date: b.date, level: "S3", type: xS3 ? "cross" : "touch", close: round2(b.c) });
    }

    const s3Idx = s3CrossIdx !== -1 ? s3CrossIdx : s3TouchIdx;
    const s4Idx = s4CrossIdx !== -1 ? s4CrossIdx : s4TouchIdx;
    if (s3Idx === -1 && s4Idx === -1) continue;

    const hasS3 = s3Idx !== -1;
    const hasS4 = s4Idx !== -1;
    const s3Type = s3CrossIdx !== -1 ? "cross" : hasS3 ? "touch" : null;
    const s4Type = s4CrossIdx !== -1 ? "cross" : hasS4 ? "touch" : null;
    const s3Date = hasS3 ? currBars[s3Idx].date : null;
    const s4Date = hasS4 ? currBars[s4Idx].date : null;
    const isDoubleReversal = hasS4 && hasS3 && s4Idx <= s3Idx;

    // Earliest reversal entry wins as primary anchor for day-by-day return %
    const primaryLevel = hasS4 && (!hasS3 || s4Idx < s3Idx) ? "S4" : "S3";
    const primaryIdx = primaryLevel === "S4" ? s4Idx : s3Idx;
    const triggerBar = currBars[primaryIdx];
    const triggerType = primaryLevel === "S4" ? s4Type : s3Type;
    const triggerClose = triggerBar.c;
    const latestBar = currBars[currBars.length - 1];
    const supportLine = primaryLevel === "S4" ? s4 : s3;

    const s3Close = hasS3 ? currBars[s3Idx].c : null;
    const s4Close = hasS4 ? currBars[s4Idx].c : null;
    const s3RetPct = hasS3 ? round2(((latestBar.c - s3Close) / s3Close) * 100) : null;
    const s4RetPct = hasS4 ? round2(((latestBar.c - s4Close) / s4Close) * 100) : null;

    const daily = {};
    let daysTracked = 0, daysHeldAbove = 0;
    let peakHigh = triggerClose, troughLow = triggerClose;
    let hitR3Date = null;

    for (let i = 0; i < currBars.length; i++) {
      const b = currBars[i];
      const priorC = i === 0 ? prevC : currBars[i - 1].c;
      const isS3TrigDay = b.date === s3Date;
      const isS4TrigDay = b.date === s4Date;
      const isPrimaryTrig = b.date === triggerBar.date;
      const isStrictS3 = priorC < s3 && b.c >= s3;
      const isStrictS4 = priorC < s4 && b.c >= s4;

      if (b.date < triggerBar.date) {
        daily[b.date] = {
          state: b.c < s4 ? "pre_below_s4" : b.c < s3 ? "pre_below_s3" : "pre_above_s3",
          o: b.o, h: b.h, l: b.l, c: b.c, vol: b.vol, delPct: b.delPct, dailyChgPct: b.dailyChgPct,
          retPct: null,
          isTrigger: false, isS3Trigger: isS3TrigDay, isS4Trigger: isS4TrigDay,
          isCross: isStrictS3 || isStrictS4, isS3Cross: isStrictS3, isS4Cross: isStrictS4,
          hitR3: false,
        };
      } else {
        daysTracked++;
        if (b.c >= supportLine) daysHeldAbove++;
        if (b.h > peakHigh) peakHigh = b.h;
        if (b.l < troughLow) troughLow = b.l;
        if (!hitR3Date && b.h >= r3 && b.date > triggerBar.date) hitR3Date = b.date;

        const retPct = isPrimaryTrig ? 0 : round2(((b.c - triggerClose) / triggerClose) * 100);
        daily[b.date] = {
          state: isPrimaryTrig
            ? `trigger_${primaryLevel.toLowerCase()}`
            : b.c >= r3 ? "above_r3"
            : b.c >= s3 ? "above_s3"
            : b.c >= s4 ? "below_s3" : "below_s4",
          o: b.o, h: b.h, l: b.l, c: b.c, vol: b.vol, delPct: b.delPct, dailyChgPct: b.dailyChgPct,
          retPct,
          isTrigger: isPrimaryTrig, isS3Trigger: isS3TrigDay, isS4Trigger: isS4TrigDay,
          isCross: isStrictS3 || isStrictS4, isS3Cross: isStrictS3, isS4Cross: isStrictS4,
          hitR3: b.h >= r3,
        };
      }
    }

    const currentRetPct = round2(((latestBar.c - triggerClose) / triggerClose) * 100);
    const peakRetPct = round2(((peakHigh - triggerClose) / triggerClose) * 100);
    const maxDrawdownPct = round2(((troughLow - triggerClose) / triggerClose) * 100);
    const holdRatePct = daysTracked > 0 ? round2((daysHeldAbove / daysTracked) * 100) : 0;
    const distToR3Pct = round2(((r3 - latestBar.c) / latestBar.c) * 100);
    const distToS3Pct = round2(((latestBar.c - s3) / s3) * 100);
    const distToS4Pct = round2(((latestBar.c - s4) / s4) * 100);

    let status = "Holding S3";
    if (hitR3Date && latestBar.c >= s3) status = "Hit R3";
    else if (latestBar.c >= s3) status = "Holding S3";
    else if (latestBar.c >= s4) status = hasS4 ? "Holding S4" : "Below S3";
    else status = "Below S4";

    const retScore = clamp(((currentRetPct + 8) / 20) * 35, 0, 35);
    const peakScore = clamp((peakRetPct / 15) * 20, 0, 20);
    const holdScore = clamp((holdRatePct / 100) * 20, 0, 20);
    const delVal = triggerBar.delPct ?? 40;
    const delScore = clamp(((delVal - 25) / 50) * 15, 0, 15);
    const sigBase = triggerType === "cross" ? 7 : 5;
    const sigBonus = isDoubleReversal ? 3 : hasS4 ? 1.5 : 0;
    const sigScore = clamp(sigBase + sigBonus, 0, 10);
    const rankScore = round2(retScore + peakScore + holdScore + delScore + sigScore);

    rows.push({
      ...r,
      primaryLevel,
      triggerLevel: primaryLevel,
      triggerType,
      triggerDate: triggerBar.date,
      triggerClose: round2(triggerClose),
      triggerDelPct: round2(triggerBar.delPct),
      hasS3,
      hasS4,
      isDoubleReversal,
      touchedS4BeforeTrigger: hasS4,
      s3Trigger: hasS3 ? { date: s3Date, type: s3Type, close: round2(s3Close), retPct: s3RetPct, delPct: round2(currBars[s3Idx].delPct) } : null,
      s4Trigger: hasS4 ? { date: s4Date, type: s4Type, close: round2(s4Close), retPct: s4RetPct, delPct: round2(currBars[s4Idx].delPct) } : null,
      triggerCount: allTriggers.length,
      allTriggers,
      currentRetPct,
      peakRetPct,
      maxDrawdownPct,
      daysTracked,
      daysHeldAboveS3: daysHeldAbove,
      holdRatePct,
      distToR3Pct,
      distToS3Pct,
      distToS4Pct,
      hitR3Date,
      status,
      rankScore,
      scoreBreakdown: {
        returnPts: round2(retScore),
        peakPts: round2(peakScore),
        holdPts: round2(holdScore),
        deliveryPts: round2(delScore),
        signalPts: round2(sigScore),
      },
      daily,
    });
  }

  rows.sort((a, b) => b.rankScore - a.rankScore || b.currentRetPct - a.currentRetPct);
  rows.forEach((r, idx) => { r.rank = idx + 1; });

  const s3Rows = rows.filter((r) => r.hasS3);
  const s4Rows = rows.filter((r) => r.hasS4);
  const doubleRows = rows.filter((r) => r.isDoubleReversal);
  const strictRows = rows.filter((r) => r.triggerType === "cross");
  const holdingS3Count = rows.filter((r) => r.latestClose >= r.levels.s3).length;
  const holdingS4PlusCount = rows.filter((r) => r.latestClose >= r.levels.s4).length;
  const hitR3Count = rows.filter((r) => r.hitR3Date !== null).length;
  const avgRet = rows.length ? round2(rows.reduce((s, r) => s + r.currentRetPct, 0) / rows.length) : 0;
  const avgStrictRet = strictRows.length ? round2(strictRows.reduce((s, r) => s + r.currentRetPct, 0) / strictRows.length) : 0;
  const avgS4Ret = s4Rows.length ? round2(s4Rows.reduce((s, r) => s + (r.s4Trigger.retPct ?? 0), 0) / s4Rows.length) : 0;
  const topPerformer = rows.length ? [...rows].sort((a, b) => b.currentRetPct - a.currentRetPct)[0] : null;
  const worstPerformer = rows.length ? [...rows].sort((a, b) => a.currentRetPct - b.currentRetPct)[0] : null;

  return {
    ...snap,
    universeInfo: {
      mode: "partial_seed",
      label: "62 NSE stocks cached (Nifty 500 + BSE 500 loader ready)",
      scannedCount: 62,
      targetCount: 500,
    },
    summary: {
      totalTracked: rows.length,
      s3TriggerCount: s3Rows.length,
      s4TriggerCount: s4Rows.length,
      doubleReversalCount: doubleRows.length,
      strictCrossCount: strictRows.length,
      touchOnlyCount: rows.length - strictRows.length,
      holdingAboveS3: holdingS3Count,
      holdingAboveS4: holdingS4PlusCount,
      holdingPct: rows.length ? round2((holdingS4PlusCount / rows.length) * 100) : 0,
      holdingS3Pct: rows.length ? round2((holdingS3Count / rows.length) * 100) : 0,
      hitR3Count,
      avgRetPct: avgRet,
      avgStrictRetPct: avgStrictRet,
      avgS4RetPct: avgS4Ret,
      topPerformer: topPerformer ? { symbol: topPerformer.symbol, retPct: topPerformer.currentRetPct } : null,
      worstPerformer: worstPerformer ? { symbol: worstPerformer.symbol, retPct: worstPerformer.currentRetPct } : null,
    },
    rows,
  };
}

const files = fs.readdirSync(ARCHIVE_DIR).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort();
for (const f of files) {
  const full = path.join(ARCHIVE_DIR, f);
  const snap = JSON.parse(fs.readFileSync(full, "utf8"));
  const upgraded = upgradeSnapshot(snap);
  fs.writeFileSync(full, JSON.stringify(upgraded, null, 2), "utf8");
  console.log(`Upgraded ${f}: ${upgraded.summary.totalTracked} stocks | S3=${upgraded.summary.s3TriggerCount} | S4=${upgraded.summary.s4TriggerCount} | S4→S3=${upgraded.summary.doubleReversalCount} | avgRet=${upgraded.summary.avgRetPct}%`);
}

rebuildBundle("2026-12", {
  mode: "partial_seed",
  label: "62 NSE stocks cached (Nifty 500 + BSE 500 ready)",
  scannedCount: 62,
  targetCount: 500,
});
console.log("Rebuilt data/dashboard_data.js and data/manifest.json!");
