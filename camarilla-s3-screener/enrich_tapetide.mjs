import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * On-demand Tapetide MCP Fundamental, Ownership, Pledge, Delivery % & News Enrichment.
 * Usage:
 *   node enrich_tapetide.mjs --symbol=SUNPHARMA     (enrich 1 stock = ~4 Tapetide calls)
 *   node enrich_tapetide.mjs --top=15               (enrich top 15 GREEN/shortlisted S3 stocks)
 *
 * Updates BOTH monthly & annual data/enrichment.json caches.
 * Note: Re-run fetch_data.mjs / fetch_annual_data.mjs afterwards to refresh UI bundles.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONTHLY_ENRICH = path.join(__dirname, "data", "enrichment.json");
const ANNUAL_ENRICH = path.join(__dirname, "..", "camarilla-annual-screener", "data", "enrichment.json");
const MONTHLY_ARCHIVE = path.join(__dirname, "data", "archive");

function loadMcpConfig() {
  const envToken = process.env.TAPETIDE_TOKEN;
  if (envToken) return { url: process.env.TAPETIDE_URL || "https://mcp.tapetide.com/mcp", auth: envToken.startsWith("Bearer ") ? envToken : `Bearer ${envToken}` };
  const cfgPath = path.join(process.env.USERPROFILE || process.env.HOME, ".gemini", "config", "mcp_config.json");
  const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  return { url: cfg.mcpServers.tapetide.url, auth: cfg.mcpServers.tapetide.headers.Authorization };
}

function parseMcp(text) {
  const t = text.trim();
  if (t.startsWith("{")) return JSON.parse(t);
  const data = t.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
  return JSON.parse(data.join("\n"));
}

class Client {
  constructor(url, auth) { this.url = url; this.auth = auth; this.sid = null; this.id = 1; }
  async post(body) {
    const h = { Authorization: this.auth, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (this.sid) h["Mcp-Session-Id"] = this.sid;
    const r = await fetch(this.url, { method: "POST", headers: h, body: JSON.stringify(body) });
    if (r.headers.get("mcp-session-id")) this.sid = r.headers.get("mcp-session-id");
    const txt = await r.text();
    return txt.trim() ? parseMcp(txt) : null;
  }
  async init() {
    await this.post({ jsonrpc: "2.0", id: this.id++, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "enrich-tapetide", version: "1.0" } } });
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => {});
  }
  async call(name, args) {
    const resp = await this.post({ jsonrpc: "2.0", id: this.id++, method: "tools/call", params: { name, arguments: args } });
    const raw = resp?.result?.content?.find((c) => c.type === "text")?.text?.trim() || "";
    if (!raw.startsWith("{") && !raw.startsWith("[")) throw new Error(raw.slice(0, 220));
    return JSON.parse(raw);
  }
}

async function enrichOne(client, sym, existing = {}) {
  const out = { ...existing, source: "Tapetide MCP", updatedAt: new Date().toISOString().slice(0, 10) };

  // 1) Tapetide Score (0-100 deterministic fundamental/quality score + red flags)
  const score = await client.call("get_tapetide_score", { symbol: sym }).catch(() => null);
  if (score) {
    out.tapetideScore = score.score ?? score.total_score ?? score.data?.score ?? null;
    out.tapetideBand = score.band ?? score.data?.band ?? null;
    out.redFlags = score.red_flags ?? score.data?.red_flags ?? [];
  }

  // 2) Latest quarterly financial health (YoY PAT / OPM trend)
  const fin = await client.call("get_company_profile", { symbol: sym, include: ["ratings"] }).catch(() => null);
  const qg = fin?.data?.quarterly_growth;
  if (qg) {
    out.earningsStatus = qg.net_profit_yoy >= 10 && qg.sales_yoy >= 5 ? "Growing"
      : qg.net_profit_yoy < -10 ? "Contracting" : "Mixed";
    out.patYoYPct = qg.net_profit_yoy ?? null;
    out.salesYoYPct = qg.sales_yoy ?? null;
    out.latestQuarter = qg.latest_quarter ?? null;
  }
  if (fin?.ratings?.data) {
    out.analystBuyPct = fin.ratings.data.percent_buy ?? null;
    out.analystTotal = fin.ratings.data.total_ratings ?? null;
  }

  // 3) Promoter pledge governance check
  const pledge = await client.call("get_promoter_pledge", { symbol: sym }).catch(() => null);
  const latestPledge = pledge?.data?.[0]?.pledge_pct ?? pledge?.history?.[0]?.pledge_pct ?? null;
  if (latestPledge != null) out.promoterPledgePct = Number(latestPledge);

  // 4) News & Events sentiment summary
  const events = await client.call("get_stock_events", { symbol: sym, type: "news" }).catch(() => null);
  const newsArr = events?.news || events?.data?.news || [];
  if (newsArr.length) {
    out.newsSummary = newsArr.slice(0, 3).map((n) => ({
      title: n.title || n.headline,
      sentiment: n.sentiment || "neutral",
      date: (n.published_at || n.date || "").slice(0, 10),
    }));
  }

  // Traffic-light fundamental verdict
  const hasRed = (out.redFlags?.length > 0) || (out.promoterPledgePct >= 25) || (out.earningsStatus === "Contracting");
  const isGreen = out.earningsStatus === "Growing" && (!out.promoterPledgePct || out.promoterPledgePct < 10) && (!out.redFlags?.length);
  out.verdict = hasRed ? "RED" : isGreen ? "GREEN" : "AMBER";
  return out;
}

async function main() {
  const symArg = process.argv.find((a) => a.startsWith("--symbol="));
  const topArg = process.argv.find((a) => a.startsWith("--top="));
  const enrichMap = fs.existsSync(MONTHLY_ENRICH) ? JSON.parse(fs.readFileSync(MONTHLY_ENRICH, "utf8")) : {};

  let targets = [];
  if (symArg) {
    targets = symArg.split("=")[1].split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  } else {
    const n = topArg ? Number(topArg.split("=")[1]) : 15;
    const files = fs.readdirSync(MONTHLY_ARCHIVE).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort().reverse();
    if (!files.length) throw new Error("Run fetch_data.mjs first.");
    const snap = JSON.parse(fs.readFileSync(path.join(MONTHLY_ARCHIVE, files[0]), "utf8"));
    targets = snap.rows.slice(0, n).map((r) => r.symbol);
  }

  const { url, auth } = loadMcpConfig();
  const client = new Client(url, auth);
  await client.init();
  console.log(`Enriching ${targets.length} shortlisted stock(s) via Tapetide MCP...`);

  for (const sym of targets) {
    try {
      await new Promise((r) => setTimeout(r, 350));
      enrichMap[sym] = await enrichOne(client, sym, enrichMap[sym]);
      console.log(`  ✓ ${sym}: verdict=${enrichMap[sym].verdict} earnings=${enrichMap[sym].earningsStatus ?? "n/a"} score=${enrichMap[sym].tapetideScore ?? "n/a"}`);
    } catch (e) {
      console.warn(`  ✗ ${sym}: ${e.message}`);
      if (/quota|free.*calls|limit/i.test(e.message)) { console.warn("Stopping cleanly due to Tapetide quota limit."); break; }
    }
  }

  fs.writeFileSync(MONTHLY_ENRICH, JSON.stringify(enrichMap, null, 2));
  fs.writeFileSync(ANNUAL_ENRICH, JSON.stringify(enrichMap, null, 2));
  console.log("Saved enrichment cache to BOTH monthly & annual dashboards! Re-run fetch_data.mjs / fetch_annual_data.mjs to rebuild UI bundles.");
}

main().catch((e) => { console.error("FATAL:", e); process.exit(1); });
