import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { MIAUL_MIN, scoreMiaul, DURABLE_NAMED_KEEP_SQL } from "./miaul.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = join(ROOT, "data");
export const DB_PATH = join(DATA_DIR, "news.db");

export function storyHash(url) {
  return createHash("sha256").update(url).digest("hex");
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
  migrateX(db);
  return db;
}

function migrateDiscord(db) {
  const cols = db.prepare("PRAGMA table_info(stories)").all().map((c) => c.name);
  if (cols.includes("discord_posted_at")) return;
  db.exec("ALTER TABLE stories ADD COLUMN discord_posted_at TEXT");
  db.exec("UPDATE stories SET discord_posted_at = 'backfill' WHERE discord_posted_at IS NULL");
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
    INSERT OR IGNORE INTO stories
      (hash, source_id, source_name, category, title, url, snippet, published_at, fetched_at, watch_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const scoreUpd = db.prepare(`
    UPDATE stories
       SET miaul_score = ?, miaul_template = ?, miaul_tickers = ?, miaul_reasons = ?,
           narrative_grade = ?, narrative_band = ?, overlay_json = ?
     WHERE hash = ?
  `);
  let inserted = 0;
  db.exec("BEGIN");
  try {
    for (const item of items) {
      const result = insert.run(
        storyHash(item.url),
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
      if (result.changes) inserted += 1;
      const scored = scoreMiaul({
        title: item.title,
        snippet: item.snippet || "",
        publishedAt: item.publishedAt,
      });
      scoreUpd.run(
        scored.score,
        scored.template,
        JSON.stringify(scored.tickers),
        JSON.stringify(scored.reasons),
        scored.grade ?? 0,
        scored.band || "",
        JSON.stringify((scored.overlays || []).map((o) => o.id)),
        storyHash(item.url)
      );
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
  // Keep unposted named-animal auto hits so Luffy/Gus-style stories
  // survive an old published_at until Discord actually sends them.
  return db.prepare(
    `DELETE FROM stories
     WHERE COALESCE(published_at, fetched_at) < ?
       AND NOT (${DURABLE_NAMED_KEEP_SQL})`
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
  } else {
    where.push("category != 'watch'");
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
      (SELECT COUNT(*) FROM x_items) AS x
  `).get();
  return {
    stories: counts.stories,
    sources: counts.sources,
    ok: counts.ok,
    fail: counts.fail,
    miaul: counts.miaul,
    watch: counts.watch,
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
    rating: X_RATINGS.includes(row.rating) ? row.rating : null,
    rated_at: row.rated_at || null,
    note: row.note || null,
  };
}

const X_SELECT = `id, url, author_handle, text, likes, reposts, fit_reason, criteria_tags, trend_id, fetched_at, rating, rated_at, note`;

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
  db.prepare(`
    INSERT INTO x_items
      (url, author_handle, text, likes, reposts, fit_reason, criteria_tags, trend_id, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(url) DO UPDATE SET
      author_handle = excluded.author_handle,
      text = excluded.text,
      likes = excluded.likes,
      reposts = excluded.reposts,
      fit_reason = excluded.fit_reason,
      criteria_tags = excluded.criteria_tags,
      trend_id = excluded.trend_id,
      fetched_at = excluded.fetched_at
  `).run(url, author, text, likes, reposts, fitReason, JSON.stringify(tags), trendId, now);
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
