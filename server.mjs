#!/usr/bin/env node
/**
 * Local news tracker. Binds to 127.0.0.1 only.
 * Open http://127.0.0.1:8790
 */

import { createServer } from "node:http";
import { appendFileSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FEEDS, CATEGORIES, CHANNELS, KINDS } from "./sources.mjs";
import { WATCHES } from "./watches.mjs";
import { DATA_DIR, listSources, openDb, queryStories, queryXItems, upsertXItem, setXFeedback, queryXFeedbackSummary, trackerStatus, getStoryById, X_MAX_AGE_HOURS } from "./db.mjs";
import { MIAUL_TEMPLATES } from "./miaul.mjs";
import { runIngest } from "./ingest.mjs";
import { discordStatus, postManual, postStory, sendTest } from "./discord.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(ROOT, "public");
const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 8790);
const INTERVAL_MS = Number(process.env.REFRESH_MS || 1 * 60 * 1000);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};

const db = openDb();
const CRASH_LOG = join(DATA_DIR, "crash.log");

function crashLog(kind, err) {
  const line = `[${new Date().toISOString()}] ${kind} ${err?.stack || err}\n`;
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    appendFileSync(CRASH_LOG, line);
  } catch {
    /* ignore log IO */
  }
  console.error(kind, err);
}

process.on("uncaughtException", (err) => {
  crashLog("uncaughtException", err);
  try { db.close(); } catch { /* ignore */ }
  process.exit(1);
});
process.on("unhandledRejection", (err) => {
  crashLog("unhandledRejection", err);
  try { db.close(); } catch { /* ignore */ }
  process.exit(1);
});

const state = {
  refreshing: false,
  lastSummary: null,
  lastError: null,
};

const sseClients = new Set();

function snapshot() {
  return {
    host: `http://${HOST}:${PORT}`,
    intervalMs: INTERVAL_MS,
    refreshing: state.refreshing,
    lastSummary: state.lastSummary,
    lastError: state.lastError,
    discord: discordStatus(),
    ...trackerStatus(db),
  };
}

function broadcast() {
  const payload = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

async function refresh(reason = "schedule") {
  if (state.refreshing) return snapshot();
  state.refreshing = true;
  state.lastError = null;
  broadcast();
  console.log(`refresh start (${reason})`);
  try {
    state.lastSummary = await runIngest(db);
  } catch (err) {
    state.lastError = err.message || String(err);
    console.error("refresh failed", err);
  } finally {
    state.refreshing = false;
    broadcast();
  }
  return snapshot();
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on("data", (c) => {
      n += c.length;
      if (n > 20_000) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("bad json"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(json),
  });
  res.end(json);
}

function readQuery(url) {
  const q = url.searchParams;
  return {
    q: (q.get("q") || "").trim().slice(0, 200),
    source: (q.get("source") || "").trim(),
    category: (q.get("category") || "").trim(),
    channel: (() => {
      const c = (q.get("channel") || "wire").trim();
      if (c === "miaul") return "miaul";
      if (c === "watch") return "watch";
      if (c === "reddit") return "reddit";
      return "wire";
    })(),
    limit: Math.min(200, Math.max(1, Number(q.get("limit") || 80))),
    offset: Math.max(0, Number(q.get("offset") || 0)),
  };
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  let filePath = url.pathname === "/" ? "/index.html" : url.pathname;
  if (filePath.includes("..")) {
    res.writeHead(400).end("bad path");
    return;
  }
  const abs = join(PUBLIC, filePath);
  try {
    const data = await readFile(abs);
    res.writeHead(200, {
      "Content-Type": MIME[extname(abs)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(data);
  } catch {
    res.writeHead(404).end("not found");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);

  if (url.pathname === "/api/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }

  if (url.pathname === "/api/status" && req.method === "GET") {
    sendJson(res, 200, snapshot());
    return;
  }

  if (url.pathname === "/api/stories" && req.method === "GET") {
    sendJson(res, 200, { ...queryStories(db, readQuery(url)), status: snapshot() });
    return;
  }

  // Pulse curated X finds. POST body: { url, authorHandle|author_handle, text|summary,
  // likes, reposts, fitReason|fit_reason, criteriaTags|criteria_tags, trendId|trend_id,
  // createdAt|created_at|postedAt|tweet_created_at }. Items older than X_MAX_AGE_HOURS
  // are rejected when a created time is supplied; omitted createdAt still upserts.
  if (url.pathname === "/api/x" && req.method === "GET") {
    sendJson(res, 200, {
      ...queryXItems(db, {
        q: (url.searchParams.get("q") || "").trim().slice(0, 200),
        limit: Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 80))),
        offset: Math.max(0, Number(url.searchParams.get("offset") || 0)),
      }),
      status: snapshot(),
    });
    return;
  }

  if (url.pathname === "/api/x" && req.method === "POST") {
    try {
      const body = await readJson(req);
      const result = upsertXItem(db, body);
      broadcast();
      sendJson(res, result.created ? 201 : 200, result);
    } catch (err) {
      if (err?.code === "too_old" || err?.message === "too_old") {
        sendJson(res, 400, {
          ok: false,
          error: "too_old",
          maxAgeHours: err.maxAgeHours ?? X_MAX_AGE_HOURS,
          createdAt: err.createdAt || null,
          ageHours: err.ageHours,
        });
        return;
      }
      const msg = err.message || "x upsert failed";
      const status = /required|invalid|bad json|body too large/i.test(msg) ? 400 : 500;
      sendJson(res, status, { error: msg });
    }
    return;
  }

  // Pulse reads this to bias keep/ignore. Counts + recent rated finds (no ML).
  if (url.pathname === "/api/x/feedback/summary" && req.method === "GET") {
    sendJson(res, 200, queryXFeedbackSummary(db, {
      recentLimit: Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 50))),
    }));
    return;
  }

  const xFeedback = url.pathname.match(/^\/api\/x\/(\d+)\/feedback$/);
  if (xFeedback && req.method === "POST") {
    try {
      const body = await readJson(req);
      const result = setXFeedback(db, xFeedback[1], body);
      sendJson(res, 200, result);
    } catch (err) {
      const msg = err.message || "x feedback failed";
      const status = /not found/i.test(msg) ? 404
        : /required|invalid|bad json|body too large/i.test(msg) ? 400
        : 500;
      sendJson(res, status, { error: msg });
    }
    return;
  }

  if (url.pathname === "/api/sources" && req.method === "GET") {
    const rows = listSources(db);
    const known = new Map(rows.map((r) => [r.id, r]));
    const catalog = [...FEEDS, ...WATCHES];
    const sources = catalog.map((feed) => {
      const row = known.get(feed.id);
      return {
        id: feed.id,
        name: feed.name,
        category: feed.category,
        kind: feed.kind || "rss",
        group: feed.group || "",
        ok: row?.ok ?? null,
        http_status: row?.http_status ?? null,
        error: row?.error ?? null,
        item_count: row?.item_count ?? 0,
        inserted: row?.inserted ?? 0,
        last_fetch_at: row?.last_fetch_at ?? null,
        last_ok_at: row?.last_ok_at ?? null,
        story_count: row?.story_count ?? 0,
      };
    });
    sendJson(res, 200, {
      channels: CHANNELS,
      categories: CATEGORIES,
      kinds: KINDS,
      templates: MIAUL_TEMPLATES,
      sources,
      status: snapshot(),
    });
    return;
  }

  if (url.pathname === "/api/refresh" && req.method === "POST") {
    sendJson(res, 202, { ok: true, refreshing: true });
    refresh("manual").catch((err) => console.error(err));
    return;
  }

  if (url.pathname === "/api/discord/test" && req.method === "POST") {
    try {
      sendJson(res, 200, await sendTest());
    } catch (err) {
      sendJson(res, 500, { error: err.message || "discord test failed" });
    }
    return;
  }

  if (url.pathname === "/api/discord/post" && req.method === "POST") {
    try {
      const body = await readJson(req);
      const story = getStoryById(db, body.id);
      if (!story) {
        sendJson(res, 404, { error: "story not found" });
        return;
      }
      sendJson(res, 200, await postStory(db, story, { force: true, test: Boolean(body.test) }));
    } catch (err) {
      sendJson(res, 500, { error: err.message || "discord post failed" });
    }
    return;
  }

  if (url.pathname === "/api/discord/manual" && req.method === "POST") {
    try {
      const body = await readJson(req);
      sendJson(res, 200, await postManual(body));
    } catch (err) {
      sendJson(res, 500, { error: err.message || "discord manual post failed" });
    }
    return;
  }

  if (url.pathname.startsWith("/api/")) {
    sendJson(res, 404, { error: "not found" });
    return;
  }

  await serveStatic(req, res);
});

server.listen(PORT, HOST, () => {
  console.log(`News tracker  http://${HOST}:${PORT}`);
  refresh("startup").catch((err) => console.error(err));
  setInterval(() => {
    refresh("schedule").catch((err) => console.error(err));
  }, INTERVAL_MS).unref();
});

function shutdown() {
  server.close();
  try { db.close(); } catch { /* ignore */ }
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
