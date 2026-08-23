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
  markDiscordSkip,
  DISCORD_FOREVER_BLOCK_URLS,
  DISCORD_FOREVER_BLOCK_TITLES,
} from "./db.mjs";
import {
  scoreMiaul,
  isDurableNamedKeep,
  isMiaulHit,
  isAutoMiaulHit,
  isCuteClip,
  isHardwareHalo,
  MIAUL_CALIBRATION,
} from "./miaul.mjs";
import { isDiscordPosted, postStory, postNewMiaulHits } from "./discord.mjs";

const FEED = { id: "gnews-named-animal", name: "Named animal", category: "odd" };
const LUFFY = "These bizarre new beetles look so stretchy scientists named them Luffy";
const GUS = "T. rex named Gus sells for $50.1M to become the most expensive dinosaur";
const LUFFY_URL = "https://www.sciencedaily.com/releases/2026/08/260802223430.htm";
const GUS_URL = "https://www.nbcnews.com/news/us-news/t-rex-named-gus-sells-501-million-become-expensive-fossil-ever-sold-rcna587446";
const UNICORN = "Scientists used CRISPR to create gene-edited unicorn rabbits. The transgenic bunnies are a biotech first.";
const CHOPPER = "These bizarre new beetles look so fuzzy scientists named them Chopper";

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
      title: CHOPPER,
      url: "https://example.com/chopper-post",
      snippet: CHOPPER,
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

test("fail-gate skip must not wipe an ISO Discord receipt", () => {
  const { db, dir } = tempDb();
  try {
    upsertStories(db, FEED, [{
      title: CHOPPER,
      url: "https://example.com/chopper-iso",
      snippet: CHOPPER,
      publishedAt: "2024-06-01T00:00:00Z",
    }]);
    const row = db.prepare("SELECT id FROM stories").get();
    const iso = "2026-08-23T04:10:24.000Z";
    db.prepare("UPDATE stories SET discord_posted_at = ? WHERE id = ?").run(iso, row.id);
    assert.equal(markDiscordSkip(db, row.id), 0);
    assert.equal(getStoryById(db, row.id).discord_posted_at, iso);
    assert.equal(isDiscordPosted(getStoryById(db, row.id).discord_posted_at), true);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("durable named keep with skip + fingerprint must not auto-post again", async () => {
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
      title: UNICORN,
      url: "https://example.com/unicorn-rabbits",
      snippet: UNICORN,
      publishedAt: "2026-07-01T00:00:00Z",
    }]);
    const story = getStoryById(db, db.prepare("SELECT id FROM stories").get().id);
    const postedAt = "2026-08-20T12:00:00.000Z";
    recordDiscordFingerprints(db, story, postedAt);
    db.prepare("UPDATE stories SET discord_posted_at = 'skip' WHERE id = ?").run(story.id);
    persistMiaulScore(db, story.id, scoreMiaul({
      title: UNICORN,
      snippet: UNICORN,
      publishedAt: "2026-07-01T00:00:00Z",
    }));
    assert.equal(isDurableNamedKeep(scoreMiaul({ title: UNICORN, snippet: UNICORN, publishedAt: "2026-07-01T00:00:00Z" })), true);
    assert.equal(isDiscordPosted(getStoryById(db, story.id).discord_posted_at), false);

    const result = await postNewMiaulHits(db, { log() {}, since: "2020-01-01T00:00:00.000Z" });
    assert.equal(result.posted, 0);
    assert.equal(webhookCalls, 0);
    assert.equal(isDiscordPosted(getStoryById(db, story.id).discord_posted_at), true);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevHook === undefined) delete process.env.DISCORD_WEBHOOK_URL;
    else process.env.DISCORD_WEBHOOK_URL = prevHook;
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("same URL/title under a new story id fingerprint-skips forever for animal keeps", async () => {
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
      title: CHOPPER,
      url: "https://example.com/chopper-orig",
      snippet: CHOPPER,
      publishedAt: "2024-06-01T00:00:00Z",
    }]);
    const first = getStoryById(db, db.prepare("SELECT id FROM stories").get().id);
    recordDiscordFingerprints(db, first, "2020-01-01T00:00:00.000Z");

    db.prepare(`
      INSERT INTO stories (hash, source_id, source_name, category, title, url, snippet, published_at, fetched_at)
      VALUES ('chopper2', ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(FEED.id, FEED.name, FEED.category, CHOPPER, "https://example.com/chopper-orig", CHOPPER, "2024-06-01T00:00:00Z", new Date().toISOString());
    const clone = getStoryById(db, db.prepare("SELECT id FROM stories WHERE hash = 'chopper2'").get().id);
    persistMiaulScore(db, clone.id, scoreMiaul({
      title: CHOPPER,
      snippet: CHOPPER,
      publishedAt: "2024-06-01T00:00:00Z",
    }));
    assert.equal(isDurableNamedKeep(scoreMiaul({ title: CHOPPER, snippet: CHOPPER, publishedAt: "2024-06-01T00:00:00Z" })), true);
    assert.equal(isDiscordPosted(clone.discord_posted_at), false);
    assert.ok(findRecentDiscordFingerprint(db, clone, { forever: true }));
    assert.equal(findRecentDiscordFingerprint(db, clone, { forever: false }), null);

    const result = await postNewMiaulHits(db, { log() {}, since: "2020-01-01T00:00:00.000Z" });
    assert.equal(result.posted, 0);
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

test("Luffy ScienceDaily and Gus NBC URL/title are forever-blocked", async () => {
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
    assert.ok(DISCORD_FOREVER_BLOCK_URLS.includes(LUFFY_URL));
    assert.ok(DISCORD_FOREVER_BLOCK_URLS.includes(GUS_URL));
    assert.ok(DISCORD_FOREVER_BLOCK_TITLES.includes(LUFFY));
    assert.ok(DISCORD_FOREVER_BLOCK_TITLES.includes(GUS));

    const cases = [
      { title: LUFFY, url: LUFFY_URL },
      { title: "Unrelated headline about weather", url: LUFFY_URL },
      { title: GUS, url: GUS_URL },
      { title: GUS, url: "https://example.com/not-the-nbc-url" },
    ];
    for (const item of cases) {
      const hit = findRecentDiscordFingerprint(db, item, { forever: false });
      assert.ok(hit, `seed must match ${item.url} / ${item.title}`);
    }

    upsertStories(db, FEED, [{
      title: LUFFY,
      url: LUFFY_URL,
      snippet: LUFFY,
      publishedAt: "2026-07-01T00:00:00Z",
    }]);
    const story = getStoryById(db, db.prepare("SELECT id FROM stories").get().id);
    const sent = await postStory(db, story, { force: false });
    assert.equal(sent.skipped, true);
    assert.equal(sent.reason, "fingerprint");
    assert.equal(webhookCalls, 0);
    assert.equal(isDiscordPosted(getStoryById(db, story.id).discord_posted_at), true);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevHook === undefined) delete process.env.DISCORD_WEBHOOK_URL;
    else process.env.DISCORD_WEBHOOK_URL = prevHook;
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("openDb backfills fingerprints from existing ISO receipts", () => {
  const dir = mkdtempSync(join(tmpdir(), "nt-dedupe-"));
  const path = join(dir, "news.db");
  let db = openDb(path);
  try {
    upsertStories(db, FEED, [{
      title: CHOPPER,
      url: "https://example.com/chopper-backfill",
      snippet: CHOPPER,
      publishedAt: "2024-06-01T00:00:00Z",
    }]);
    const id = db.prepare("SELECT id FROM stories").get().id;
    db.prepare("UPDATE stories SET discord_posted_at = ? WHERE id = ?")
      .run("2026-08-20T12:00:00.000Z", id);
    db.prepare("DELETE FROM discord_post_fingerprints").run();
    db.close();

    db = openDb(path);
    const story = getStoryById(db, id);
    assert.ok(findRecentDiscordFingerprint(db, story, { forever: true }));
  } finally {
    try { db.close(); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Miaul calibration: Dodo cute-miss, Halo GPU not animal, LIGHTNING ticker miss, robot Lightning hit", () => {
  for (const c of MIAUL_CALIBRATION) {
    const scored = scoreMiaul({
      title: c.text,
      snippet: c.text,
      publishedAt: c.publishedAt || new Date().toISOString(),
    });
    const hit = isMiaulHit(scored);
    const auto = isAutoMiaulHit(scored);
    assert.equal(c.wantHit === false ? hit : hit, c.wantHit === false ? false : true, `${c.id} hit`);
    if (c.wantMin != null) assert.ok(scored.score >= c.wantMin, `${c.id} score ${scored.score} < ${c.wantMin}`);
    if (c.wantAuto != null) assert.equal(auto, c.wantAuto, `${c.id} auto`);
    if (c.wantCute) {
      assert.equal(scored.cuteClip, true, `${c.id} cuteClip`);
      assert.equal(isCuteClip(c.text), true, `${c.id} isCuteClip`);
      assert.equal(auto, false, `${c.id} must not auto`);
    }
    if (c.wantOverlayNot) {
      const ids = (scored.overlays || []).map((o) => o.id);
      assert.ok(!ids.includes(c.wantOverlayNot), `${c.id} overlay ${ids.join(",")}`);
    }
  }

  const halo = "CMP170Hx vs Strix Halo";
  assert.equal(isHardwareHalo(halo), true);
  const haloScored = scoreMiaul({ title: halo, snippet: halo, publishedAt: new Date().toISOString() });
  assert.ok(!(haloScored.overlays || []).some((o) => o.id === "animal"), "Strix Halo must not be animal");
  assert.equal(isAutoMiaulHit(haloScored), false);

  const whaleHalo = "NVIDIA's new Halo GPU is a whale of a semiconductor chip spotted in leaks";
  assert.equal(isHardwareHalo(whaleHalo), true);
  const whaleScored = scoreMiaul({ title: whaleHalo, snippet: whaleHalo, publishedAt: new Date().toISOString() });
  assert.ok(!(whaleScored.overlays || []).some((o) => o.id === "animal"), "Halo GPU whale idiom must not be animal");

  const lightningStock = "LIGHTNING stock jumps 12% after earnings as traders pile into the ticker on NASDAQ";
  const stockScored = scoreMiaul({ title: lightningStock, publishedAt: new Date().toISOString() });
  assert.equal(isAutoMiaulHit(stockScored), false);
  assert.ok(!(stockScored.tickers || []).some((t) => t.ticker === "LIGHTNING"), "bare LIGHTNING must not mint a ticker");

  const nemotron = "Would it be possible to distill DeepSeek V4 Flash 0731 onto Nemotron 3.5 Lightning?";
  const nemoScored = scoreMiaul({ title: nemotron, snippet: nemotron, publishedAt: new Date().toISOString() });
  assert.equal(isMiaulHit(nemoScored), false);
  assert.equal(isAutoMiaulHit(nemoScored), false);
  assert.ok(!(nemoScored.tickers || []).some((t) => t.ticker === "LIGHTNING"), "Nemotron Lightning must not mint a ticker");

  const robot = MIAUL_CALIBRATION.find((c) => c.id === "lightning-robot");
  const robotScored = scoreMiaul({ title: robot.text, publishedAt: new Date().toISOString() });
  assert.equal(isMiaulHit(robotScored), true);
  assert.equal(isAutoMiaulHit(robotScored), true);
  assert.ok((robotScored.tickers || []).some((t) => t.ticker === "LIGHTNING"));

  for (const title of [LUFFY, GUS, UNICORN]) {
    const scored = scoreMiaul({ title, snippet: title, publishedAt: "2026-07-01T00:00:00Z" });
    assert.equal(isCuteClip(title), false, title);
    assert.equal(isAutoMiaulHit(scored), true, title);
    assert.equal(isDurableNamedKeep(scored), true, title);
  }
});
