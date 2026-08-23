import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, upsertStories, setFeedStatus, queryStories, trackerStatus } from "./db.mjs";
import { CHANNELS } from "./sources.mjs";

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), "nt-reddit-ch-"));
  const db = openDb(join(dir, "news.db"));
  return { db, dir };
}

const RSS = { id: "bbc", name: "BBC", category: "world", kind: "rss" };
const REDDIT = { id: "reddit-openai", name: "r/OpenAI", category: "tech", kind: "reddit" };
const WATCH = { id: "watch-named", name: "Named", category: "watch", kind: "watch" };

function seed(db) {
  upsertStories(db, RSS, [{
    title: "Wire headline",
    url: "https://example.com/wire",
    snippet: "rss",
    publishedAt: "2026-08-22T12:00:00Z",
  }]);
  upsertStories(db, REDDIT, [{
    title: "Reddit post",
    url: "https://www.reddit.com/r/OpenAI/comments/abc/post",
    snippet: "sub",
    publishedAt: "2026-08-22T13:00:00Z",
  }]);
  upsertStories(db, WATCH, [{
    title: "Watch hit",
    url: "https://example.com/watch",
    snippet: "diff",
    publishedAt: "2026-08-22T14:00:00Z",
    watchJson: JSON.stringify({ v: 1, headline: "Watch hit" }),
  }]);
  setFeedStatus(db, RSS, { ok: true, itemCount: 1, inserted: 1 });
  setFeedStatus(db, REDDIT, { ok: true, itemCount: 1, inserted: 1 });
  setFeedStatus(db, WATCH, { ok: true, itemCount: 1, inserted: 1 });
}

test("CHANNELS lists Reddit next to Wire without advertising it on Wire", () => {
  const ids = CHANNELS.map((c) => c.id);
  assert.deepEqual(ids, ["wire", "reddit", "miaul", "watch", "x"]);
  const wire = CHANNELS.find((c) => c.id === "wire");
  const reddit = CHANNELS.find((c) => c.id === "reddit");
  assert.match(wire.kicker, /RSS/);
  assert.doesNotMatch(wire.kicker, /Reddit/i);
  assert.match(reddit.kicker, /Subreddit/i);
});

test("Wire excludes reddit-kind stories; Reddit tab is reddit-only", () => {
  const { db, dir } = tempDb();
  try {
    seed(db);
    const wire = queryStories(db, { channel: "wire" });
    assert.deepEqual(wire.stories.map((s) => s.source_id), ["bbc"]);
    assert.equal(wire.total, 1);

    const reddit = queryStories(db, { channel: "reddit" });
    assert.deepEqual(reddit.stories.map((s) => s.source_id), ["reddit-openai"]);
    assert.equal(reddit.total, 1);

    const watch = queryStories(db, { channel: "watch" });
    assert.deepEqual(watch.stories.map((s) => s.source_id), ["watch-named"]);

    const status = trackerStatus(db);
    assert.equal(status.reddit, 1);
    assert.equal(status.watch, 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Reddit category filter matches Wire query pattern", () => {
  const { db, dir } = tempDb();
  try {
    seed(db);
    upsertStories(db, { id: "reddit-offbeat", name: "r/offbeat", category: "odd", kind: "reddit" }, [{
      title: "Odd reddit",
      url: "https://www.reddit.com/r/offbeat/comments/xyz/odd",
      snippet: "odd",
      publishedAt: "2026-08-22T15:00:00Z",
    }]);
    setFeedStatus(db, { id: "reddit-offbeat", name: "r/offbeat", category: "odd", kind: "reddit" }, {
      ok: true, itemCount: 1, inserted: 1,
    });

    const tech = queryStories(db, { channel: "reddit", category: "tech" });
    assert.deepEqual(tech.stories.map((s) => s.source_id), ["reddit-openai"]);

    const odd = queryStories(db, { channel: "reddit", category: "odd" });
    assert.deepEqual(odd.stories.map((s) => s.source_id), ["reddit-offbeat"]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
