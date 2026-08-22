const TRACKING = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ns_mchannel$|ns_source$|ref$|source$)/i;

export function unwrapCdata(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
    .trim();
}

export function decodeEntities(s) {
  return unwrapCdata(s)
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => safeChar(Number(n)));
}

function safeChar(code) {
  if (!Number.isFinite(code) || code < 32 && code !== 9 && code !== 10 && code !== 13) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

export function stripHtml(s) {
  let t = decodeEntities(String(s || ""));
  t = t.replace(/<script[\s\S]*?<\/script>/gi, " ");
  t = t.replace(/<style[\s\S]*?<\/style>/gi, " ");
  t = t.replace(/<[^>]*>/g, " ");
  t = t.replace(/<[^>]*$/g, " ");
  t = decodeEntities(t);
  return t.replace(/\s+/g, " ").trim();
}

function inner(block, tag) {
  const re = new RegExp(
    `<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`,
    "i"
  );
  const m = block.match(re);
  return m ? unwrapCdata(m[1]) : "";
}

function atomLink(block) {
  const alt =
    block.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i) ||
    block.match(/<link[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["'][^>]*\/?>/i);
  if (alt) return decodeEntities(alt[1]);
  const href = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (href) return decodeEntities(href[1]);
  return decodeEntities(inner(block, "link"));
}

export function normalizeUrl(raw, base) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  let u;
  try {
    u = new URL(trimmed, base || undefined);
  } catch {
    return trimmed;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "";
  u.hash = "";
  for (const key of [...u.searchParams.keys()]) {
    if (TRACKING.test(key)) u.searchParams.delete(key);
  }
  let out = u.toString();
  if (out.endsWith("/") && u.pathname !== "/") out = out.slice(0, -1);
  return out;
}

export function toIso(s) {
  if (!s) return null;
  const d = new Date(String(s).trim());
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getUTCFullYear();
  if (year < 1995 || year > 2100) return null;
  return d.toISOString();
}

function excerpt(s) {
  let text = stripHtml(s);
  text = text
    .replace(/\bsubmitted by \/u\/\S+/ig, " ")
    .replace(/\[link\]|\b\[comments\]/ig, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= 420) return text;
  return text.slice(0, 417).replace(/\s+\S*$/, "") + "…";
}

function lookLikeFeed(xml) {
  return /<(rss|feed|rdf:RDF|item|entry)\b/i.test(xml);
}

function blocks(xml, tag) {
  const re = new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, "gi");
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

function itemFromRss(block, feedUrl) {
  const title = stripHtml(inner(block, "title"));
  const guid = decodeEntities(inner(block, "guid"));
  const link = normalizeUrl(decodeEntities(inner(block, "link")) || (guid.startsWith("http") ? guid : ""), feedUrl);
  const snippet = excerpt(inner(block, "description") || inner(block, "summary") || inner(block, "content"));
  const published =
    toIso(inner(block, "pubDate")) ||
    toIso(inner(block, "date")) ||
    toIso(inner(block, "published")) ||
    toIso(inner(block, "updated"));
  if (!title || !link) return null;
  return { title: title.slice(0, 400), url: link, snippet, publishedAt: published };
}

function itemFromAtom(block, feedUrl) {
  const title = stripHtml(inner(block, "title"));
  const link = normalizeUrl(atomLink(block) || inner(block, "id"), feedUrl);
  const snippet = excerpt(
    inner(block, "summary") || inner(block, "content") || inner(block, "description")
  );
  const published = toIso(inner(block, "published")) || toIso(inner(block, "updated"));
  if (!title || !link) return null;
  return { title: title.slice(0, 400), url: link, snippet, publishedAt: published };
}

export function parseFeed(xml, feedUrl) {
  const text = String(xml || "");
  if (!lookLikeFeed(text)) return [];

  const atom = /<feed\b/i.test(text) && /<entry\b/i.test(text);
  const raw = atom ? blocks(text, "entry").map((b) => itemFromAtom(b, feedUrl)) : blocks(text, "item").map((b) => itemFromRss(b, feedUrl));

  const seen = new Set();
  const items = [];
  for (const item of raw) {
    if (!item || seen.has(item.url)) continue;
    seen.add(item.url);
    items.push(item);
  }
  return items;
}
