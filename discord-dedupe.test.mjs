import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  openDb,
  upsertStories,
  pruneOld,
  getStoryById,
  recordDiscordFingerprints,
  findRecentDiscordFingerprint,
  persistMiaulScore,
} from "./db.mjs";
import { scoreMiaul, isDurableNamedKeep } from "./miaul.mjs";
import { isDiscordPosted, postStory } from "./discord.mjs";

const FEED = { id: "gnews-named-animal", name: "Named animal", category: "odd" };
const LUFFY = "These bizarre new beetles look so stretchy scientists named them Luffy";
const GUS = "T. rex named Gus sells for $50.1M to become the most expensive dinosaur";

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), "nt-dedupe-"));
  const db = openDb(join(dir, "news.db"));
  return { db, dir };
}

test("Gus/Luffy score as durable named keeps", () => {
  for (const title of [LUFFY, GUS]) {
    const scored = scoreMiaul({ title, snippet: title, publishedAt: "2024-01-01T00:00:00Z" });
    assert.equal(isDurableNamedKeep(scored), true, title);
  }
});

test("upsert keeps the same story id and discord receipt across URL churn", () => {
  const { db, dir } = tempDb();
  try {
    const added1 = upsertStories(db, FEED, [{
      title: LUFFY,
      url: "https://www.example.com/luffy?utm_source=news",
      snippet: LUFFY,
      publishedAt: "2024-06-01T00:00:00Z",
    }]);
    assert.equal(added1, 1);
    const first = db.prepare("SELECT id, discord_posted_at FROM stories").get();
    db.prepare("UPDATE stories SET discord_posted_at = ? WHERE id = ?")
      .run("2026-08-20T12:00:00.000Z", first.id);

    const added2 = upsertStories(db, FEED, [{
      title: LUFFY,
      url: "https://example.com/luffy?utm_campaign=round2",
      snippet: LUFFY,
      publishedAt: "2024-06-01T00:00:00Z",
    }]);
    assert.equal(added2, 0);
    const rows = db.prepare("SELECT id, discord_posted_at FROM stories").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, first.id);
    assert.equal(rows[0].discord_posted_at, "2026-08-20T12:00:00.000Z");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("upsert matches same source + normalized title when the URL fully changes", () => {
  const { db, dir } = tempDb();
  try {
    upsertStories(db, FEED, [{
      title: GUS,
      url: "https://news.google.com/rss/articles/OLDTOKEN",
      snippet: GUS,
      publishedAt: "2024-01-01T00:00:00Z",
    }]);
    const first = db.prepare("SELECT id FROM stories").get();
    const added = upsertStories(db, FEED, [{
      title: "T. rex named Gus sells for $50.1M to become the most expensive dinosaur!",
      url: "https://news.google.com/rss/articles/NEWTOKEN",
      snippet: GUS,
      publishedAt: "2024-01-01T00:00:00Z",
    }]);
    assert.equal(added, 0);
    const rows = db.prepare("SELECT id FROM stories").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, first.id);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("prune ages by fetched_at and never deletes named-animal keeps", () => {
  const { db, dir } = tempDb();
  try {
    upsertStories(db, FEED, [
      { title: LUFFY, url: "https://example.com/luffy", snippet: LUFFY, publishedAt: "2020-01-01T00:00:00Z" },
      { title: "Apple reports quarterly earnings beat as iPhone sales rise", url: "https://example.com/apple", snippet: "earnings", publishedAt: "2020-01-01T00:00:00Z" },
    ]);
    const old = "2020-08-01T00:00:00.000Z";
    db.prepare("UPDATE stories SET fetched_at = ?, published_at = ?").run(old, old);
    const luffy = db.prepare("SELECT id, overlay_json, miaul_score, narrative_band FROM stories WHERE url LIKE '%luffy'").get();
    persistMiaulScore(db, luffy.id, scoreMiaul({ title: LUFFY, snippet: LUFFY, publishedAt: old }));

    const pruned = pruneOld(db, 14);
    const titles = db.prepare("SELECT title FROM stories").all().map((r) => r.title);
    assert.ok(titles.some((t) => /Luffy/i.test(t)), "Luffy keep must survive prune");
    assert.ok(!titles.some((t) => /Apple/i.test(t)), "generic old row should prune");
    assert.ok(pruned >= 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recently re-seen old-published stories are not pruned", () => {
  const { db, dir } = tempDb();
  try {
    upsertStories(db, FEED, [{
      title: "Apple reports quarterly earnings beat as iPhone sales rise",
      url: "https://example.com/apple",
      snippet: "earnings",
      publishedAt: "2020-01-01T00:00:00Z",
    }]);
    assert.equal(pruneOld(db, 14), 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM stories").get().n, 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fingerprint skip marks a new story id without sending", async () => {
  const { db, dir } = tempDb();
  const prevFetch = globalThis.fetch;
  const prevHook = process.env.DISCORD_WEBHOOK_URL;
  process.env.DISCORD_WEBHOOK_URL = "https://example.test/webhook";
  let webhookCalls = 0;
  globalThis.fetch = async () => {
    webhookCalls += 1;
    return { ok: true, status: 204, text: async () => "" };
  };
  try {
    upsertStories(db, FEED, [{
      title: GUS,
      url: "https://example.com/gus-old",
      snippet: GUS,
      publishedAt: "2024-01-01T00:00:00Z",
    }]);
    const first = getStoryById(db, db.prepare("SELECT id FROM stories").get().id);
    const postedAt = "2026-08-21T03:00:00.000Z";
    recordDiscordFingerprints(db, first, postedAt);

    upsertStories(db, FEED, [{
      title: GUS,
      url: "https://example.com/gus-new-id-after-churn",
      snippet: GUS,
      publishedAt: "2024-01-01T00:00:00Z",
    }]);
    // Force a second row to simulate pre-fix churn already in the DB.
    db.prepare(`
      INSERT INTO stories (hash, source_id, source_name, category, title, url, snippet, published_at, fetched_at)
      VALUES ('deadbeef', ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(FEED.id, FEED.name, FEED.category, GUS, "https://other.example/gus", GUS, "2024-01-01T00:00:00Z", new Date().toISOString());
    const clone = getStoryById(db, db.prepare("SELECT id FROM stories WHERE hash = 'deadbeef'").get().id);
    assert.equal(isDiscordPosted(clone.discord_posted_at), false);

    const result = await postStory(db, clone, { force: false });
    assert.equal(result.skipped, true);
    assert.equal(result.reason, "fingerprint");
    assert.equal(webhookCalls, 0);
    assert.equal(isDiscordPosted(getStoryById(db, clone.id).discord_posted_at), true);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevHook === undefined) delete process.env.DISCORD_WEBHOOK_URL;
    else process.env.DISCORD_WEBHOOK_URL = prevHook;
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("successful post records fingerprints; force still sends", async () => {
  const { db, dir } = tempDb();
  const prevFetch = globalThis.fetch;
  const prevHook = process.env.DISCORD_WEBHOOK_URL;
  process.env.DISCORD_WEBHOOK_URL = "https://example.test/webhook";
  let webhookCalls = 0;
  globalThis.fetch = async () => {
    webhookCalls += 1;
    return { ok: true, status: 204, text: async () => "" };
  };
  try {
    upsertStories(db, FEED, [{
      title: LUFFY,
      url: "https://example.com/luffy-post",
      snippet: LUFFY,
      publishedAt: "2024-06-01T00:00:00Z",
    }]);
    const story = getStoryById(db, db.prepare("SELECT id FROM stories").get().id);
    const sent = await postStory(db, story, { force: false });
    assert.equal(sent.skipped, undefined);
    assert.equal(webhookCalls, 1);
    assert.ok(isDiscordPosted(sent.postedAt));
    assert.ok(findRecentDiscordFingerprint(db, story, { forever: true }));

    const again = await postStory(db, getStoryById(db, story.id), { force: false });
    assert.equal(again.skipped, true);
    assert.equal(webhookCalls, 1);

    const forced = await postStory(db, getStoryById(db, story.id), { force: true });
    assert.equal(forced.ok, true);
    assert.equal(forced.skipped, undefined);
    assert.equal(webhookCalls, 2);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevHook === undefined) delete process.env.DISCORD_WEBHOOK_URL;
    else process.env.DISCORD_WEBHOOK_URL = prevHook;
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("isDiscordPosted only accepts real ISO receipts", () => {
  assert.equal(isDiscordPosted("skip"), false);
  assert.equal(isDiscordPosted("backfill"), false);
  assert.equal(isDiscordPosted(null), false);
  assert.equal(isDiscordPosted("2026-08-21T03:00:00.000Z"), true);
});
