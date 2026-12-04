// Ask TailScout — plain language scouting. The user types what they want
// in words ("safe tokens under $1M, not a pump"), a deterministic parser
// turns it into criteria, and the trending 25 are filtered against them.
// Every match carries the reason it matched, in the user's language, and
// anything the parser did not recognise is simply ignored, never an
// error. The parser is English keyword based; numbers and units are
// language neutral, and the answers come back fully translated.
//
// Criteria and their rules:
//   scoreMin     "over 70", "score > 60", "at least 75", "safe" (= 70)
//   fdvMax       "under $1M", "below 500k", "small cap", "micro cap" (= $1M)
//   fdvMin       "over $2M"
//   liqMin       "at least $50K liquidity", "liquid", "deep liquidity" (= $100K)
//   volHigh      "high volume"      volume24 at least $500K
//   volRising    "rising volume"    turnover rule: 24h volume is at least
//                                   3 times the pool liquidity, the pool
//                                   trades several times its own size a
//                                   day, a plain sign of rising interest
//   steady       "not a pump", "no pumps", "steady"
//                                   24h change at most 300, 1h at most 50
//   fresh        "new", "fresh"     pool younger than 24 hours
//   established  "established", "older"   pool older than 7 days
//   twoSided     "two sided", "real trading"
//                                   buy sell ratio inside 0.8 to 1.6
//   distributed  "well distributed", "no whales"
//                                   top 10 holders at most 40%, and only
//                                   tokens that HAVE holder data can match
import { buildFeed } from "./feed.js";
import { tr } from "./i18n.js";

const money = (n) => n == null || !isFinite(n) ? "$0" : n >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? "$" + (n / 1e3).toFixed(1) + "K" : "$" + n.toFixed(0);
const signedPct = (n) => (n >= 0 ? "+" : "") + (n ?? 0).toFixed(1) + "%";

function amountValue(num, suffix) {
  const v = parseFloat(String(num).replace(/,/g, ""));
  if (!isFinite(v)) return null;
  if (suffix === "k") return v * 1e3;
  if (suffix === "m") return v * 1e6;
  return v;
}

export function parseAskQuery(query) {
  const q = " " + String(query ?? "").toLowerCase() + " ";
  const c = {};
  const floor = (key, v) => { if (v != null && (c[key] == null || v > c[key])) c[key] = v; };
  const cap = (key, v) => { if (v != null && (c[key] == null || v < c[key])) c[key] = v; };

  // Numeric mentions: classify each by the words around it.
  let explicitLiq = false;
  const mentionRe = /\$?\s*(\d[\d,]*(?:\.\d+)?)\s*([km])?\b/g;
  let m;
  while ((m = mentionRe.exec(q)) !== null) {
    const value = amountValue(m[1], m[2]);
    if (value == null) continue;
    const before = q.slice(Math.max(0, m.index - 22), m.index);
    const after = q.slice(m.index + m[0].length, m.index + m[0].length + 14);
    const moneyLike = m[0].includes("$") || !!m[2] || value >= 10000;
    const isCap = /\b(under|below|less|max|maximum|smaller)\b/.test(before);
    const isFloor = /\b(over|above|at least|more|min|minimum|greater)\b/.test(before) || before.includes(">");
    if (/liquid/.test(after) || /\bliquid/.test(before)) {
      if (isFloor || !isCap) { floor("liqMin", value); explicitLiq = true; }
      continue;
    }
    if (/\bscore\b/.test(before)) { floor("scoreMin", Math.round(value)); continue; }
    if (isCap && moneyLike) { cap("fdvMax", value); continue; }
    if (isFloor && moneyLike) { floor("fdvMin", value); continue; }
    if (isFloor && !moneyLike && value <= 100) { floor("scoreMin", Math.round(value)); continue; }
    // A bare amount with a size word nearby reads as an FDV cap.
    if (moneyLike && /\b(fdv|cap|size|worth)\b/.test(before + after)) cap("fdvMax", value);
  }

  // Keyword criteria.
  if (/\bsafe\b/.test(q)) floor("scoreMin", 70);
  if (/\b(small|micro)\s?cap\b/.test(q)) cap("fdvMax", 1_000_000);
  // A bare liquidity mention means "properly liquid", a $100K floor,
  // unless an explicit amount was already parsed above.
  if (!explicitLiq && /\bliquid/.test(q)) floor("liqMin", 100_000);
  if (/\bhigh volume\b/.test(q)) c.volHigh = true;
  if (/\brising volume\b/.test(q)) c.volRising = true;
  if (/\bnot a pump\b/.test(q) || /\bno pumps?\b/.test(q) || /\bsteady\b/.test(q)) c.steady = true;
  if (/\bfresh\b/.test(q) || /\bnew\b/.test(q)) c.fresh = true;
  if (/\bestablished\b/.test(q) || /\bolder\b/.test(q)) c.established = true;
  if (/\btwo[\s-]?sided\b/.test(q) || /\breal trading\b/.test(q)) c.twoSided = true;
  if (/\bwell distributed\b/.test(q) || /\bno whales\b/.test(q) || /\bdistributed\b/.test(q)) c.distributed = true;
  return c;
}

function buySellRatio(t) {
  const b = t.buys24 ?? 0, s = t.sells24 ?? 0;
  return s > 0 ? b / s : (b > 0 ? Infinity : 0);
}

function ageMs(t) {
  return t.createdAt ? Date.now() - new Date(t.createdAt).getTime() : null;
}

// Each checker returns a match reason string, or null when the token
// fails that criterion. Order here is the canonical understood order.
const CHECKS = [
  ["scoreMin", (t, v, lang) => t.score >= v ? tr(lang, "ask_m_score", { score: t.score, min: v }) : null,
    (v, lang) => tr(lang, "ask_u_score", { min: v })],
  ["fdvMax", (t, v, lang) => t.fdvUsd != null && t.fdvUsd <= v ? tr(lang, "ask_m_fdv_under", { amt: money(t.fdvUsd), cap: money(v) }) : null,
    (v, lang) => tr(lang, "ask_u_fdv_under", { amt: money(v) })],
  ["fdvMin", (t, v, lang) => t.fdvUsd != null && t.fdvUsd >= v ? tr(lang, "ask_m_fdv_over", { amt: money(t.fdvUsd), floor: money(v) }) : null,
    (v, lang) => tr(lang, "ask_u_fdv_over", { amt: money(v) })],
  ["liqMin", (t, v, lang) => t.liquidityUsd >= v ? tr(lang, "ask_m_liq", { amt: money(t.liquidityUsd), min: money(v) }) : null,
    (v, lang) => tr(lang, "ask_u_liq", { amt: money(v) })],
  ["volHigh", (t, v, lang) => t.volume24 >= 500_000 ? tr(lang, "ask_m_vol_high", { amt: money(t.volume24) }) : null,
    (v, lang) => tr(lang, "ask_u_vol_high")],
  ["volRising", (t, v, lang) => {
    const turn = t.liquidityUsd > 0 ? t.volume24 / t.liquidityUsd : 0;
    return turn >= 3 ? tr(lang, "ask_m_vol_rising", { x: turn.toFixed(1) }) : null;
  }, (v, lang) => tr(lang, "ask_u_vol_rising")],
  ["steady", (t, v, lang) => (t.change24 ?? 0) <= 300 && (t.change1h ?? 0) <= 50 ? tr(lang, "ask_m_steady", { chg: signedPct(t.change24) }) : null,
    (v, lang) => tr(lang, "ask_u_steady")],
  ["fresh", (t, v, lang) => {
    const a = ageMs(t);
    return a != null && a < 8.64e7 ? tr(lang, "ask_m_fresh", { h: (a / 3.6e6).toFixed(1) }) : null;
  }, (v, lang) => tr(lang, "ask_u_fresh")],
  ["established", (t, v, lang) => {
    const a = ageMs(t);
    return a != null && a > 7 * 8.64e7 ? tr(lang, "ask_m_established", { d: (a / 8.64e7).toFixed(0) }) : null;
  }, (v, lang) => tr(lang, "ask_u_established")],
  ["twoSided", (t, v, lang) => {
    const r = buySellRatio(t);
    return r >= 0.8 && r <= 1.6 ? tr(lang, "ask_m_two_sided", { ratio: r.toFixed(2) }) : null;
  }, (v, lang) => tr(lang, "ask_u_two_sided")],
  ["distributed", (t, v, lang) => t.top10HolderPct != null && t.top10HolderPct <= 40 ? tr(lang, "ask_m_distributed", { pct: t.top10HolderPct.toFixed(0) }) : null,
    (v, lang) => tr(lang, "ask_u_distributed")],
];

export async function askTokens(query, lang = "en", tokens = null) {
  const criteria = parseAskQuery(query);
  const active = CHECKS.filter(([key]) => criteria[key] != null && criteria[key] !== false);
  const understood = active.map(([key, , label]) => label(criteria[key], lang));
  const list = tokens ?? await buildFeed(lang);
  const matches = [];
  if (active.length) {
    for (const t of list) {
      const reasons = [];
      let ok = true;
      for (const [key, check] of active) {
        const r = check(t, criteria[key], lang);
        if (r == null) { ok = false; break; }
        reasons.push(r);
      }
      if (ok) matches.push({ ...t, matchReasons: reasons });
    }
  }
  return {
    query: String(query ?? ""), understood, matches,
    scanned: list.length, noCriteria: active.length === 0,
  };
}
