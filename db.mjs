import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { MIAUL_MIN, scoreMiaul, DURABLE_NAMED_PRUNE_SQL } from "./miaul.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(ROOT, "data");
export const DB_PATH = join(DATA_DIR, "news.db");

export const DISCORD_FP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Stable URL identity: host fold, no fragment, drop tracker query params. */
export function canonicalStoryUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return s.toLowerCase();
    u.hash = "";
    u.username = "";
    u.password = "";
    u.hostname = u.hostname.replace(/^www\./i, "").toLowerCase();
    const drop = [];
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_|spm$|ref$)/i.test(key)) drop.push(key);
    }
    for (const key of drop) u.searchParams.delete(key);
    u.pathname = u.pathname.replace(/\/+$/, "") || "/";
    return u.toString();
  } catch {
    return s.toLowerCase();
  }
}

export function normalizeStoryTitle(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function storyHash(url) {
  return createHash("sha256").update(canonicalStoryUrl(url) || String(url || "")).digest("hex");
}

function rawStoryHash(url) {
  return createHash("sha256").update(String(url || "")).digest("hex");
}

function fingerprintDigest(kind, value) {
  return createHash("sha256").update(`${kind}:${value}`).digest("hex");
}

export function discordFingerprintKeys(story) {
  const keys = [];
  const canon = canonicalStoryUrl(story?.url);
  if (canon) keys.push({ kind: "url", fingerprint: fingerprintDigest("url", canon) });
  const title = normalizeStoryTitle(story?.watch?.headline || story?.title);
  if (title.length >= 12) {
    keys.push({ kind: "title", fingerprint: fingerprintDigest("title", title) });
  }
  return keys;
}

/** Live narratives that already shipped to Discord; never auto-send again. */
export const DISCORD_FOREVER_BLOCK_URLS = [
  "https://www.sciencedaily.com/releases/2026/08/260802223430.htm",
  "https://www.nbcnews.com/news/us-news/t-rex-named-gus-sells-501-million-become-expensive-fossil-ever-sold-rcna587446",
];

export const DISCORD_FOREVER_BLOCK_TITLES = [
  "These bizarre new beetles look so stretchy scientists named them Luffy",
  "T. rex named Gus sells for $50.1M to become the most expensive dinosaur",
  "T. rex named Gus sells for $50.1 million to become the most expensive dinosaur fossil ever sold",
];

const FOREVER_BLOCK_POSTED_AT = "2026-08-01T00:00:00.000Z";

function foreverBlockStories() {
  return [
    ...DISCORD_FOREVER_BLOCK_URLS.map((url) => ({ url, title: "" })),
    ...DISCORD_FOREVER_BLOCK_TITLES.map((title) => ({ url: "", title })),
  ];
}

/** Seed hit ignores the 7-day window — these URLs/titles stay blocked. */
export function foreverBlockFingerprintHit(story) {
  const keys = new Set(discordFingerprintKeys(story).map((k) => k.fingerprint));
  if (!keys.size) return null;
  for (const seed of foreverBlockStories()) {
    for (const key of discordFingerprintKeys(seed)) {
      if (keys.has(key.fingerprint)) {
        return {
          fingerprint: key.fingerprint,
          kind: key.kind,
          story_id: null,
          posted_at: FOREVER_BLOCK_POSTED_AT,
        };
      }
    }
  }
  return null;
}

/** True only for a real send receipt. `skip` / `backfill` are not posts. */
export function isIsoDiscordReceipt(value) {
  const raw = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return false;
  return Number.isFinite(Date.parse(raw));
}

export function openDb(path = DB_PATH) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS stories (
      id INTEGER PRIMARY KEY,
      hash TEXT NOT NULL UNIQUE,
      source_id TEXT NOT NULL,
      source_name TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      snippet TEXT NOT NULL DEFAULT '',
      published_at TEXT,
      fetched_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_stories_time ON stories(published_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_stories_source ON stories(source_id);
    CREATE INDEX IF NOT EXISTS idx_stories_category ON stories(category);
    CREATE TABLE IF NOT EXISTS feed_status (
      source_id TEXT PRIMARY KEY,
      source_name TEXT NOT NULL,
      category TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'rss',
      ok INTEGER NOT NULL DEFAULT 0,
      http_status INTEGER,
      error TEXT,
      item_count INTEGER NOT NULL DEFAULT 0,
      inserted INTEGER NOT NULL DEFAULT 0,
      last_fetch_at TEXT,
      last_ok_at TEXT
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);
  migrateMiaul(db);
  migrateKind(db);
  migrateWatch(db);
  migrateDiscord(db);
  migrateDiscordFingerprints(db);
  migrateX(db);
  return db;
}

function migrateDiscord(db) {
  const cols = db.prepare("PRAGMA table_info(stories)").all().map((c) => c.name);
  if (cols.includes("discord_posted_at")) return;
  db.exec("ALTER TABLE stories ADD COLUMN discord_posted_at TEXT");
  db.exec("UPDATE stories SET discord_posted_at = 'backfill' WHERE discord_posted_at IS NULL");
}

function migrateDiscordFingerprints(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS discord_post_fingerprints (
      fingerprint TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      story_id INTEGER,
      posted_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_discord_fp_posted ON discord_post_fingerprints(posted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_discord_fp_story ON discord_post_fingerprints(story_id);
    CREATE INDEX IF NOT EXISTS idx_stories_url ON stories(url);
  `);
  const posted = db.prepare(`
    SELECT id, title, url, discord_posted_at FROM stories
     WHERE discord_posted_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'
  `).all();
  for (const row of posted) {
    recordDiscordFingerprints(db, row, row.discord_posted_at);
  }
  for (const seed of foreverBlockStories()) {
    recordDiscordFingerprints(db, seed, FOREVER_BLOCK_POSTED_AT);
  }
}

export function recordDiscordFingerprints(db, story, postedAt) {
  const when = String(postedAt || new Date().toISOString());
  const insert = db.prepare(`
    INSERT INTO discord_post_fingerprints (fingerprint, kind, story_id, posted_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(fingerprint) DO UPDATE SET
      story_id = excluded.story_id,
      posted_at = excluded.posted_at
  `);
  for (const key of discordFingerprintKeys(story)) {
    insert.run(key.fingerprint, key.kind, story?.id ?? null, when);
  }
}

export function markStoryDiscordReceipt(db, storyId, postedAt) {
  if (!isIsoDiscordReceipt(postedAt)) return 0;
  return db.prepare("UPDATE stories SET discord_posted_at = ? WHERE id = ?").run(postedAt, storyId).changes;
}

/** Marker only — never overwrite a real ISO receipt. */
export function markDiscordSkip(db, storyId) {
  return db.prepare(`
    UPDATE stories
       SET discord_posted_at = 'skip'
     WHERE id = ?
       AND (discord_posted_at IS NULL OR discord_posted_at IN ('skip', 'backfill'))
  `).run(storyId).changes;
}

export function findRecentDiscordFingerprint(db, story, { forever = false } = {}) {
  const seeded = foreverBlockFingerprintHit(story);
  if (seeded) return seeded;
  const cutoff = new Date(Date.now() - DISCORD_FP_WINDOW_MS).toISOString();
  if (story?.id) {
    const byId = forever
      ? db.prepare(`
          SELECT fingerprint, kind, story_id, posted_at
            FROM discord_post_fingerprints
           WHERE story_id = ?
           ORDER BY posted_at DESC LIMIT 1
        `).get(story.id)
      : db.prepare(`
          SELECT fingerprint, kind, story_id, posted_at
            FROM discord_post_fingerprints
           WHERE story_id = ? AND posted_at >= ?
           ORDER BY posted_at DESC LIMIT 1
        `).get(story.id, cutoff);
    if (byId) return byId;
  }
  for (const key of discordFingerprintKeys(story)) {
    const row = forever
      ? db.prepare(`
          SELECT fingerprint, kind, story_id, posted_at
            FROM discord_post_fingerprints
           WHERE fingerprint = ?
        `).get(key.fingerprint)
      : db.prepare(`
          SELECT fingerprint, kind, story_id, posted_at
            FROM discord_post_fingerprints
           WHERE fingerprint = ? AND posted_at >= ?
        `).get(key.fingerprint, cutoff);
    if (row) return row;
  }
  return null;
}

function findExistingStory(db, feed, item) {
  const canon = canonicalStoryUrl(item.url);
  const hashes = [...new Set([storyHash(item.url), rawStoryHash(item.url)].filter(Boolean))];
  if (hashes.length) {
    const byHash = db.prepare(
      `SELECT id, hash, url, discord_posted_at FROM stories WHERE hash IN (${hashes.map(() => "?").join(",")})`
    ).get(...hashes);
    if (byHash) return byHash;
  }
  const urls = [...new Set([item.url, canon].filter(Boolean))];
  if (urls.length) {
    const byUrl = db.prepare(
      `SELECT id, hash, url, discord_posted_at FROM stories WHERE url IN (${urls.map(() => "?").join(",")})`
    ).get(...urls);
    if (byUrl) return byUrl;
  }
  const norm = normalizeStoryTitle(item.title);
  if (norm.length >= 16 && feed?.id) {
    const rows = db.prepare(
      `SELECT id, hash, url, title, discord_posted_at FROM stories
        WHERE source_id = ?
        ORDER BY id DESC LIMIT 120`
    ).all(feed.id);
    return rows.find((row) => normalizeStoryTitle(row.title) === norm) || null;
  }
  return null;
}

function migrateMiaul(db) {
  const cols = db.prepare("PRAGMA table_info(stories)").all().map((c) => c.name);
  if (!cols.includes("miaul_score")) db.exec("ALTER TABLE stories ADD COLUMN miaul_score INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("miaul_template")) db.exec("ALTER TABLE stories ADD COLUMN miaul_template TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("miaul_tickers")) db.exec("ALTER TABLE stories ADD COLUMN miaul_tickers TEXT NOT NULL DEFAULT '[]'");
  if (!cols.includes("miaul_reasons")) db.exec("ALTER TABLE stories ADD COLUMN miaul_reasons TEXT NOT NULL DEFAULT '[]'");
  if (!cols.includes("narrative_grade")) db.exec("ALTER TABLE stories ADD COLUMN narrative_grade INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("narrative_band")) db.exec("ALTER TABLE stories ADD COLUMN narrative_band TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("overlay_json")) db.exec("ALTER TABLE stories ADD COLUMN overlay_json TEXT NOT NULL DEFAULT '[]'");
  db.exec("CREATE INDEX IF NOT EXISTS idx_stories_miaul ON stories(miaul_score DESC, id DESC)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_stories_band ON stories(narrative_band, miaul_score DESC)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_stories_fetched ON stories(fetched_at DESC)");
}

function migrateKind(db) {
  const cols = db.prepare("PRAGMA table_info(feed_status)").all().map((c) => c.name);
  if (!cols.includes("kind")) db.exec("ALTER TABLE feed_status ADD COLUMN kind TEXT NOT NULL DEFAULT 'rss'");
}

export const X_RATINGS = ["bad", "okay", "good"];

/** Server-side guard. Pulse should still skip stale finds client-side. */
export const X_MAX_AGE_HOURS = 24;

const X_CREATED_AT_KEYS = [
  "createdAt",
  "created_at",
  "postedAt",
  "posted_at",
  "tweetCreatedAt",
  "tweet_created_at",
  "tweetTime",
  "tweet_time",
];

/** First matching Pulse timestamp field, or null if omitted. */
export function parseXCreatedAt(input = {}) {
  let raw;
  for (const k of X_CREATED_AT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(input, k) && input[k] != null && input[k] !== "") {
      raw = input[k];
      break;
    }
  }
  if (raw === undefined) return null;
  let ms;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    ms = raw < 1e12 ? raw * 1000 : raw;
  } else {
    ms = Date.parse(String(raw));
  }
  if (!Number.isFinite(ms)) throw new Error("invalid createdAt");
  return new Date(ms).toISOString();
}

export function assertXItemFresh(createdAt, now = Date.now()) {
  if (!createdAt) return;
  const t = new Date(createdAt).getTime();
  if (!Number.isFinite(t)) throw new Error("invalid createdAt");
  const ageMs = now - t;
  if (ageMs > X_MAX_AGE_HOURS * 60 * 60 * 1000) {
    const err = new Error("too_old");
    err.code = "too_old";
    err.createdAt = new Date(t).toISOString();
    err.ageHours = Math.round((ageMs / 3_600_000) * 10) / 10;
    err.maxAgeHours = X_MAX_AGE_HOURS;
    throw err;
  }
}

/** Pulse POSTs curated X finds here. Dedicated table so Miaul/Discord stay untouched. */
function migrateX(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS x_items (
      id INTEGER PRIMARY KEY,
      url TEXT UNIQUE NOT NULL,
      author_handle TEXT,
      text TEXT,
      likes INTEGER,
      reposts INTEGER,
      fit_reason TEXT,
      criteria_tags TEXT,
      trend_id TEXT,
      fetched_at TEXT,
      created_at TEXT,
      rating TEXT,
      rated_at TEXT,
      note TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_x_items_time ON x_items(fetched_at DESC, id DESC);
  `);
  const cols = db.prepare("PRAGMA table_info(x_items)").all().map((c) => c.name);
  if (!cols.includes("rating")) db.exec("ALTER TABLE x_items ADD COLUMN rating TEXT");
  if (!cols.includes("rated_at")) db.exec("ALTER TABLE x_items ADD COLUMN rated_at TEXT");
  if (!cols.includes("note")) db.exec("ALTER TABLE x_items ADD COLUMN note TEXT");
  if (!cols.includes("created_at")) db.exec("ALTER TABLE x_items ADD COLUMN created_at TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS idx_x_items_rating ON x_items(rating, rated_at DESC)");
}

function migrateWatch(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS watch_state (
      source_id TEXT PRIMARY KEY,
      page_hash TEXT,
      seen TEXT NOT NULL DEFAULT '[]',
      abi TEXT NOT NULL DEFAULT '[]',
      scripts TEXT NOT NULL DEFAULT '[]',
      signals TEXT NOT NULL DEFAULT '[]',
      last_strings TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT
    );
  `);
  const cols = db.prepare("PRAGMA table_info(watch_state)").all().map((c) => c.name);
  if (!cols.includes("scripts")) db.exec("ALTER TABLE watch_state ADD COLUMN scripts TEXT NOT NULL DEFAULT '[]'");
  if (!cols.includes("signals")) db.exec("ALTER TABLE watch_state ADD COLUMN signals TEXT NOT NULL DEFAULT '[]'");
  if (!cols.includes("last_strings")) db.exec("ALTER TABLE watch_state ADD COLUMN last_strings TEXT NOT NULL DEFAULT '[]'");
  const storyCols = db.prepare("PRAGMA table_info(stories)").all().map((c) => c.name);
  if (!storyCols.includes("watch_json")) db.exec("ALTER TABLE stories ADD COLUMN watch_json TEXT NOT NULL DEFAULT ''");
}

export function getWatchState(db, sourceId) {
  const row = db.prepare(
    "SELECT page_hash, seen, abi, scripts, signals, last_strings FROM watch_state WHERE source_id = ?"
  ).get(sourceId);
  if (!row) return null;
  const parse = (raw) => {
    try { return JSON.parse(raw || "[]"); } catch { return []; }
  };
  return {
    pageHash: row.page_hash,
    seen: parse(row.seen),
    abi: parse(row.abi),
    scripts: parse(row.scripts),
    signals: parse(row.signals),
    lastStrings: parse(row.last_strings),
  };
}

export function setWatchState(db, sourceId, { pageHash, seen, abi, scripts, signals, lastStrings }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO watch_state (source_id, page_hash, seen, abi, scripts, signals, last_strings, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_id) DO UPDATE SET
      page_hash = excluded.page_hash,
      seen = excluded.seen,
      abi = excluded.abi,
      scripts = excluded.scripts,
      signals = excluded.signals,
      last_strings = excluded.last_strings,
      updated_at = excluded.updated_at
  `).run(
    sourceId,
    pageHash,
    JSON.stringify(seen || []),
    JSON.stringify(abi || []),
    JSON.stringify(scripts || []),
    JSON.stringify(signals || []),
    JSON.stringify(lastStrings || []),
    now
  );
}

export function setMeta(db, key, value) {
  db.prepare(
    `INSERT INTO meta(key, value) VALUES(?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}

export function getMeta(db, key) {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
  return row?.value ?? null;
}

export function upsertStories(db, feed, items) {
  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT INTO stories
      (hash, source_id, source_name, category, title, url, snippet, published_at, fetched_at, watch_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const touch = db.prepare(`
    UPDATE stories
       SET title = ?,
           snippet = ?,
           fetched_at = ?,
           published_at = CASE WHEN published_at IS NULL OR published_at = '' THEN ? ELSE published_at END,
           watch_json = CASE WHEN ? != '' THEN ? ELSE watch_json END
     WHERE id = ?
  `);
  let inserted = 0;
  db.exec("BEGIN");
  try {
    for (const item of items) {
      const hash = storyHash(item.url);
      let existing = findExistingStory(db, feed, item);
      let storyId = existing?.id ?? null;
      if (storyId) {
        touch.run(
          item.title,
          item.snippet || "",
          now,
          item.publishedAt,
          item.watchJson || "",
          item.watchJson || "",
          storyId
        );
      } else {
        try {
          const result = insert.run(
            hash,
            feed.id,
            feed.name,
            feed.category,
            item.title,
            item.url,
            item.snippet || "",
            item.publishedAt,
            now,
            item.watchJson || ""
          );
          storyId = Number(result.lastInsertRowid);
          inserted += 1;
        } catch {
          existing = findExistingStory(db, feed, item)
            || db.prepare("SELECT id FROM stories WHERE hash = ?").get(hash);
          storyId = existing?.id ?? null;
          if (storyId) {
            touch.run(
              item.title,
              item.snippet || "",
              now,
              item.publishedAt,
              item.watchJson || "",
              item.watchJson || "",
              storyId
            );
          }
        }
      }
      if (!storyId) continue;
      persistMiaulScore(db, storyId, scoreMiaul({
        title: item.title,
        snippet: item.snippet || "",
        publishedAt: item.publishedAt,
      }));
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return inserted;
}

export function setFeedStatus(db, feed, status) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO feed_status
      (source_id, source_name, category, kind, ok, http_status, error, item_count, inserted, last_fetch_at, last_ok_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_id) DO UPDATE SET
      source_name = excluded.source_name,
      category = excluded.category,
      kind = excluded.kind,
      ok = excluded.ok,
      http_status = excluded.http_status,
      error = excluded.error,
      item_count = excluded.item_count,
      inserted = excluded.inserted,
      last_fetch_at = excluded.last_fetch_at,
      last_ok_at = CASE WHEN excluded.ok = 1 THEN excluded.last_fetch_at ELSE feed_status.last_ok_at END
  `).run(
    feed.id,
    feed.name,
    feed.category,
    feed.kind || "rss",
    status.ok ? 1 : 0,
    status.httpStatus ?? null,
    status.error ?? null,
    status.itemCount ?? 0,
    status.inserted ?? 0,
    now,
    status.ok ? now : null
  );
}

export function pruneStaleSources(db, feedIds) {
  if (!feedIds.length) return 0;
  const placeholders = feedIds.map(() => "?").join(",");
  return db.prepare(
    `DELETE FROM feed_status WHERE source_id NOT IN (${placeholders})`
  ).run(...feedIds).changes;
}

export function pruneOld(db, days = 14) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  // Age by last seen (fetched_at), not article published_at. Feeds keep
  // serving old-dated items; published_at prune was delete+reinsert churn
  // that minted new ids and reset Discord receipts (Gus/Luffy loop).
  return db.prepare(
    `DELETE FROM stories
     WHERE fetched_at < ?
       AND NOT (${DURABLE_NAMED_PRUNE_SQL})`
  ).run(cutoff).changes;
}

function likeQuery(q) {
  return `%${String(q).replace(/[%_]/g, "")}%`;
}

export function persistMiaulScore(db, id, scored) {
  db.prepare(
    `UPDATE stories
     SET miaul_score = ?, miaul_template = ?, miaul_tickers = ?, miaul_reasons = ?,
         narrative_grade = ?, narrative_band = ?, overlay_json = ?
     WHERE id = ?`
  ).run(
    scored.score,
    scored.template,
    JSON.stringify(scored.tickers),
    JSON.stringify(scored.reasons),
    scored.grade ?? 0,
    scored.band || "",
    JSON.stringify((scored.overlays || []).map((o) => o.id)),
    id
  );
}

export function rescoreMiaul(db, { days = 3 } = {}) {
  let rows;
  if (!days) {
    rows = db.prepare("SELECT id, title, snippet, published_at FROM stories").all();
  } else {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    rows = db.prepare(
      `SELECT id, title, snippet, published_at FROM stories
        WHERE COALESCE(published_at, fetched_at) >= ?`
    ).all(cutoff);
  }
  db.exec("BEGIN");
  try {
    for (const row of rows) {
      persistMiaulScore(db, row.id, scoreMiaul({
        title: row.title,
        snippet: row.snippet,
        publishedAt: row.published_at,
      }));
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return rows.length;
}

const REDDIT_SOURCE_SQL = "(source_id LIKE 'reddit-%' OR source_id IN (SELECT source_id FROM feed_status WHERE kind = 'reddit'))";

function storyWhere({ q = "", source = "", category = "", channel = "wire" } = {}) {
  const where = [];
  const params = [];
  if (source) {
    where.push("source_id = ?");
    params.push(source);
  }
  if (channel === "miaul") {
    where.push("category != 'watch'");
    where.push("(miaul_template != 'weak-misc' AND miaul_score >= ?)");
    params.push(MIAUL_MIN);
    if (category && category !== "all") {
      where.push("(miaul_template = ? OR overlay_json LIKE ?)");
      params.push(category, `%"${category}"%`);
    }
  } else if (channel === "watch") {
    where.push("category = 'watch'");
  } else if (channel === "reddit") {
    where.push(REDDIT_SOURCE_SQL);
    if (category && category !== "all") {
      where.push("category = ?");
      params.push(category);
    }
  } else {
    where.push("category != 'watch'");
    where.push(`NOT ${REDDIT_SOURCE_SQL}`);
    if (category && category !== "all") {
      where.push("category = ?");
      params.push(category);
    }
  }
  if (q) {
    const like = likeQuery(q);
    where.push("(title LIKE ? COLLATE NOCASE OR snippet LIKE ? COLLATE NOCASE)");
    params.push(like, like);
  }
  return { where, params };
}

export function queryStories(db, {
  q = "",
  source = "",
  category = "",
  channel = "wire",
  limit = 80,
  offset = 0,
} = {}) {
  const { where, params } = storyWhere({ q, source, category, channel });
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const order = "ORDER BY COALESCE(published_at, fetched_at) DESC, id DESC";
  const total = db.prepare(`SELECT COUNT(*) AS n FROM stories ${clause}`).get(...params).n;
  const stories = db.prepare(
    `SELECT id, source_id, source_name, category, title, url, snippet, published_at, fetched_at,
            miaul_score, miaul_template, miaul_tickers, miaul_reasons,
            narrative_grade, narrative_band, overlay_json, watch_json, discord_posted_at
     FROM stories ${clause}
     ${order}
     LIMIT ? OFFSET ?`
  ).all(...params, Number(limit), Number(offset));
  const { where: countWhere, params: countParams } = storyWhere({ q, source: "", category, channel });
  const countClause = countWhere.length ? `WHERE ${countWhere.join(" AND ")}` : "";
  const grouped = db.prepare(
    `SELECT source_id, COUNT(*) AS n FROM stories ${countClause} GROUP BY source_id`
  ).all(...countParams);
  const source_counts = {};
  for (const row of grouped) source_counts[row.source_id] = row.n;
  return {
    stories: stories.map(shapeStory),
    total,
    source_counts,
  };
}

function shapeStory(row) {
  let tickers = [];
  let reasons = [];
  let overlays = [];
  let watch = null;
  try { tickers = JSON.parse(row.miaul_tickers || "[]"); } catch { /* ignore */ }
  try { reasons = JSON.parse(row.miaul_reasons || "[]"); } catch { /* ignore */ }
  try { overlays = JSON.parse(row.overlay_json || "[]"); } catch { /* ignore */ }
  try {
    const parsed = JSON.parse(row.watch_json || "null");
    if (parsed && parsed.v) watch = parsed;
  } catch { /* ignore */ }
  const { watch_json: _watchJson, overlay_json: _overlayJson, ...rest } = row;
  return {
    ...rest,
    miaul_tickers: tickers,
    miaul_reasons: reasons,
    overlays,
    watch,
    discord_posted_at: row.discord_posted_at || null,
  };
}

export function getStoryById(db, id) {
  const row = db.prepare(`
    SELECT id, source_id, source_name, category, title, url, snippet, published_at, fetched_at,
           miaul_score, miaul_template, miaul_tickers, miaul_reasons,
           narrative_grade, narrative_band, overlay_json, watch_json, discord_posted_at
      FROM stories WHERE id = ?
  `).get(Number(id));
  return row ? shapeStory(row) : null;
}

export function listSources(db) {
  return db.prepare(`
    SELECT
      f.source_id AS id,
      f.source_name AS name,
      f.category,
      f.kind,
      f.ok,
      f.http_status,
      f.error,
      f.item_count,
      f.inserted,
      f.last_fetch_at,
      f.last_ok_at,
      (SELECT COUNT(*) FROM stories s WHERE s.source_id = f.source_id) AS story_count
    FROM feed_status f
    ORDER BY f.source_name COLLATE NOCASE
  `).all();
}

export function trackerStatus(db) {
  const counts = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM stories) AS stories,
      (SELECT COUNT(*) FROM feed_status) AS sources,
      (SELECT COUNT(*) FROM feed_status WHERE ok = 1) AS ok,
      (SELECT COUNT(*) FROM feed_status WHERE ok = 0) AS fail,
      (SELECT COUNT(*) FROM stories
        WHERE category != 'watch'
          AND miaul_template != 'weak-misc' AND miaul_score >= ${MIAUL_MIN}) AS miaul,
      (SELECT COUNT(*) FROM stories WHERE category = 'watch') AS watch,
      (SELECT COUNT(*) FROM stories
        WHERE (source_id LIKE 'reddit-%' OR source_id IN (SELECT source_id FROM feed_status WHERE kind = 'reddit'))) AS reddit,
      (SELECT COUNT(*) FROM x_items) AS x
  `).get();
  return {
    stories: counts.stories,
    sources: counts.sources,
    ok: counts.ok,
    fail: counts.fail,
    miaul: counts.miaul,
    watch: counts.watch,
    reddit: counts.reddit,
    x: counts.x,
    lastRefreshAt: getMeta(db, "last_refresh_at"),
    lastXAt: getMeta(db, "last_x_at"),
    lastError: getMeta(db, "last_error"),
  };
}

function parseXTags(raw) {
  if (Array.isArray(raw)) return raw.map((t) => String(t).trim()).filter(Boolean);
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s) return [];
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parsed.map((t) => String(t).trim()).filter(Boolean);
    } catch { /* comma list or single tag */ }
    return s.split(",").map((t) => t.trim()).filter(Boolean);
  }
  return [];
}

function asIntOrNull(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function shapeXItem(row) {
  return {
    id: row.id,
    url: row.url,
    author_handle: row.author_handle || "",
    text: row.text || "",
    likes: row.likes,
    reposts: row.reposts,
    fit_reason: row.fit_reason || "",
    criteria_tags: parseXTags(row.criteria_tags),
    trend_id: row.trend_id || null,
    fetched_at: row.fetched_at || null,
    created_at: row.created_at || null,
    rating: X_RATINGS.includes(row.rating) ? row.rating : null,
    rated_at: row.rated_at || null,
    note: row.note || null,
  };
}

const X_SELECT = `id, url, author_handle, text, likes, reposts, fit_reason, criteria_tags, trend_id, fetched_at, created_at, rating, rated_at, note`;

export function upsertXItem(db, input = {}) {
  const url = String(input.url || "").trim();
  if (!url) throw new Error("url required");
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("invalid url");
    }
  } catch (err) {
    if (err.message === "invalid url") throw err;
    throw new Error("invalid url");
  }
  const suppliedCreated = parseXCreatedAt(input);
  assertXItemFresh(suppliedCreated);
  const prev = db.prepare(`SELECT ${X_SELECT} FROM x_items WHERE url = ?`).get(url);
  const has = (...keys) => keys.some((k) => Object.prototype.hasOwnProperty.call(input, k));
  const author = String(
    has("authorHandle", "author_handle") ? (input.authorHandle ?? input.author_handle) : (prev?.author_handle ?? "")
  ).trim().replace(/^@+/, "");
  const text = String(
    has("text", "summary") ? (input.text ?? input.summary) : (prev?.text ?? "")
  ).trim();
  const likes = has("likes") ? asIntOrNull(input.likes) : (prev?.likes ?? null);
  const reposts = has("reposts") ? asIntOrNull(input.reposts) : (prev?.reposts ?? null);
  const fitReason = String(
    has("fitReason", "fit_reason") ? (input.fitReason ?? input.fit_reason) : (prev?.fit_reason ?? "")
  ).trim();
  const tags = has("criteriaTags", "criteria_tags")
    ? parseXTags(input.criteriaTags ?? input.criteria_tags)
    : parseXTags(prev?.criteria_tags);
  const trendId = has("trendId", "trend_id")
    ? (String(input.trendId ?? input.trend_id ?? "").trim() || null)
    : (prev?.trend_id || null);
  const now = new Date().toISOString();
  const createdAt = suppliedCreated ?? prev?.created_at ?? null;
  db.prepare(`
    INSERT INTO x_items
      (url, author_handle, text, likes, reposts, fit_reason, criteria_tags, trend_id, fetched_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(url) DO UPDATE SET
      author_handle = excluded.author_handle,
      text = excluded.text,
      likes = excluded.likes,
      reposts = excluded.reposts,
      fit_reason = excluded.fit_reason,
      criteria_tags = excluded.criteria_tags,
      trend_id = excluded.trend_id,
      fetched_at = excluded.fetched_at,
      created_at = excluded.created_at
  `).run(url, author, text, likes, reposts, fitReason, JSON.stringify(tags), trendId, now, createdAt);
  setMeta(db, "last_x_at", now);
  const row = db.prepare(`SELECT ${X_SELECT} FROM x_items WHERE url = ?`).get(url);
  return { item: shapeXItem(row), created: !prev };
}

export function queryXItems(db, { q = "", limit = 80, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (q) {
    const like = likeQuery(q);
    where.push("(author_handle LIKE ? COLLATE NOCASE OR text LIKE ? COLLATE NOCASE OR fit_reason LIKE ? COLLATE NOCASE)");
    params.push(like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = db.prepare(`SELECT COUNT(*) AS n FROM x_items ${clause}`).get(...params).n;
  const rows = db.prepare(
    `SELECT ${X_SELECT} FROM x_items ${clause}
     ORDER BY fetched_at DESC, id DESC
     LIMIT ? OFFSET ?`
  ).all(...params, Number(limit), Number(offset));
  return { items: rows.map(shapeXItem), total };
}

export function setXFeedback(db, id, input = {}) {
  const rating = String(input.rating || "").trim();
  if (!rating) throw new Error("rating required");
  if (!X_RATINGS.includes(rating)) throw new Error("invalid rating");
  const prev = db.prepare(`SELECT ${X_SELECT} FROM x_items WHERE id = ?`).get(Number(id));
  if (!prev) throw new Error("x item not found");
  const now = new Date().toISOString();
  const note = Object.prototype.hasOwnProperty.call(input, "note")
    ? (String(input.note ?? "").trim().slice(0, 2000) || null)
    : (prev.note || null);
  db.prepare(`
    UPDATE x_items SET rating = ?, rated_at = ?, note = ? WHERE id = ?
  `).run(rating, now, note, Number(id));
  const row = db.prepare(`SELECT ${X_SELECT} FROM x_items WHERE id = ?`).get(Number(id));
  return { item: shapeXItem(row) };
}

export function queryXFeedbackSummary(db, { recentLimit = 50 } = {}) {
  const counts = { bad: 0, okay: 0, good: 0 };
  for (const row of db.prepare(
    `SELECT rating, COUNT(*) AS n FROM x_items WHERE rating IN ('bad', 'okay', 'good') GROUP BY rating`
  ).all()) {
    counts[row.rating] = row.n;
  }
  const recent = db.prepare(
    `SELECT ${X_SELECT} FROM x_items
     WHERE rating IN ('bad', 'okay', 'good')
     ORDER BY rated_at DESC, id DESC
     LIMIT ?`
  ).all(Number(recentLimit));
  return {
    counts,
    recent: recent.map((row) => ({
      url: row.url,
      author: row.author_handle || "",
      fitReason: row.fit_reason || "",
      criteriaTags: parseXTags(row.criteria_tags),
      rating: row.rating,
      rated_at: row.rated_at || null,
    })),
  };
}
