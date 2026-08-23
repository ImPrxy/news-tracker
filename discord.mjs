/**
 * Discord webhook outbox. Webhook URL lives in data/discord.json (gitignored).
 * Posts are article briefs — what happened and why it matters — not filter jargon.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  DATA_DIR,
  getStoryById,
  persistMiaulScore,
  findRecentDiscordFingerprint,
  recordDiscordFingerprints,
  markStoryDiscordReceipt,
} from "./db.mjs";
import { MIAUL_MIN, MIAUL_AUTO_MIN, scoreMiaul, isAutoMiaulHit, isDurableNamedKeep, DURABLE_NAMED_KEEP_SQL } from "./miaul.mjs";
import { stripHtml } from "./parse.mjs";

const CONFIG_PATH = join(DATA_DIR, "discord.json");
const AUTO_CAP = 1;
const GAP_MS = 450;
const UA =
  "NewsTracker/1.0 (localhost RSS reader; +http://127.0.0.1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function oneLine(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

function clip(s, n) {
  const text = String(s || "").replace(/\r\n/g, "\n").trim();
  if (text.length <= n) return text;
  return `${text.slice(0, n - 1)}…`;
}

export function loadDiscordConfig() {
  let file = {};
  try {
    file = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  } catch {
    file = {};
  }
  return {
    webhookUrl: String(process.env.DISCORD_WEBHOOK_URL || file.webhookUrl || "").trim(),
    testWebhookUrl: String(process.env.DISCORD_TEST_WEBHOOK_URL || file.testWebhookUrl || "").trim(),
    autoMiaul: file.autoMiaul !== false,
  };
}

export function saveDiscordConfig(cfg) {
  mkdirSync(DATA_DIR, { recursive: true });
  const prev = loadDiscordConfig();
  const next = {
    webhookUrl: cfg.webhookUrl ?? prev.webhookUrl,
    testWebhookUrl: cfg.testWebhookUrl ?? prev.testWebhookUrl,
    autoMiaul: cfg.autoMiaul ?? prev.autoMiaul,
  };
  writeFileSync(CONFIG_PATH, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

export function discordStatus() {
  const cfg = loadDiscordConfig();
  return {
    configured: Boolean(cfg.webhookUrl),
    testConfigured: Boolean(cfg.testWebhookUrl),
    autoMiaul: cfg.autoMiaul,
  };
}

function pickWebhook(test) {
  const cfg = loadDiscordConfig();
  const url = test ? cfg.testWebhookUrl : cfg.webhookUrl;
  if (!url) {
    throw new Error(test ? "Test webhook is not configured" : "Discord webhook is not configured");
  }
  return url;
}

function cleanCopy(raw) {
  let t = stripHtml(raw);
  t = t
    .replace(/\bsubmitted by \/u\/\S+/ig, " ")
    .replace(/\[link\]|\b\[comments\]/ig, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\b(read more|continue reading|click here)\b.*$/ig, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t;
}

function sentences(text) {
  return String(text || "")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 28 && s.length <= 280)
    .filter((s) => !/cookie|subscribe|sign up|privacy policy/i.test(s));
}

function foldKey(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tooClose(a, b) {
  const x = foldKey(a);
  const y = foldKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.includes(y) || y.includes(x)) return true;
  const aw = new Set(x.split(" ").filter((w) => w.length > 3));
  const bw = y.split(" ").filter((w) => w.length > 3);
  if (!bw.length) return false;
  const hit = bw.filter((w) => aw.has(w)).length;
  return hit / bw.length > 0.72;
}

function asSentence(title) {
  let t = cleanCopy(title).replace(/[.]+$/g, "");
  if (!t) return "";
  if (!/[.!?]$/.test(t)) t += ".";
  return t;
}

function stakesCloser(title, body) {
  const blob = `${title} ${body}`;
  const first = /\bfirst\b/i.test(blob);
  const rival = /rival\w*|challeng\w*|compet\w*/i.test(blob);
  const spacex = /spacex|falcon\s*9/i.test(blob);
  const reusable = /reusab|leg[- ]land|soft[- ]land|booster/i.test(blob);
  if (first && rival && spacex && reusable) {
    return "If the landing holds, SpaceX is no longer the only shop recovering an orbital booster in public.";
  }
  if (first && rival) {
    return "The headline is pitching a first — and a direct rival. That is the story.";
  }
  if (first && /china|chinese/i.test(blob) && reusable) {
    return "A first successful recovery is the whole game: crash, iterate, then fly the same booster again.";
  }
  return "";
}

/**
 * Punchy brief in the source's own facts. Does not invent tickers, contracts, or extra names.
 */
export function articleBrief(story, extraBody = "") {
  const title = cleanCopy(story.watch?.headline || story.title);
  const watch = story.watch || {};
  const intent = watch.intent || {};
  const rawBody = [
    extraBody,
    intent.meaning,
    watch.lede,
    story.snippet,
  ].filter(Boolean).join(" ");
  const body = cleanCopy(rawBody);

  const beats = [];
  const lead = asSentence(title);
  if (lead) beats.push(lead);

  if (intent.meaning && !tooClose(intent.meaning, lead)) {
    beats.push(intent.meaning.replace(/\s+/g, " ").trim());
  }

  for (const s of sentences(body)) {
    if (tooClose(s, lead)) continue;
    if (beats.some((b) => tooClose(s, b))) continue;
    beats.push(s);
    if (beats.length >= 4) break;
  }

  const closer = stakesCloser(title, body);
  if (closer && !beats.some((b) => tooClose(closer, b))) beats.push(closer);

  const text = beats.join("\n\n");
  return clip(text, 1800) || lead || "No usable article text in the feed.";
}

async function redditSelftext(url) {
  if (!/reddit\.com\/r\//i.test(url || "")) return "";
  try {
    const base = String(url).replace(/\/?(\?.*)?$/, "");
    const res = await fetch(`${base}.json`, {
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!res.ok) return "";
    const data = await res.json();
    const post = data?.[0]?.data?.children?.[0]?.data;
    return cleanCopy(post?.selftext || "");
  } catch {
    return "";
  }
}

export function buildThesis(story, extraBody = "") {
  const watch = story.category === "watch" || Boolean(story.watch?.v);
  const kind = watch ? "watch" : (story.miaul_score >= MIAUL_MIN && story.miaul_template && story.miaul_template !== "weak-misc" ? "miaul" : "wire");
  const color = kind === "watch" ? 0xc4a574 : kind === "miaul" ? 0x8fb4ff : 0xd4a017;
  return {
    kind,
    title: cleanCopy(story.watch?.headline || story.title),
    thesis: articleBrief(story, extraBody),
    footer: story.source_name || "",
    color,
  };
}

export function buildDiscordPayload(story, { test = false, extraBody = "" } = {}) {
  if (test) {
    return {
      username: "News Tracker",
      embeds: [{
        title: "Webhook test",
        description: "New Miaul-filter stories will post here as a short article brief — what happened and why it matters. Use **Post** on any card to send one by hand.",
        color: 0x8fb4ff,
        footer: { text: "News Tracker" },
      }],
    };
  }

  const built = buildThesis(story, extraBody);
  return {
    username: "News Tracker",
    embeds: [{
      title: clip(oneLine(built.title), 250),
      url: story.url,
      description: built.thesis,
      color: built.color,
      footer: { text: clip(oneLine(built.footer), 200) },
    }],
  };
}

async function postWebhook(url, payload) {
  const endpoint = url.includes("?") ? `${url}&wait=true` : `${url}?wait=true`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (res.status === 429) {
    let retry = 2;
    try { retry = JSON.parse(text).retry_after || retry; } catch { /* ignore */ }
    await sleep(Math.ceil(Number(retry) * 1000) + 250);
    return postWebhook(url, payload);
  }
  if (!res.ok) throw new Error(`Discord ${res.status}`);
  return true;
}

export async function sendTest() {
  const url = pickWebhook(true);
  await postWebhook(url, buildDiscordPayload(null, { test: true }));
  return { ok: true, test: true };
}

function safeHttpUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.toString();
  } catch {
    return "";
  }
}

export async function postManual({ title = "", body = "", url = "", test = false } = {}) {
  const webhook = pickWebhook(test);
  const headline = oneLine(title).slice(0, 250);
  const description = String(body || "").replace(/\r\n/g, "\n").trim().slice(0, 3900);
  const link = safeHttpUrl(url);
  if (!headline && !description) throw new Error("Write a title or a body");
  const embed = {
    title: headline || "Manual post",
    description: description || headline,
    color: test ? 0x6f6a61 : 0xd4a017,
    footer: { text: test ? "TEST CHANNEL" : "Manual post" },
  };
  if (link) embed.url = link;
  await postWebhook(webhook, { username: "News Tracker", embeds: [embed] });
  return { ok: true, test: Boolean(test) };
}

/** True only for a real send receipt. `skip` / `backfill` are not posts. */
export function isDiscordPosted(value) {
  const raw = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) return false;
  return Number.isFinite(Date.parse(raw));
}

function isNamedAnimalStory(story) {
  const overlays = story?.overlays || [];
  return overlays.some((o) => o === "animal" || o?.id === "animal");
}

export async function postStory(db, story, { force = false, test = false } = {}) {
  const webhook = pickWebhook(test);
  if (!story) throw new Error("story not found");
  if (!test && !force && isDiscordPosted(story.discord_posted_at)) {
    return { ok: true, skipped: true, postedAt: story.discord_posted_at };
  }
  if (!test && !force) {
    const prior = findRecentDiscordFingerprint(db, story, {
      forever: isNamedAnimalStory(story),
    });
    if (prior) {
      markStoryDiscordReceipt(db, story.id, prior.posted_at);
      return { ok: true, skipped: true, postedAt: prior.posted_at, reason: "fingerprint" };
    }
  }
  const extraBody = await redditSelftext(story.url);
  const payload = buildDiscordPayload(story, { extraBody });
  if (test && payload.embeds?.[0]) {
    payload.embeds[0].footer = { text: `${payload.embeds[0].footer?.text || ""} · TEST CHANNEL`.replace(/^ · /, "") };
    payload.embeds[0].color = 0x6f6a61;
  }
  await postWebhook(webhook, payload);
  if (test) return { ok: true, test: true, thesis: buildThesis(story, extraBody).thesis };
  const postedAt = new Date().toISOString();
  markStoryDiscordReceipt(db, story.id, postedAt);
  recordDiscordFingerprints(db, story, postedAt);
  return { ok: true, postedAt, thesis: buildThesis(story, extraBody).thesis };
}

export async function postNewMiaulHits(db, { log = console.log, since = "" } = {}) {
  const cfg = loadDiscordConfig();
  if (!cfg.webhookUrl || !cfg.autoMiaul) return { posted: 0, skipped: true };

  // Never dump a generic backlog. Named-animal auto hits stay eligible
  // even if they were skip-churned or not from this ingest — they were
  // hot and never successfully posted (hash/prune churn).
  if (since) {
    db.prepare(`
      UPDATE stories
         SET discord_posted_at = 'skip'
       WHERE discord_posted_at IS NULL
         AND fetched_at < ?
         AND NOT (${DURABLE_NAMED_KEEP_SQL})
    `).run(since);
  } else {
    db.prepare(`
      UPDATE stories
         SET discord_posted_at = 'skip'
       WHERE discord_posted_at IS NULL
         AND NOT (${DURABLE_NAMED_KEEP_SQL})
    `).run();
    return { posted: 0, skipped: true };
  }

  // Never trust stale DB scores. Re-score this-ingest rows plus durable
  // named-animal keeps (skip/null, never ISO-posted), persist, then
  // auto-post only if the LIVE score is ≥56 and the band is hot/rare.
  const rows = db.prepare(`
    SELECT id FROM stories
     WHERE category != 'watch'
       AND (
         (discord_posted_at IS NULL AND fetched_at >= ?)
         OR (${DURABLE_NAMED_KEEP_SQL})
       )
     ORDER BY id DESC
  `).all(since);

  const hits = [];
  for (const row of rows) {
    const story = getStoryById(db, row.id);
    if (!story) continue;
    const scored = scoreMiaul({
      title: story.title,
      snippet: story.snippet,
      publishedAt: story.published_at,
    });
    persistMiaulScore(db, story.id, scored);
    if (
      !isAutoMiaulHit(scored) ||
      scored.score < MIAUL_AUTO_MIN ||
      (scored.band !== "hot" && scored.band !== "rare") ||
      scored.band === "dead" ||
      scored.band === "boring"
    ) {
      // Marker only — not a send. Manual postStory still works.
      db.prepare("UPDATE stories SET discord_posted_at = 'skip' WHERE id = ?").run(story.id);
      continue;
    }
    if (isDiscordPosted(story.discord_posted_at)) continue;
    const prior = findRecentDiscordFingerprint(db, story, {
      forever: isDurableNamedKeep(scored),
    });
    if (prior) {
      // Same narrative already sent (possibly under another story id).
      markStoryDiscordReceipt(db, story.id, prior.posted_at);
      continue;
    }
    hits.push({ story, scored });
  }

  hits.sort((a, b) => b.scored.score - a.scored.score || b.story.id - a.story.id);

  let posted = 0;
  for (const { story, scored } of hits.slice(0, AUTO_CAP)) {
    if (!isAutoMiaulHit(scored) || scored.score < MIAUL_AUTO_MIN) {
      db.prepare("UPDATE stories SET discord_posted_at = 'skip' WHERE id = ?").run(story.id);
      continue;
    }
    try {
      const result = await postStory(db, story, { force: false });
      if (result.skipped) {
        log(`discord skip   ${result.reason || "already posted"} ${String(story.title).slice(0, 64)}`);
        continue;
      }
      posted += 1;
      log(`discord miaul  m=${scored.score} ${String(story.title).slice(0, 64)}`);
      await sleep(GAP_MS);
    } catch (err) {
      log(`discord err    ${err.message || err}`);
      break;
    }
  }

  db.prepare(`
    UPDATE stories
       SET discord_posted_at = 'skip'
     WHERE discord_posted_at IS NULL
       AND fetched_at >= ?
       AND NOT (${DURABLE_NAMED_KEEP_SQL})
  `).run(since);

  return { posted };
}
