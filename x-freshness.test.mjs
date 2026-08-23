import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  openDb,
  upsertXItem,
  parseXCreatedAt,
  assertXItemFresh,
  X_MAX_AGE_HOURS,
} from "./db.mjs";

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), "nt-x-fresh-"));
  const db = openDb(join(dir, "news.db"));
  return { db, dir };
}

function hoursAgo(h) {
  return new Date(Date.now() - h * 3600 * 1000).toISOString();
}

test("X_MAX_AGE_HOURS is 24", () => {
  assert.equal(X_MAX_AGE_HOURS, 24);
});

test("parseXCreatedAt reads common Pulse field names", () => {
  const iso = "2026-08-22T12:00:00.000Z";
  assert.equal(parseXCreatedAt({ createdAt: iso }), iso);
  assert.equal(parseXCreatedAt({ created_at: iso }), iso);
  assert.equal(parseXCreatedAt({ postedAt: iso }), iso);
  assert.equal(parseXCreatedAt({ tweet_created_at: iso }), iso);
  assert.equal(parseXCreatedAt({ tweetTime: iso }), iso);
  assert.equal(parseXCreatedAt({ url: "https://x.com/a/1" }), null);
  assert.equal(parseXCreatedAt({ createdAt: "" }), null);
});

test("parseXCreatedAt accepts unix seconds and ms", () => {
  const ms = Date.parse("2026-08-22T12:00:00.000Z");
  assert.equal(parseXCreatedAt({ createdAt: ms }), "2026-08-22T12:00:00.000Z");
  assert.equal(parseXCreatedAt({ createdAt: ms / 1000 }), "2026-08-22T12:00:00.000Z");
});

test("assertXItemFresh rejects createdAt older than 24h", () => {
  const now = Date.parse("2026-08-23T00:00:00.000Z");
  assert.doesNotThrow(() => assertXItemFresh(null, now));
  assert.doesNotThrow(() => assertXItemFresh("2026-08-22T01:00:00.000Z", now));
  assert.throws(() => assertXItemFresh("2026-08-21T23:00:00.000Z", now), (err) => {
    assert.equal(err.code, "too_old");
    assert.equal(err.maxAgeHours, 24);
    return true;
  });
});

test("upsert without createdAt still stores fetched_at as now", () => {
  const { db, dir } = tempDb();
  try {
    const before = Date.now();
    const { item, created } = upsertXItem(db, {
      url: "https://x.com/pulse/status/1",
      text: "fresh enough",
    });
    const after = Date.now();
    assert.equal(created, true);
    assert.equal(item.created_at, null);
    const fetched = Date.parse(item.fetched_at);
    assert.ok(fetched >= before && fetched <= after);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("upsert stores createdAt and accepts items under 24h", () => {
  const { db, dir } = tempDb();
  try {
    const createdAt = hoursAgo(2);
    const { item } = upsertXItem(db, {
      url: "https://x.com/pulse/status/2",
      authorHandle: "pulse",
      createdAt,
      text: "two hours old",
    });
    assert.equal(item.created_at, createdAt);
    assert.ok(item.fetched_at);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("upsert rejects createdAt older than 24h", () => {
  const { db, dir } = tempDb();
  try {
    assert.throws(() => upsertXItem(db, {
      url: "https://x.com/pulse/status/3",
      postedAt: hoursAgo(25),
      text: "stale",
    }), (err) => {
      assert.equal(err.code, "too_old");
      assert.equal(err.message, "too_old");
      return true;
    });
    const n = db.prepare("SELECT COUNT(*) AS n FROM x_items").get().n;
    assert.equal(n, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("upsert preserves created_at when omitted on re-POST", () => {
  const { db, dir } = tempDb();
  try {
    const createdAt = hoursAgo(1);
    upsertXItem(db, {
      url: "https://x.com/pulse/status/4",
      created_at: createdAt,
      text: "first",
    });
    const again = upsertXItem(db, {
      url: "https://x.com/pulse/status/4",
      text: "updated",
    });
    assert.equal(again.created, false);
    assert.equal(again.item.text, "updated");
    assert.equal(again.item.created_at, createdAt);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
