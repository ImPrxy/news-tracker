/**
 * Public-page watch. HTML + same-site JS only.
 * First successful fetch is a baseline (no alerts). Later diffs become stories.
 */
import { createHash } from "node:crypto";
import { stripHtml } from "./parse.mjs";
import { WATCHES } from "./watches.mjs";
import { getWatchState, setWatchState, setFeedStatus, upsertStories, getMeta, setMeta } from "./db.mjs";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SEC_CH_UA = `"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"`;
const HTML_ACCEPT =
  "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8";
const TIMEOUT_MS = 12_000;
const BACKOFF_MIN_MS = 15 * 60 * 1000;
const BACKOFF_MAX_MS = 30 * 60 * 1000;
const BACKOFF_CAP_MS = 2 * 60 * 60 * 1000;
const MAX_HTML = 2_000_000;
const MAX_SCRIPT = 1_500_000;
const MAX_SCRIPTS = 16;
const MAX_SCRIPTS_GOV = 6;
const SCRIPT_CONCURRENCY = 3;
const CONCURRENCY = 2;
const SEEN_CAP = 8000;

const SKIP_HOST =
  /google-analytics|googletagmanager|doubleclick|googlesyndication|gstatic\.com|googleapis\.com|facebook\.net|connect\.facebook|hotjar|segment\.com|cloudflareinsights|recaptcha|newrelic|sentry\.io|datadoghq|cookiebot|onetrust|optimizely|tiktok|twitter\.com|x\.com\/analytics/i;

const BOILER =
  /^(accept all|reject all|cookie settings|privacy policy|terms of (use|service)|sign in|log in|subscribe|search|close|menu|home)$/i;

/** CSS class tokens and selector crumbs — not English periods (keep NASA / Neuralink copy). */
const CSS_ISH =
  /menu-item|sqs-block|field--name|views-|block-views|usa-link|SocialLinks-link|gsap-marker|ui-datepicker|display-block|settings-tray/;
const CSS_SELECTOR_MARK = /^[.#]|(?:^|[\s,])[.#][a-zA-Z_-]/;
const CSS_SELECTOR_LIST = /,.*\{| , \.|^[.#a-z].*,\s*[.#a-z]/;
const FRAMEWORK_DEVTOOLS =
  /ArrowUp|PageUp|NumLock|@@toPrimitive|Invalid XML|once ID must|Element not found|Failed to parse import map|hydratefallback|reactrouter\.com|Sidecar:|is invalid for option|Invalid string\. Length/;
const ROBOTS_META = /index,\s*follow|max-image-preview|max-snippet|max-video-preview/;
const TRUNCATED_CONTRACTION = /\b(couldn|don|won|haven|didn|isn|wouldn|can|won)\s*$/i;
const KEYBOARD_ONLY = /^(ArrowUp|ArrowDown|PageUp|PageDown|NumLock|Enter|Escape)$/;
const CLASS_TOKEN_SOUP = /[a-z]+-[a-z]+-[a-z]+/;
const PUMP_MEME_IGNORE =
  /green candles|you sell you|dearest allie|bro the cat|solanacat|shoebill|wallahi|retarded by solana|best thesis|jimothy/i;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  }
  const n = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: n }, worker));
  return out;
}

function sha(s) {
  return createHash("sha256").update(s).digest("hex");
}

function registrable(host) {
  const h = String(host || "").toLowerCase().replace(/^www\./, "");
  const parts = h.split(".").filter(Boolean);
  if (parts.length <= 2) return h;
  if (h.endsWith(".gov") || h.endsWith(".mil")) return parts.slice(-2).join(".");
  const sld = parts.slice(-2)[0];
  const tld = parts.slice(-1)[0];
  if (tld.length === 2 && sld.length <= 3 && parts.length >= 3) return parts.slice(-3).join(".");
  return parts.slice(-2).join(".");
}

function sameSite(pageUrl, raw) {
  try {
    const page = new URL(pageUrl);
    const script = new URL(raw, pageUrl);
    if (script.protocol !== "http:" && script.protocol !== "https:") return false;
    if (SKIP_HOST.test(script.hostname)) return false;
    return registrable(page.hostname) === registrable(script.hostname);
  } catch {
    return false;
  }
}

function isChallenge(html, status) {
  if (status === 401 || status === 403 || status === 407) return true;
  return /just a moment|cf-browser-verification|cf-challenge|attention required|enable javascript and cookies|pardon our interruption|checking your browser|verify you are (a )?human|why have i been blocked|<title>[^<]*(access denied|attention required|just a moment)/i.test(html || "");
}

function isBlockedError(err) {
  if (!err) return false;
  if (err.blocked) return true;
  if (err.httpStatus === 403) return true;
  return /blocked|challenge/i.test(String(err.message || ""));
}

function browserHeaders({ accept, dest = "document", referer } = {}) {
  const navigate = dest === "document";
  const headers = {
    "User-Agent": UA,
    Accept: accept,
    "Accept-Language": "en-US,en;q=0.9",
    "Cache-Control": "max-age=0",
    "Sec-CH-UA": SEC_CH_UA,
    "Sec-CH-UA-Mobile": "?0",
    "Sec-CH-UA-Platform": '"Windows"',
    "Sec-Fetch-Dest": dest,
    "Sec-Fetch-Mode": navigate ? "navigate" : "no-cors",
    "Sec-Fetch-Site": navigate ? "none" : "same-origin",
  };
  if (navigate) {
    headers["Upgrade-Insecure-Requests"] = "1";
    headers["Sec-Fetch-User"] = "?1";
  }
  if (referer) headers.Referer = referer;
  return headers;
}

function backoffMetaKey(sourceId) {
  return `watch_backoff:${sourceId}`;
}

function readWatchBackoff(db, sourceId) {
  try {
    const raw = getMeta(db, backoffMetaKey(sourceId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

function watchNextOkAt(db, sourceId) {
  const rec = readWatchBackoff(db, sourceId);
  return rec?.next_ok_at || null;
}

function nextBackoffMs(prevMs) {
  const prior = Number(prevMs) || 0;
  if (prior > 0) return Math.min(prior * 2, BACKOFF_CAP_MS);
  return BACKOFF_MIN_MS + Math.floor(Math.random() * (BACKOFF_MAX_MS - BACKOFF_MIN_MS + 1));
}

function persistWatchBackoff(db, sourceId) {
  const prev = readWatchBackoff(db, sourceId);
  const backoffMs = nextBackoffMs(prev?.backoff_ms);
  const rec = {
    next_ok_at: new Date(Date.now() + backoffMs).toISOString(),
    backoff_ms: backoffMs,
  };
  setMeta(db, backoffMetaKey(sourceId), JSON.stringify(rec));
  return rec;
}

function clearWatchBackoff(db, sourceId) {
  setMeta(db, backoffMetaKey(sourceId), "");
}

function blockedError(message, status, html) {
  const err = new Error(message);
  err.httpStatus = status ?? null;
  err.blocked = true;
  if (html) err.bodyPreview = html.slice(0, 180);
  return err;
}

async function fetchText(url, maxBytes, accept, opts = {}) {
  const res = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: browserHeaders({
      accept,
      dest: opts.dest || "document",
      referer: opts.referer,
    }),
  });
  const buf = await res.arrayBuffer();
  if (buf.byteLength > maxBytes) throw new Error("body too large");
  const text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
  return { status: res.status, text, bytes: buf.byteLength };
}

function attr(html, re) {
  const m = html.match(re);
  return m ? stripHtml(m[1]) : "";
}

function extractHtmlSignals(html) {
  const title = attr(html, /<title[^>]*>([\s\S]*?)<\/title>/i);
  const desc =
    attr(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    attr(html, /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i) ||
    attr(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i);
  const ogTitle =
    attr(html, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i);
  const h1 = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)]
    .map((m) => stripHtml(m[1]))
    .filter((s) => s.length >= 8 && s.length <= 90);
  const signals = [title, ogTitle, desc, ...h1].filter(Boolean);
  return [...new Set(signals)];
}

function extractScriptUrls(html, pageUrl) {
  const urls = [];
  const push = (raw) => {
    if (!raw || !sameSite(pageUrl, raw)) return;
    try {
      urls.push(new URL(raw, pageUrl).href);
    } catch {
      /* ignore */
    }
  };
  for (const m of html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)) push(m[1]);
  for (const m of html.matchAll(/<link[^>]+rel=["'](?:modulepreload|preload)["'][^>]+href=["']([^"']+)["']/gi)) push(m[1]);
  for (const m of html.matchAll(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["'](?:modulepreload|preload)["']/gi)) push(m[1]);
  const ranked = [...new Set(urls)].map((url) => {
    const u = url.toLowerCase();
    let score = 0;
    if (/index|main|app|bundle|entry|client/.test(u)) score += 4;
    if (/\.js(\?|$)/.test(u)) score += 1;
    if (/chunk|vendor|polyfill|analytics|gtm|tag/.test(u)) score -= 3;
    return { url, score };
  });
  ranked.sort((a, b) => b.score - a.score);
  return ranked.map((x) => x.url);
}

function reHit(re, s) {
  if (!re) return false;
  re.lastIndex = 0;
  return re.test(s);
}

function scriptSeeds(urls, target) {
  if (!target?.preferMainBundles && target?.group !== "noisy") return urls;
  const main = urls.filter((u) => /index|main|app/i.test(u));
  return main.length ? main : urls;
}

function scriptCap(target) {
  if (Number.isFinite(target?.maxScripts) && target.maxScripts > 0) return target.maxScripts;
  return target?.group === "named" ? MAX_SCRIPTS : MAX_SCRIPTS_GOV;
}

function shouldFollowImports(target) {
  if (typeof target?.followImports === "boolean") return target.followImports;
  return target?.group === "named";
}

/** Keep allowlisted product copy; drop Pump meme evidence everywhere. */
function filterWatchStrings(target, strings) {
  return (strings || []).filter((s) => {
    if (reHit(PUMP_MEME_IGNORE, s)) return false;
    if (reHit(target?.stringIgnoreRe, s)) return false;
    if (target?.stringAllowRe && !reHit(target.stringAllowRe, s)) return false;
    return true;
  });
}

function looksUi(s) {
  if (BOILER.test(s)) return false;
  if (!/[a-zA-Z]/.test(s)) return false;
  if (/^https?:/i.test(s)) return false;
  if (/^[\w./@-]+\.(js|mjs|css|map|png|svg|jpg|woff2?)(\?|$)/i.test(s)) return false;
  if (/^[A-Za-z0-9+/=_-]{24,}$/.test(s)) return false;
  if (/[{};=]|&&|\|\||=>|function\s|class=|<\/?[a-zA-Z]|\)\}/.test(s)) return false;
  if (/\b(flex|grid|rounded|hover:|focus:|px-\d|py-\d|bg-|ring-|font-bold|items-center|justify-center|w-full|h-full)\b/.test(s)) return false;
  if (/^(what is|what are|how to|why do|when to|which )\b/i.test(s)) return false;
  if (CSS_ISH.test(s) || CSS_SELECTOR_MARK.test(s) || CSS_SELECTOR_LIST.test(s)) return false;
  if (FRAMEWORK_DEVTOOLS.test(s) || KEYBOARD_ONLY.test(s)) return false;
  if (ROBOTS_META.test(s)) return false;
  if (TRUNCATED_CONTRACTION.test(s) || /[A-Za-z]['’]\s*$/.test(s)) return false;
  if (PUMP_MEME_IGNORE.test(s)) return false;
  const spaces = (s.match(/ /g) || []).length;
  const score = stringScore(s);
  // Product sentence: ≥2 spaces and not class-token soup, unless the copy itself is a scored product phrase.
  if (score < 5) {
    if (spaces < 2) return false;
    if (CLASS_TOKEN_SOUP.test(s)) return false;
  }
  if (s.length > 72 && spaces > 6) return false;
  return true;
}

function extractQuoted(text) {
  const out = [];
  // Pair quotes so "couldn't" is one string, not the apostrophe-fragment "couldn".
  const re = /"([^"\\\n]{6,110})"|'([^'\\\n]{6,110})'/g;
  let m;
  while ((m = re.exec(text))) {
    const s = (m[1] || m[2]).replace(/\s+/g, " ").trim();
    if (looksUi(s)) out.push(s);
  }
  return out;
}

function extractAbiNames(js) {
  const names = new Set();
  const re =
    /"type"\s*:\s*"(?:function|event)"[\s\S]{0,160}"name"\s*:\s*"([A-Za-z_][A-Za-z0-9_]{2,48})"|\"name\"\s*:\s*\"([A-Za-z_][A-Za-z0-9_]{2,48})\"[\s\S]{0,160}\"type\"\s*:\s*\"(?:function|event)\"/g;
  let m;
  while ((m = re.exec(js))) names.add(m[1] || m[2]);
  return [...names];
}

function extractImportedScripts(js, pageUrl, scriptUrl) {
  const found = [];
  const patterns = [
    /import\s*\(\s*["']([^"']+)["']/g,
    /\bfrom\s*["']([^"']+\.m?js[^"']*)["']/g,
    /["'](\.?\.?\/[^"']+\.m?js)["']/g,
    /["']((?:\/?assets|\/_next\/static|\/static)\/[^"']+\.m?js)["']/g,
  ];
  for (const re of patterns) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(js))) {
      const raw = m[1];
      if (!raw || /\.map$/i.test(raw)) continue;
      if (!sameSite(pageUrl, raw) && !sameSite(scriptUrl, raw)) continue;
      try {
        found.push(new URL(raw, scriptUrl).href);
      } catch {
        try {
          found.push(new URL(raw, pageUrl).href);
        } catch {
          /* ignore */
        }
      }
    }
  }
  return [...new Set(found)].filter((u) => /\.m?js(\?|$)/i.test(u));
}

function inlineScripts(html) {
  return [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1])
    .filter((s) => s && !/^\s*application\/ld\+json/i.test(s));
}

function scriptPriority(url) {
  const u = String(url || "").toLowerCase();
  if (/index|main|app|entry|client/.test(u)) return 0;
  if (/vendor|polyfill|analytics|chunk-vendor/.test(u)) return 2;
  return 1;
}

function fileName(url) {
  try {
    const path = new URL(url).pathname;
    return path.split("/").filter(Boolean).pop() || path;
  } catch {
    return url;
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function shortName(target) {
  return String(target.name || hostOf(target.url) || "Site")
    .replace(/\.(family|fun|io|com|gov|org)$/i, "")
    .trim();
}

function bytesFmt(n) {
  if (!n) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}MB`;
  if (n >= 1000) return `${Math.round(n / 1000)}KB`;
  return `${n}B`;
}

/**
 * Normalize Vite/webpack cache-bust hashes so
 * index-C4V-Gi_H-B8wxFchG.js and index-C4V-Gi_H-D1Hhj214.js compare as the same file.
 */
function fingerprint(url) {
  try {
    const u = new URL(url);
    let path = u.pathname
      .replace(/\/[a-f0-9]{8,}\//gi, "/")
      .replace(/\.[a-f0-9]{8,24}(?=\.)/gi, "")
      .replace(/-[A-Za-z0-9]{7,32}(?=\.(?:js|mjs|css|map)\b)/g, "")
      .replace(/[?&]v=[^&]+/g, "");
    return path;
  } catch {
    return url;
  }
}

function scriptDiff(prevUrls, nextUrls) {
  const prev = prevUrls || [];
  const next = nextUrls || [];
  const prevFp = new Map(prev.map((u) => [fingerprint(u), u]));
  const nextFp = new Map(next.map((u) => [fingerprint(u), u]));
  const added = next.filter((u) => !prevFp.has(fingerprint(u)));
  const removed = prev.filter((u) => !nextFp.has(fingerprint(u)));
  const rotated = [];
  for (const [fp, nu] of nextFp) {
    const ou = prevFp.get(fp);
    if (ou && ou !== nu) rotated.push({ from: fileName(ou), to: fileName(nu), fp });
  }
  return { added, removed, rotated };
}

async function crawlScripts(pageUrl, seedUrls, cap = MAX_SCRIPTS, followImports = true) {
  const fetched = new Map();
  const seen = new Set();
  let frontier = [...new Set(seedUrls)];
  while (frontier.length && fetched.size < cap) {
    const batch = [];
    while (frontier.length && batch.length < Math.min(SCRIPT_CONCURRENCY, cap - fetched.size)) {
      const url = frontier.shift();
      if (!url || seen.has(url)) continue;
      seen.add(url);
      batch.push(url);
    }
    if (!batch.length) break;
    const results = await mapPool(batch, SCRIPT_CONCURRENCY, async (url) => {
      const t0 = Date.now();
      try {
        const js = await fetchText(url, MAX_SCRIPT, "*/*", { dest: "script", referer: pageUrl });
        if (js.status >= 400) return null;
        return {
          url,
          name: fileName(url),
          bytes: js.bytes,
          ms: Date.now() - t0,
          strings: extractQuoted(js.text),
          abi: extractAbiNames(js.text),
          imports: followImports ? extractImportedScripts(js.text, pageUrl, url) : [],
        };
      } catch {
        return null;
      }
    });
    for (const rec of results) {
      if (!rec) continue;
      fetched.set(rec.url, rec);
      for (const next of rec.imports) {
        if (!seen.has(next) && !fetched.has(next)) frontier.push(next);
      }
    }
    frontier.sort((a, b) => scriptPriority(a) - scriptPriority(b));
  }
  return [...fetched.values()];
}

async function scanTarget(target) {
  const t0 = Date.now();
  const page = await fetchText(target.url, MAX_HTML, HTML_ACCEPT);
  if (!page.status || page.status >= 400) {
    if (page.status === 403 || isChallenge(page.text, page.status)) {
      throw blockedError(`HTTP ${page.status}`, page.status, page.text);
    }
    const err = new Error(`HTTP ${page.status}`);
    err.httpStatus = page.status;
    throw err;
  }
  if (isChallenge(page.text, page.status)) {
    throw blockedError("blocked (challenge page)", page.status, page.text);
  }

  const htmlSignals = extractHtmlSignals(page.text);
  const origin = new Map();
  const touch = (s, file) => {
    if (!s) return;
    const row = origin.get(s) || { files: new Set() };
    if (file) row.files.add(file);
    origin.set(s, row);
  };

  const quoted = [...extractQuoted(page.text)];
  quoted.forEach((s) => touch(s, "html"));
  const abi = [];
  const abiOrigin = new Map();
  const touchAbi = (name, file) => {
    const row = abiOrigin.get(name) || { files: new Set() };
    if (file) row.files.add(file);
    abiOrigin.set(name, row);
  };
  for (const inline of inlineScripts(page.text)) {
    const qs = extractQuoted(inline);
    quoted.push(...qs);
    qs.forEach((s) => touch(s, "inline"));
    for (const n of extractAbiNames(inline)) {
      abi.push(n);
      touchAbi(n, "inline");
    }
  }

  const scripts = scriptSeeds(extractScriptUrls(page.text, target.url), target);
  const cap = scriptCap(target);
  const bundles = await crawlScripts(
    target.url,
    scripts.slice(0, cap),
    cap,
    shouldFollowImports(target)
  );
  for (const b of bundles) {
    quoted.push(...b.strings);
    b.strings.forEach((s) => touch(s, b.name));
    abi.push(...b.abi);
    b.abi.forEach((n) => touchAbi(n, b.name));
  }

  const strings = [...new Set([...htmlSignals, ...quoted])].filter((s) => looksUi(s));
  const abiNames = [...new Set(abi)];
  const indexBundle = bundles.find((b) => /index|main|app|entry/i.test(b.name)) || bundles[0];
  return {
    httpStatus: page.status,
    pageHash: sha(page.text),
    scriptUrls: scripts,
    fetchedScripts: bundles.length,
    elapsedMs: Date.now() - t0,
    indexName: indexBundle?.name || "",
    indexBytes: indexBundle?.bytes || 0,
    bundles,
    signals: htmlSignals,
    strings,
    abiNames,
    origin,
    abiOrigin,
  };
}

function blob(parts) {
  return parts.join(" ").toLowerCase();
}

function isStaged(text) {
  return /not (yet )?live|coming soon|feature flag|behind.{0,24}flag|waitlist|no holders yet|opt[- ]in|not switched on|gated/i.test(text);
}

function stringScore(s) {
  let n = 0;
  if (/^(what is|what are|how to|why )\b/i.test(s)) n -= 10;
  if (/risk-to-reward|ratio in crypto|biggest mistakes/i.test(s)) n -= 10;
  if (/social crypto trading|never miss out|follow traders/i.test(s)) n -= 4;
  if (/earned rewards|claim rewards|no holders yet|fee[- ]?share|holder rewards|opted ?in/i.test(s)) n += 8;
  if (/claim|holder|fee[- ]?share|distribut/i.test(s) && !/risk-to-reward|ratio/i.test(s)) n += 5;
  if (/usdc|deposit.{0,20}earn|begin earning/i.test(s)) n += 5;
  if (/no holders yet|coming soon|not (yet )?live|waitlist|flag/i.test(s)) n += 5;
  if (/link your|twitter| x account/i.test(s)) n += 3;
  if (/referral|25\s*%/i.test(s)) n += 3;
  n += Math.min(3, (s.match(/ /g) || []).length);
  return n;
}

function stringWhy(s) {
  if (/no holders yet/i.test(s)) {
    return "Empty-state copy. The holder-rewards UI is in this build, but it is still describing a product with nobody opted in — staged, not live.";
  }
  if (/not (yet )?live|coming soon|waitlist|flag/i.test(s)) {
    return "Gating copy. Teams ship this when a feature is compiled in and hidden behind a flag or waitlist.";
  }
  if (/total earned rewards|earned rewards/i.test(s)) {
    return "Rewards dashboard copy. This is not a marketing slogan — it is a balance label for fees already accrued to a holder.";
  }
  if (/link your (x|twitter)/i.test(s)) {
    return "Claim gate. They want a social account linked before payout, so this is a real claim flow, not a banner.";
  }
  if (/deposit.{0,24}(usdc|usd)|begin earning/i.test(s)) {
    return "On-ramp copy. Deposit-to-earn is how a fee-share vault talks, not how a static landing page talks.";
  }
  if (/claim/i.test(s) && /reward/i.test(s)) {
    return "Claim CTA. New in this build versus the last scan, so the frontend now knows how to pull rewards.";
  }
  if (/referral|25\s*%/i.test(s)) {
    return "Referral-fee copy. Often they reuse an existing referral split (e.g. 25%) as the rails for holder fee-share.";
  }
  if (/holder/i.test(s)) {
    return "Holder-facing copy that was not in the previous public build. That is a product surface, not a cache-buster.";
  }
  if (/reward|fee[- ]?share|earn/i.test(s)) {
    return "Fee / reward language that did not exist in the last successful scan.";
  }
  return "New user-facing string. It was not in the previous public HTML/JS dump, so someone added this copy (or un-minified a path that now quotes it).";
}

function abiWhy(names) {
  const joined = names.join(" ");
  if (/claim|distribute|reward|opt.?in|fee/i.test(joined)) {
    return "Solidity fee-distribution surface. These method names are embedded in the frontend ABI — the UI can call them once the flag flips.";
  }
  return "New contract method names showed up in the JS bundle. That usually means a contract integration landed, even if the button copy is still gated.";
}

function originWhere(origin, key, bundleCount) {
  const row = origin?.get?.(key);
  const files = row?.files ? [...row.files] : [];
  if (files.length > 1) return `${files.length} bundles`;
  if (files.length === 1 && files[0] !== "html" && files[0] !== "inline") return files[0];
  if (bundleCount) return `${bundleCount} bundles`;
  return files[0] || "";
}

function isRuntimeChunk(name) {
  return /jsx-runtime|compiler-runtime|preload-helper|polyfill|react-dom|vendors?-|webpack-runtime|^root-/i.test(String(name || ""));
}

function isNoiseChunk(name) {
  return isRuntimeChunk(name)
    || /posthog|statsig|sentry|segment|amplitude|hotjar|datadog|gtm-|root-|compiler-runtime|jsx-runtime|analytics/i.test(
      String(name || "")
    );
}

function scriptWhy(name) {
  if (isRuntimeChunk(name)) {
    return "React/Vite runtime file newly referenced from the HTML. Bundlers emit these on a rebuild. It is not a feature page by itself — check JS string / ABI cards for product changes.";
  }
  if (/posthog|statsig|sentry|segment|analytics|gtm-|hotjar|datadog|amplitude/i.test(name)) {
    return "Third-party analytics/flags bundle. A new hashed filename here is a vendor publish, not holder-rewards UI.";
  }
  if (/dialog|modal|drawer|popover/i.test(name)) {
    return "New dialog/modal chunk. That is a real extra UI surface (a popup) even when quoted strings did not change — copy may live in i18n keys or be concatenated at runtime.";
  }
  if (/i18n|locale|lang/i.test(name)) {
    return "New i18n chunk. String tables moved or a locale was added. A quoted-string diff can miss this if the UI looks up keys instead of embedding English literals.";
  }
  if (/fetch|api|client|query/i.test(name)) {
    return "New client/fetch split. The app isolated network code into its own file — a new endpoint may have landed even if no button copy did.";
  }
  return "This file was not referenced in the previous HTML. Either a new code-split (a real extra surface) or a hash we did not fold into the same fingerprint.";
}

function addedHints(urls) {
  const names = (urls || []).map(fileName);
  const hints = [];
  if (names.some((n) => /dialog|modal/i.test(n))) hints.push("a dialog/modal chunk");
  if (names.some((n) => /i18n|locale/i.test(n))) hints.push("an i18n pack");
  if (names.some((n) => /fetch|api/i.test(n))) hints.push("a fetch client");
  return hints;
}

function pickScriptName(urls) {
  const names = (urls || []).map(fileName);
  return names.find((n) => !isNoiseChunk(n)) || names.find((n) => !isRuntimeChunk(n)) || names[0] || "";
}

function joinAnd(parts) {
  if (!parts.length) return "";
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts.join(" and ");
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
}

function inferWhy(target, d, meta) {
  const name = shortName(target);
  const text = blob([
    ...(d.newStrings || []),
    ...(d.newAbi || []),
    ...(d.signalChanges || []).map((x) => `${x.from} ${x.to}`),
  ]);
  const staged = isStaged(text) || isStaged(blob(d.newStrings || []));
  const rewards = /earned rewards|claim rewards|no holders yet|fee[- ]?share|distributefees|holder rewards|deposit usdc|optedinsupply/i.test(text);
  const mascot = /mascot|companion|playbook|meme kitty|named it|goblin mode|pharaoh/i.test(text);
  const gov = target.group === "gov" || /\.gov\b/i.test(target.url);
  const crawled = meta.fetchedScripts || 0;
  const referral = (d.newStrings || []).find((s) => /referral|25\s*%/i.test(s));

  if (rewards && (d.newAbi.length || /claim|fee|holder/i.test(text))) {
    const methods = d.newAbi.slice(0, 4).join(", ");
    return {
      headline: `${name} is building a holder rewards system`,
      lede: staged
        ? `A new frontend build shipped holder fee-share rewards — on-chain claiming and fee distribution${referral ? ", reusing the live referral rails" : ""}${methods ? ` (${methods})` : ""}. Built and staged behind a feature flag; not switched on for holders yet.`
        : `New copy talks about earning and claiming, and the bundle exposes on-chain claim/distribution methods. That is the usual pattern when a product is about to turn on holder rewards, not a routine marketing swap.`,
    };
  }
  if (mascot) {
    return {
      headline: `${name} added mascot / character copy in the frontend`,
      lede: `The new strings name a character, companion, or “mode”. Teams usually do this when a playbook, AI persona, or campaign mascot is going live — the same shape as a Liz/Miaul mint, except it is leaking from the site instead of a press RSS.`,
    };
  }
  if (d.signalChanges.length) {
    const last = d.signalChanges[0];
    return {
      headline: `${name} changed homepage copy to “${(last.to || "").slice(0, 70)}"`,
      lede: gov
        ? `Title / H1 / description is what .gov sites edit when they launch a program, rename a page, or push a campaign. This is a comms change, not just a CSS deploy.`
        : `The visible headline or meta description moved. That is almost always a deliberate page refresh (campaign, product rename, or hero swap), not a silent backend deploy.`,
    };
  }
  if (d.newAbi.length && !d.newStrings.length) {
    return {
      headline: `${name} added on-chain methods in the frontend bundle`,
      lede: `No new button copy, but the JavaScript now embeds ABI names (${d.newAbi.slice(0, 6).join(", ")}). That usually means a contract integration landed before the UI copy did — or the UI is gated. Watch the next pass for claim/reward strings.`,
    };
  }
  if (d.newStrings.length) {
    const top = [...d.newStrings].sort((a, b) => stringScore(b) - stringScore(a))[0];
    return {
      headline: `${name} shipped new UI copy: “${top.slice(0, 70)}"`,
      lede: `These phrases were not in the previous public build (${crawled} same-site JS file${crawled === 1 ? "" : "s"} crawled). Sites add quoted UI strings when they ship a feature, experiment, or help-text. If the rest of the homepage is unchanged, it may still be flagged off.`,
    };
  }
  if (d.scripts.added.length || d.scripts.removed.length) {
    const addedName = pickScriptName(d.scripts.added);
    const removedName = pickScriptName(d.scripts.removed);
    const addedUrls = d.scripts.added;
    const noiseOnly = addedUrls.length && addedUrls.every((u) => isNoiseChunk(fileName(u)));
    const sameStem = addedName && removedName && fingerprint(d.scripts.added[0]) === fingerprint(d.scripts.removed[0]);
    if (noiseOnly) {
      return {
        headline: `${name} redeployed the frontend (bundler split, no new copy)`,
        lede: `HTML picked up framework or analytics chunks (${d.scripts.added.slice(0, 3).map(fileName).join(", ")}). We opened ${crawled} same-site script${crawled === 1 ? "" : "s"} and the quoted UI strings / ABI names we extract did not change. That is a Vite/React rebuild, not a new product page.`,
      };
    }
    return {
      headline: sameStem
        ? `${name} redeployed the main frontend bundle`
        : `${name} loaded a new frontend surface`,
      lede: sameStem
        ? `HTML swapped ${removedName} for ${addedName}. That is a content-hash rename of the same entry file. We opened ${crawled} same-site script${crawled === 1 ? "" : "s"} and did not find new quoted UI copy or ABI names versus the last scan — so this is a rebuild (logic/CSS/minification) rather than a named new feature.`
        : `A new script path appeared (${addedName || "unknown"})${removedName ? `, and ${removedName} dropped` : ""}${addedHints(d.scripts.added).length ? ` — looks like ${joinAnd(addedHints(d.scripts.added))}` : ""}. After crawling ${crawled} bundle${crawled === 1 ? "" : "s"}, quoted UI strings and ABI names matched the previous dump. We can name the new files; we cannot yet name a user-facing feature.`,
    };
  }
  if (d.scripts.rotated.length) {
    const r = d.scripts.rotated[0];
    return {
      headline: `${name} redeployed the frontend (cache-bust, no new copy)`,
      lede: `Hashed filenames rotated (${r.from} → ${r.to}) across ${crawled} crawled bundle${crawled === 1 ? "" : "s"}, but quoted UI strings and ABI names did not change. Typical of a routine deploy, sourcemap bump, or CDN republish — not a product announcement.`,
    };
  }
  return {
    headline: `${name} frontend changed`,
    lede: `The public HTML hash moved. We could not map it to new copy, a new script path, or an ABI. Likely a nonce, timestamp, or personalized slot in the HTML — low signal unless it repeats with copy.`,
  };
}

function looksLikeNews(s) {
  if (!s || s.length < 24 || s.length > 140) return false;
  if (/[{};=]|function\s|typeof /.test(s)) return false;
  if ((s.match(/ /g) || []).length < 4) return false;
  return /authoriz|announce|approve|recall|warn|issue|launch|publish|report|first-of-its-kind|press|guidance/i.test(s)
    || /^[A-Z][A-Za-z0-9 ,.'’:-]{20,}$/.test(s);
}

function intentOf(target, d, inferred) {
  const name = shortName(target);
  const copy = [
    ...(d.newStrings || []),
    ...(d.signalChanges || []).map((x) => x.to).filter(Boolean),
  ];
  const news = copy.find(looksLikeNews);
  const blobAll = blob([
    inferred.headline,
    inferred.lede,
    ...(d.newStrings || []),
    ...(d.newAbi || []),
    ...(d.scripts.rotated || []).map((x) => `${x.from} ${x.to}`),
    ...(d.scripts.added || []).map(fileName),
  ]);
  const tracking = /google[_ ]?tag|gtm|statsig|analytics|_setakid|_setipr|tag manager/i.test(blobAll);
  const security = /content.security|\bcsp\b|two-factor|\b2fa\b|password reset|\bcve-|vulnerab|security patch|\bhsts\b/i.test(blobAll);
  const product = /holder rewards|claimrewards|fee-share|distributefees|on-chain/i.test(blobAll);
  const rebuild = /redeploy|cache-bust|bundler split|no new copy/i.test(inferred.lede + inferred.headline);

  if (product) {
    return {
      label: "Product update",
      meaning: `${name} is wiring a real product surface (rewards, claiming, or a contract call) into the public site. Stronger than a press headline — this is feature code, even if it is still flagged off.`,
    };
  }
  if (security && !news) {
    return {
      label: "Security update",
      meaning: `${name} changed login, headers, or patch-related copy/scripts. Site hardening or an auth flow — not a news story.`,
    };
  }
  if (news) {
    return {
      label: "News update",
      meaning: `${name} put a new public headline on the site: “${news}”.${tracking ? " The hashed JavaScript and Google Tag refresh are tracking code being republished — not a second announcement." : rebuild ? " Some script files also got new hashes, which is a normal republish next to the news." : " Read it as a press or homepage comms change."}`,
    };
  }
  if (tracking) {
    return {
      label: "Tracking update",
      meaning: `${name} refreshed analytics or ad-tag scripts. No new public headline. Routine plumbing.`,
    };
  }
  if (rebuild) {
    return {
      label: "Rebuild",
      meaning: `${name} shipped a new frontend build without changing the words on the page. Routine deploy, not a new program.`,
    };
  }
  return {
    label: "General update",
    meaning: `${name} changed something in the public HTML or JavaScript. We could not map it to news, a product feature, or a security patch. Low signal unless a readable headline shows up next scan.`,
  };
}

function buildEvidence(target, d, meta) {
  const host = hostOf(target.url);
  const bundleCount = meta.fetchedScripts || 0;
  const detect = meta.elapsedMs ? `detect ${meta.elapsedMs}ms` : "";
  const indexMeta = [meta.indexName && "index bundle", bytesFmt(meta.indexBytes)].filter(Boolean).join(" · ");
  const items = [];

  const topStrings = [...d.newStrings].sort((a, b) => stringScore(b) - stringScore(a)).slice(0, 8);
  for (const s of topStrings) {
    const where = originWhere(d.origin, s, bundleCount);
    items.push({
      kind: "js",
      quote: s,
      detail: where && /^\d+ bundles$/.test(where) ? `(${where})` : where ? `(${where})` : bundleCount ? `(${bundleCount} bundles)` : "",
      why: stringWhy(s),
      meta: [host, where && !/^\d+ bundles$/.test(where) ? where : "", detect].filter(Boolean).join(" · "),
    });
  }

  if (d.newAbi.length) {
    const names = d.newAbi.slice(0, 8);
    const first = names[0];
    const where = originWhere(d.abiOrigin, first, bundleCount);
    items.push({
      kind: "abi",
      quote: names.join(" · "),
      detail: "— Solidity fee-distribution surface",
      why: abiWhy(names),
      meta: [host, where || indexMeta, indexMeta && where !== indexMeta ? indexMeta : ""].filter(Boolean).join(" · "),
    });
  }

  for (const ch of d.signalChanges.slice(0, 3)) {
    items.push({
      kind: "html",
      quote: ch.to || ch.from,
      detail: ch.from && ch.to ? `“${ch.from.slice(0, 48)}” → “${ch.to.slice(0, 48)}”` : "headline / H1 / description",
      why: "Visible page chrome changed. That is an editorial or campaign decision, not a silent JS hash rotation.",
      meta: [host, "html"].join(" · "),
    });
  }

  const pathItems = [
    ...(() => {
      const added = d.scripts.added || [];
      const ranked = [
        ...added.filter((u) => !isNoiseChunk(fileName(u))),
        ...added.filter((u) => isNoiseChunk(fileName(u))),
      ].slice(0, 4);
      return ranked.map((u) => {
        const name = fileName(u);
        const runtime = isRuntimeChunk(name);
        const noise = isNoiseChunk(name);
        return {
          kind: "script",
          quote: name,
          detail: runtime ? "framework chunk" : noise ? "analytics chunk" : "new script path",
          why: scriptWhy(name),
          meta: [host, "HTML script / modulepreload"].join(" · "),
        };
      });
    })(),
    ...d.scripts.removed.slice(0, 2).map((u) => ({
      kind: "script",
      quote: fileName(u),
      detail: "removed script path",
      why: "The previous build no longer points here. Browsers will fetch the new hashed file instead.",
      meta: [host, "dropped from HTML"].join(" · "),
    })),
    ...d.scripts.rotated.slice(0, 4).map((x) => ({
      kind: "script",
      quote: `${x.from} → ${x.to}`,
      detail: "cache-busted bundle (same file, new hash)",
      why: "Same logical path, new content hash. Vite/webpack do this on every rebuild. It does not by itself mean a new feature — look at the JS strings and ABI cards above for that.",
      meta: [host, "same fingerprint"].join(" · "),
    })),
  ];

  if (!d.newStrings.length && !d.newAbi.length) {
    items.push({
      kind: "note",
      quote: `Crawled ${bundleCount} same-site bundle${bundleCount === 1 ? "" : "s"}`,
      detail: "no new UI copy or ABI names",
      why: "We fetched the new JS, extracted quoted strings and ABI function names, and they matched the last successful scan. Whatever changed is in minified logic, CSS, or a chunk we did not pull — not a named product string.",
      meta: [host, detect, indexMeta].filter(Boolean).join(" · "),
    });
    items.push(...pathItems);
  } else if (pathItems.length && items.length < 10) {
    items.push(...pathItems.slice(0, 12 - items.length));
  }

  return items.slice(0, 14);
}

function explainDetection(target, d, meta) {
  const productSignal =
    d.newStrings.length
    || d.newAbi.length
    || d.signalChanges.length;
  // Noisy targets (Pump): never alert on raw meme copy or script churn alone.
  if (target.group === "noisy" && !productSignal) return null;

  const meaningful =
    productSignal
    || d.scripts.added.length
    || d.scripts.removed.length;
  const deployOnly = !meaningful && d.scripts.rotated.length;
  if (!meaningful && !deployOnly) return null;
  if (deployOnly) return null;

  const added = d.scripts.added || [];
  if (!productSignal && added.length && added.every((u) => isNoiseChunk(fileName(u)))) {
    return null;
  }

  const inferred = inferWhy(target, d, meta);
  const intent = intentOf(target, d, inferred);
  if (
    !productSignal
    && (intent.label === "Rebuild" || intent.label === "Tracking update")
  ) {
    return null;
  }

  const tags = [];
  tags.push(intent.label.toUpperCase());
  if (d.scripts.added.length || d.scripts.rotated.length || d.buildChanged) tags.push("NEW BUILD");
  if (d.newStrings.length) tags.push("JS STRING");
  if (d.newAbi.length) tags.push("ON-CHAIN ABI");
  if (d.signalChanges.length) tags.push("HEADLINE");
  if (isStaged(blob(d.newStrings))) tags.push("STAGED · NOT LIVE");
  if (deployOnly || (!d.newStrings.length && !d.newAbi.length && !d.signalChanges.length)) {
    if (!tags.includes("STAGED · NOT LIVE")) tags.push("DEPLOY ONLY");
  }

  const evidence = buildEvidence(target, d, meta);
  const watch = {
    v: 1,
    headline: inferred.headline,
    lede: inferred.lede,
    intent,
    tags,
    host: hostOf(target.url),
    url: target.url,
    evidence,
    crawled: meta.fetchedScripts || 0,
    elapsedMs: meta.elapsedMs || 0,
  };

  return {
    title: inferred.headline,
    snippet: `${inferred.lede}\n\n${intent.label}: ${intent.meaning}`.slice(0, 1800),
    tags,
    watch,
  };
}

function detectionItems(target, diff, meta) {
  const explained = explainDetection(target, diff, meta);
  if (!explained) return [];
  const now = new Date().toISOString();
  const page = target.url.replace(/\/$/, "");
  const key = sha(`${explained.title}|${explained.snippet}|${JSON.stringify(explained.watch.evidence.map((e) => e.quote))}`).slice(0, 14);
  return [{
    title: explained.title,
    url: `${page}#watch-${key}`,
    snippet: explained.snippet,
    publishedAt: now,
    watchJson: JSON.stringify(explained.watch),
  }];
}

async function watchOne(db, target, log) {
  const scan = await scanTarget(target);
  const prev = getWatchState(db, target.id);
  const seen = new Set(prev?.seen || []);
  const isBaseline = !prev;

  const keptStrings = filterWatchStrings(target, scan.strings.filter((s) => looksUi(s)));
  const newStrings = isBaseline ? [] : keptStrings.filter((s) => !seen.has(s)).slice(0, 24);
  const goneStrings = isBaseline ? [] : (prev?.lastStrings || []).filter((s) => !keptStrings.includes(s)).slice(0, 12);
  const prevAbi = new Set(prev?.abi || []);
  const newAbi = isBaseline ? [] : scan.abiNames.filter((s) => !prevAbi.has(s)).slice(0, 24);
  const buildChanged = Boolean(prev?.pageHash) && prev.pageHash !== scan.pageHash;
  const scripts = scriptDiff(prev?.scripts || [], scan.scriptUrls);
  const prevSignals = prev?.signals || [];
  const signalChanges = [];
  if (!isBaseline && prevSignals[0] && scan.signals[0] && prevSignals[0] !== scan.signals[0]) {
    signalChanges.push({ from: prevSignals[0], to: scan.signals[0] });
  }
  for (const s of scan.signals.slice(1, 4)) {
    if (!isBaseline && s && !prevSignals.includes(s) && signalChanges.length < 4) {
      signalChanges.push({ from: "", to: s });
    }
  }

  for (const s of keptStrings) seen.add(s);
  let seenList = [...seen];
  if (seenList.length > SEEN_CAP) seenList = seenList.slice(seenList.length - SEEN_CAP);

  const abiAll = [...new Set([...(prev?.abi || []), ...scan.abiNames])].slice(-400);
  setWatchState(db, target.id, {
    pageHash: scan.pageHash,
    seen: seenList,
    abi: abiAll,
    scripts: scan.scriptUrls,
    signals: scan.signals,
    lastStrings: keptStrings.slice(0, 2000),
  });

  const meta = {
    fetchedScripts: scan.fetchedScripts,
    elapsedMs: scan.elapsedMs,
    indexName: scan.indexName,
    indexBytes: scan.indexBytes,
  };
  const items = isBaseline
    ? []
    : detectionItems(target, {
      newStrings,
      goneStrings,
      newAbi,
      buildChanged,
      scripts,
      signalChanges,
      origin: scan.origin,
      abiOrigin: scan.abiOrigin,
    }, meta);
  const added = items.length ? upsertStories(db, target, items) : 0;
  setFeedStatus(db, target, {
    ok: true,
    httpStatus: scan.httpStatus,
    itemCount: items.length,
    inserted: added,
    error: isBaseline ? "baseline" : null,
  });
  const note = isBaseline
    ? `baseline ${scan.strings.length} strings ${scan.fetchedScripts} js`
    : `+${added} (${newStrings.length} str ${newAbi.length} abi ${scripts.rotated.length} rot ${scan.fetchedScripts} js)`;
  log(`ok  ${target.name.padEnd(22)} ${note}`);
  return added;
}

export async function runWatch(db, { watches = WATCHES, log = console.log } = {}) {
  let inserted = 0;
  let ok = 0;
  let fail = 0;
  await mapPool(watches, CONCURRENCY, async (target) => {
    const nextOkAt = watchNextOkAt(db, target.id);
    if (nextOkAt && Date.parse(nextOkAt) > Date.now()) {
      log(`skip ${target.name.padEnd(22)} backoff until ${nextOkAt}`);
      return;
    }
    try {
      inserted += await watchOne(db, target, log);
      clearWatchBackoff(db, target.id);
      ok += 1;
    } catch (err) {
      fail += 1;
      const httpStatus = err.httpStatus ?? null;
      const message = err.name === "TimeoutError" ? "timeout" : err.message || String(err);
      let error = message;
      if (isBlockedError(err)) {
        const rec = persistWatchBackoff(db, target.id);
        error = `${message}; next_ok_at ${rec.next_ok_at}`;
      }
      setFeedStatus(db, target, {
        ok: false,
        httpStatus,
        error,
        itemCount: 0,
        inserted: 0,
      });
      log(`err ${target.name.padEnd(22)} ${error}`);
    }
    await sleep(200);
  });
  return { ok, fail, inserted };
}

/** Rebuild the latest stored detection for a watch target from the live public build. */
export {
  looksUi,
  stringScore,
  extractQuoted,
  filterWatchStrings,
  explainDetection,
  isNoiseChunk,
  detectionItems,
  isChallenge,
  isBlockedError,
  browserHeaders,
  nextBackoffMs,
  persistWatchBackoff,
  readWatchBackoff,
  clearWatchBackoff,
  watchNextOkAt,
};

export async function enrichLatestWatchStory(db, sourceId) {
  const target = WATCHES.find((w) => w.id === sourceId);
  if (!target) return null;
  const scan = await scanTarget(target);
  const hotStrings = [...new Set(scan.strings)]
    .filter((s) => stringScore(s) >= 5)
    .sort((a, b) => stringScore(b) - stringScore(a))
    .slice(0, 8);
  const hotAbi = scan.abiNames
    .filter((n) => /claim|distribute|reward|opt.?in|fee/i.test(n))
    .slice(0, 10);
  const prev = getWatchState(db, target.id);
  const scripts = scriptDiff(prev?.scripts || [], scan.scriptUrls);
  const explained = explainDetection(target, {
    newStrings: hotStrings,
    goneStrings: [],
    newAbi: hotAbi,
    buildChanged: true,
    scripts: {
      added: scripts.added,
      removed: scripts.removed,
      rotated: scripts.rotated,
    },
    signalChanges: [],
    origin: scan.origin,
    abiOrigin: scan.abiOrigin,
  }, {
    fetchedScripts: scan.fetchedScripts,
    elapsedMs: scan.elapsedMs,
    indexName: scan.indexName,
    indexBytes: scan.indexBytes,
  });
  if (!explained) return null;
  const row = db.prepare(
    `SELECT id FROM stories WHERE source_id = ? ORDER BY id DESC LIMIT 1`
  ).get(sourceId);
  if (!row) return explained;
  db.prepare(
    `UPDATE stories SET title = ?, snippet = ?, watch_json = ? WHERE id = ?`
  ).run(explained.title, explained.snippet, JSON.stringify(explained.watch), row.id);
  return { id: row.id, title: explained.title, evidence: explained.watch.evidence.length };
}
