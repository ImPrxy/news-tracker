import { fileURLToPath } from "node:url";
import { resolve as pathResolve } from "node:path";
import { FEEDS } from "./sources.mjs";
import { WATCHES } from "./watches.mjs";
import { parseFeed } from "./parse.mjs";
import { runWatch } from "./watch.mjs";
import {
  getMeta,
  openDb,
  pruneOld,
  pruneStaleSources,
  rescoreMiaul,
  setFeedStatus,
  setMeta,
  upsertStories,
} from "./db.mjs";
import { postNewMiaulHits } from "./discord.mjs";

const UA =
  "NewsTracker/1.0 (localhost RSS reader; +http://127.0.0.1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 5_000_000;
const CONCURRENCY = 10;
const REDDIT_CONCURRENCY = 2;
const MAX_ITEMS = 40;
const REDDIT_GAP_MS = 2500;
const FULL_RESCORE_MS = 30 * 60 * 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function takeNewest(items, n = MAX_ITEMS) {
  return [...items]
    .sort((a, b) => {
      const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
      const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
      return tb - ta;
    })
    .slice(0, n);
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

async function fetchFeed(feed, attempt = 0) {
  if (feed.kind === "reddit" && attempt === 0) await sleep(REDDIT_GAP_MS);
  const res = await fetch(feed.url, {
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      "User-Agent": UA,
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      "Accept-Language": "en-US,en;q=0.8",
    },
  });
  if ((res.status === 429 || res.status === 503) && attempt < 3) {
    await res.arrayBuffer().catch(() => {});
    const retryAfter = Number(res.headers.get("retry-after"));
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
      ? retryAfter * 1000
      : (attempt + 1) * 4000;
    await sleep(waitMs);
    return fetchFeed(feed, attempt + 1);
  }
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.httpStatus = res.status;
    throw err;
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) throw new Error("feed too large");
  const xml = new TextDecoder("utf-8", { fatal: false }).decode(buf);
  const items = takeNewest(parseFeed(xml, feed.url));
  if (!items.length && !/<(rss|feed|rdf:RDF|item|entry)\b/i.test(xml)) {
    throw new Error("response was not RSS/Atom");
  }
  return { httpStatus: res.status, items };
}

export async function runIngest(db, { feeds = FEEDS, log = console.log } = {}) {
  const started = Date.now();
  const since = new Date(started).toISOString();
  let inserted = 0;
  let ok = 0;
  let fail = 0;

  const ingestOne = async (feed) => {
    try {
      const { httpStatus, items } = await fetchFeed(feed);
      const added = upsertStories(db, feed, items);
      inserted += added;
      ok += 1;
      setFeedStatus(db, feed, {
        ok: true,
        httpStatus,
        itemCount: items.length,
        inserted: added,
      });
      log(`ok  ${feed.name.padEnd(22)} ${String(items.length).padStart(3)} items  +${added}`);
    } catch (err) {
      fail += 1;
      const httpStatus = err.httpStatus ?? null;
      const message = err.name === "TimeoutError" ? "timeout" : err.message || String(err);
      setFeedStatus(db, feed, {
        ok: false,
        httpStatus,
        error: message,
        itemCount: 0,
        inserted: 0,
      });
      log(`err ${feed.name.padEnd(22)} ${message}`);
    }
  };

  const reddit = feeds.filter((feed) => feed.kind === "reddit");
  const rest = feeds.filter((feed) => feed.kind !== "reddit");
  await Promise.all([
    mapPool(rest, CONCURRENCY, ingestOne),
    mapPool(reddit, REDDIT_CONCURRENCY, ingestOne),
  ]);

  const watch = await runWatch(db, { log });
  ok += watch.ok;
  fail += watch.fail;
  inserted += watch.inserted;

  const pruned = pruneOld(db, 14);
  pruneStaleSources(db, [...feeds, ...WATCHES].map((feed) => feed.id));
  const lastFull = getMeta(db, "last_full_rescore_at");
  const fullDue = !lastFull || Date.now() - Date.parse(lastFull) >= FULL_RESCORE_MS;
  if (fullDue) {
    rescoreMiaul(db, { days: 0 });
    setMeta(db, "last_full_rescore_at", new Date().toISOString());
  } else {
    rescoreMiaul(db, { days: 3 });
  }
  const discord = await postNewMiaulHits(db, { log, since });
  const finishedAt = new Date().toISOString();
  setMeta(db, "last_refresh_at", finishedAt);
  setMeta(db, "last_error", fail ? `${fail} feed(s) failed` : "");
  const ms = Date.now() - started;
  log(`done ${ok} ok / ${fail} failed / +${inserted} new / pruned ${pruned} / discord ${discord.posted || 0}  ${ms}ms`);
  return { ok, fail, inserted, pruned, ms, finishedAt, discordPosted: discord.posted || 0 };
}

const isMain =
  Boolean(process.argv[1]) &&
  fileURLToPath(import.meta.url) === pathResolve(process.argv[1]);

if (isMain) {
  const db = openDb();
  runIngest(db)
    .then((summary) => {
      db.close();
      if (summary.fail && !summary.ok) process.exitCode = 1;
    })
    .catch((err) => {
      console.error(err);
      db.close();
      process.exit(1);
    });
}
