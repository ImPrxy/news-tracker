const PAGE = 80;
const state = {
  q: "",
  channel: "miaul",
  category: "all",
  source: "",
  stories: [],
  total: 0,
  sources: [],
  categories: [],
  channels: [],
  templates: [],
  kinds: [],
  status: {},
  dirty: false,
};

const $ = (id) => document.getElementById(id);
const listEl = $("list");
const emptyEl = $("empty");
const moreEl = $("more");
const catsEl = $("cats");
const sourcesEl = $("sources");
const countsEl = $("counts");
const liveEl = $("live");
const refreshBtn = $("refresh");
const manualBtn = $("manual-post");
const composerEl = $("composer");
const composerHeadline = $("composer-headline");
const composerBody = $("composer-body");
const composerUrl = $("composer-url");
const composerStatus = $("composer-status");
const composerSend = $("composer-send");
const composerTest = $("composer-test");
const composerCancel = $("composer-cancel");
const newBar = $("new-bar");
const clearSource = $("clear-source");
const searchInput = $("q");
const kickerEl = $("kicker");
const channelsEl = $("channels");

function esc(s) {
  return String(s ?? "");
}

function rel(iso) {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString();
}

function relAgo(iso) {
  const r = rel(iso);
  if (!r || r === "just now") return r;
  if (/^\d+[mhd]$/.test(r)) return `${r} ago`;
  return r;
}

function params(offset = 0) {
  const u = new URLSearchParams();
  u.set("channel", state.channel);
  if (state.q) u.set("q", state.q);
  if (state.source) u.set("source", state.source);
  if (state.category && state.category !== "all") u.set("category", state.category);
  u.set("limit", String(PAGE));
  u.set("offset", String(offset));
  return u;
}

async function getJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return res.json();
}

function renderCounts() {
  const s = state.status || {};
  const parts = [];
  if (state.channel === "miaul") {
    if (s.miaul != null) parts.push(`${s.miaul.toLocaleString()} miaul hits`);
    if (s.stories != null) parts.push(`${s.stories.toLocaleString()} in wire`);
  } else if (state.channel === "watch") {
    if (s.watch != null) parts.push(`${s.watch.toLocaleString()} detections`);
    if (s.stories != null) parts.push(`${s.stories.toLocaleString()} in wire`);
  } else if (state.channel === "x") {
    if (s.x != null) parts.push(`${s.x.toLocaleString()} X finds`);
    if (s.stories != null) parts.push(`${s.stories.toLocaleString()} in wire`);
  } else if (state.channel === "reddit") {
    if (s.reddit != null) parts.push(`${s.reddit.toLocaleString()} reddit`);
    if (s.stories != null) parts.push(`${s.stories.toLocaleString()} in wire`);
  } else {
    if (s.stories != null) parts.push(`${s.stories.toLocaleString()} stories`);
    if (s.miaul) parts.push(`${s.miaul} miaul`);
    if (s.watch) parts.push(`${s.watch} watch`);
    if (s.reddit) parts.push(`${s.reddit} reddit`);
    if (s.x) parts.push(`${s.x} x`);
  }
  if (s.ok != null) parts.push(`${s.ok} feeds ok`);
  if (s.fail) parts.push(`${s.fail} failed`);
  if (s.discord?.configured) parts.push("discord on");
  countsEl.textContent = parts.join(" · ") || "Waiting for first refresh";
  liveEl.hidden = !s.refreshing;
  refreshBtn.disabled = Boolean(s.refreshing);
  if (manualBtn) manualBtn.hidden = s.discord && s.discord.configured === false;
}

function setChannel(id, { keepSource = false } = {}) {
  state.channel = id;
  state.category = "all";
  if (!keepSource) state.source = "";
  document.body.classList.toggle("miaul", id === "miaul");
  document.body.classList.toggle("watch", id === "watch");
  document.body.classList.toggle("x", id === "x");
  const active = state.channels.find((c) => c.id === id);
  if (active) kickerEl.textContent = active.kicker || "";
  if (searchInput) {
    searchInput.placeholder = id === "x" ? "Search X finds  /" : "Search headlines  /";
  }
}

function renderChannels() {
  channelsEl.replaceChildren();
  for (const ch of state.channels) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "channel"
      + (ch.id === "miaul" ? " miaul" : "")
      + (ch.id === "watch" ? " watch" : "")
      + (ch.id === "x" ? " x" : "")
      + (state.channel === ch.id ? " active" : "");
    btn.textContent = ch.label;
    btn.addEventListener("click", () => {
      setChannel(ch.id);
      load(true);
    });
    channelsEl.append(btn);
  }
  document.body.classList.toggle("miaul", state.channel === "miaul");
  document.body.classList.toggle("watch", state.channel === "watch");
  document.body.classList.toggle("x", state.channel === "x");
  const active = state.channels.find((c) => c.id === state.channel);
  if (active) kickerEl.textContent = active.kicker;
}

function renderCats() {
  catsEl.replaceChildren();
  if (state.channel === "watch" || state.channel === "x") return;
  const chips = state.channel === "miaul" ? state.templates : state.categories;
  for (const cat of chips) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip" + (state.category === cat.id ? " active" : "");
    btn.textContent = cat.label;
    btn.addEventListener("click", () => {
      state.category = cat.id;
      state.source = "";
      load(true);
    });
    catsEl.append(btn);
  }
}

function kindLabel(kind) {
  const row = (state.kinds || []).find((k) => k.id === kind);
  return row?.label || kind || "RSS";
}

function sourceKind(id) {
  return state.sources.find((src) => src.id === id)?.kind || "rss";
}

function sourceSortKey(name) {
  return String(name || "")
    .replace(/^r\//i, "")
    .replace(/^the\s+/i, "")
    .toLowerCase();
}

function bySourceName(a, b) {
  const cmp = sourceSortKey(a.name).localeCompare(sourceSortKey(b.name), undefined, { sensitivity: "base" });
  return cmp || String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" });
}

function appendSource(src) {
  const view = src.view_count;
  const wire = src.story_count || 0;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "source" + (state.source === src.id ? " active" : "");
  if (state.channel === "miaul") {
    btn.title = `${view || 0} Miaul · ${wire} in Wire`;
  } else {
    btn.title = src.error || src.name;
  }
  const dot = document.createElement("span");
  dot.className = "dot" + (src.ok === 1 ? " ok" : src.ok === 0 ? " fail" : "");
  const name = document.createElement("span");
  name.className = "source-name";
  name.textContent = src.name;
  const n = document.createElement("span");
  n.className = "source-n";
  n.textContent = view > 0 ? view : "";
  btn.append(dot, name, n);
  btn.addEventListener("click", () => {
    state.source = state.source === src.id ? "" : src.id;
    load(true);
  });
  sourcesEl.append(btn);
}

function appendSourceGroup(label, members) {
  if (!members.length) return;
  const heading = document.createElement("p");
  heading.className = "source-group";
  heading.textContent = label;
  sourcesEl.append(heading);
  for (const src of members.sort(bySourceName)) appendSource(src);
}

function renderSources() {
  sourcesEl.replaceChildren();
  clearSource.hidden = !state.source;
  const railTitle = document.querySelector(".rail-head h2");
  if (railTitle) railTitle.textContent = state.channel === "x" ? "X feed" : "Sources";
  if (state.channel === "x") {
    clearSource.hidden = true;
    const heading = document.createElement("p");
    heading.className = "source-group";
    heading.textContent = "Pulse";
    const note = document.createElement("p");
    note.className = "x-rail-note";
    note.textContent = "Curated finds posted locally. The tracker does not scrape X.";
    sourcesEl.append(heading, note);
    return;
  }
  const rows = state.sources.filter((src) => {
    if (state.channel === "watch") return src.kind === "watch";
    if (src.kind === "watch") return false;
    if (state.channel === "reddit") return src.kind === "reddit";
    if (src.kind === "reddit") return state.channel === "miaul";
    if (state.channel === "miaul") return true;
    return state.category === "all" || src.category === state.category;
  });

  if (state.channel === "watch") {
    appendSourceGroup("Named", rows.filter((src) => (src.group || "named") === "named"));
    appendSourceGroup("Gov", rows.filter((src) => src.group === "gov"));
    return;
  }

  const cats = (state.categories || []).filter((cat) => cat.id !== "all");
  const groups = state.channel !== "miaul" && state.category !== "all"
    ? cats.filter((cat) => cat.id === state.category)
    : cats;
  for (const cat of groups) {
    appendSourceGroup(cat.label, rows.filter((src) => src.category === cat.id));
  }
}

function tagClass(t) {
  const u = String(t || "").toUpperCase();
  if (u.includes("ABI")) return "abi";
  if (u.includes("STAGED")) return "staged";
  if (u.includes("BUILD")) return "build";
  if (u.includes("STRING")) return "js";
  if (u.includes("DEPLOY")) return "deploy";
  if (u.includes("HEADLINE") || u.includes("NEWS")) return "html";
  if (u.includes("SECURITY")) return "security";
  if (u.includes("TRACKING")) return "deploy";
  if (u.includes("PRODUCT")) return "abi";
  return "";
}

function looksLikeCode(s) {
  return /[{};=]|\bfunction\s|\btypeof\s|\breturn\s+[A-Za-z$]{1,8}[\[(]|\)\{|\]\[/.test(String(s || ""));
}

function extractHeadlines(text) {
  const parts = String(text || "").split(/\n|•/).map((s) => s.replace(/^["“]+|[."”]+$/g, "").trim());
  return parts.filter((s) => (
    s.length >= 24
    && s.length <= 140
    && !looksLikeCode(s)
    && (s.match(/ /g) || []).length >= 4
    && /[A-Z]/.test(s)
    && !/shipped new UI copy|what changed|public HTML|cache-bust|script path/i.test(s)
  ));
}

function intentFrom(story, payload) {
  if (payload.intent && payload.intent.meaning) return payload.intent;
  const who = payload.host || story.source_name || "This site";
  const bits = [
    story.title,
    payload.headline,
    payload.lede,
    story.snippet,
    ...(payload.evidence || []).map((e) => `${e.quote} ${e.why || ""} ${e.detail || ""}`),
    ...(payload.tags || []),
  ].join("\n");
  const headlines = extractHeadlines(bits);
  const tracking = /google[_ ]?tag|gtm|statsig|analytics|_setakid|_setipr|tag manager|biometricevent/i.test(bits);
  const security = /content.security|csp |two-factor|\b2fa\b|password reset|\bcve-|vulnerab|security patch|\bhsts\b|breach/i.test(bits);
  const product = /holder rewards|claimrewards|fee-share|fee distribution|on-chain|staged · not live/i.test(bits);
  const mascot = /mascot|character copy|companion/i.test(bits);
  const rebuild = /cache-bust|redeploy|bundler split|deploy only|no new copy|hashed filename/i.test(bits);

  if (product) {
    return {
      label: "Product update",
      meaning: `${who} is wiring a real product surface (rewards, claiming, or a contract call) into the public site. That is stronger than a press headline — it is code for a feature, even if it is still flagged off.`,
    };
  }
  if (mascot) {
    return {
      label: "Brand update",
      meaning: `${who} added named-character / mascot copy. Treat it as a campaign or persona launch, not a protocol change.`,
    };
  }
  if (security && !headlines.length) {
    return {
      label: "Security update",
      meaning: `${who} changed login, headers, or patch-related copy/scripts. This is site hardening or an auth flow — not a news story and not a new coin.`,
    };
  }
  if (headlines.length) {
    const extra = tracking
      ? " The garbled JavaScript snippets and Google Tag refresh are the site republishing tracking code in the background — not a second announcement, and not something to act on."
      : rebuild
        ? " Some script files also got new hashes, which is a normal republish next to the news."
        : " Read it as a press or homepage comms change.";
    return {
      label: "News update",
      meaning: `${who} put a new public headline on the site: “${headlines[0]}”.${extra}`,
    };
  }
  if (tracking) {
    return {
      label: "Tracking update",
      meaning: `${who} refreshed analytics or ad-tag scripts (Google Tag, Statsig, or similar). No new public headline. Routine plumbing — ignore unless you are watching their tracker vendors.`,
    };
  }
  if (rebuild) {
    return {
      label: "Rebuild",
      meaning: `${who} shipped a new frontend build (new hashed JS files) without changing the words on the page. Routine deploy, not a new program.`,
    };
  }
  return {
    label: "General update",
    meaning: `${who} changed something in the public HTML or JavaScript. We could not map it to news, a product feature, or a security patch. Low signal unless a readable headline shows up on the next scan.`,
  };
}

function helixSvg() {
  return '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.55" aria-hidden="true"><path d="M5 2c4 2.8 4 5.2 0 8s-4 5.2 0 6"/><path d="M13 2c-4 2.8-4 5.2 0 8s4 5.2 0 6"/><path d="M6.2 5h5.6M6.2 9h5.6M6.2 13h5.6"/></svg>';
}

function watchPayload(story) {
  if (story.watch && story.watch.v) return story.watch;
  const raw = story.snippet || "";
  const lines = raw.split("\n");
  const tags = [];
  let body = raw;
  if (/BUILD|ABI|STRING|HEADLINE|STAGED|DEPLOY/.test(lines[0] || "")) {
    for (const part of lines[0].split(" · ")) {
      const t = part.trim();
      if (t) tags.push(t);
    }
    body = lines.slice(1).join("\n").trim();
  }
  const cut = body.search(/\nWhat changed\b/i);
  const lede = (cut >= 0 ? body.slice(0, cut) : body).trim();
  const rest = cut >= 0 ? body.slice(cut).trim() : "";
  const evidence = rest
    ? [{ kind: "note", quote: "What we saw", detail: "", why: rest, meta: "" }]
    : [];
  return {
    v: 0,
    headline: story.title,
    lede,
    tags,
    host: "",
    url: story.url,
    evidence,
  };
}

function meaningNode(intent) {
  const box = document.createElement("div");
  box.className = "watch-meaning";
  const kicker = document.createElement("p");
  kicker.className = "watch-meaning-kicker";
  kicker.textContent = intent.label || "General update";
  const p = document.createElement("p");
  p.className = "watch-meaning-body";
  p.textContent = intent.meaning;
  box.append(kicker, p);
  return box;
}

function evidenceNode(ev) {
  const row = document.createElement("div");
  row.className = "ev";
  const icon = document.createElement("div");
  icon.className = "ev-icon " + (ev.kind || "note");
  if (ev.kind === "abi") icon.innerHTML = helixSvg();
  else if (ev.kind === "js" || ev.kind === "script") icon.textContent = "JS";
  else if (ev.kind === "html") icon.textContent = "H1";
  else icon.textContent = "i";
  const body = document.createElement("div");
  body.className = "ev-body";
  const q = document.createElement("p");
  q.className = "ev-quote";
  q.textContent = ev.kind === "js" ? `“${ev.quote}”` : (ev.quote || "");
  if (ev.detail) {
    const d = document.createElement("span");
    d.className = "ev-detail";
    d.textContent = ` ${ev.detail}`;
    q.append(d);
  }
  const why = document.createElement("p");
  why.className = "ev-why";
  why.textContent = ev.why || "";
  const meta = document.createElement("p");
  meta.className = "ev-meta";
  meta.textContent = ev.meta || "";
  body.append(q);
  if (ev.why) body.append(why);
  if (ev.meta) body.append(meta);
  row.append(icon, body);
  return row;
}

function watchNode(story) {
  const payload = watchPayload(story);
  const intent = intentFrom(story, payload);
  const article = document.createElement("article");
  article.className = "story watch-card";
  const summary = document.createElement("button");
  summary.type = "button";
  summary.className = "watch-summary";
  summary.setAttribute("aria-expanded", "false");

  const meta = document.createElement("div");
  meta.className = "meta";
  const detected = document.createElement("span");
  detected.className = "detected";
  detected.textContent = `♦ DETECTED · ${(payload.host || story.source_name || "").toUpperCase()}`;
  meta.append(detected);

  const title = document.createElement("h3");
  title.className = "title";
  title.textContent = payload.headline || story.title;

  const lede = document.createElement("p");
  lede.className = "watch-lede";
  lede.textContent = payload.lede || "";

  const tags = document.createElement("div");
  tags.className = "watch-tags";
  const shownTags = [intent.label, ...(payload.tags || []).filter((t) => t.toUpperCase() !== intent.label.toUpperCase())];
  for (const t of shownTags) {
    const span = document.createElement("span");
    span.className = "wtag " + tagClass(t);
    span.textContent = t;
    tags.append(span);
  }

  const foot = document.createElement("div");
  foot.className = "watch-foot";
  const link = document.createElement("a");
  const href = (payload.url || story.url || "").replace(/#watch-.*$/, "") || story.url;
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = payload.host || story.source_name;
  link.addEventListener("click", (e) => e.stopPropagation());
  const hint = document.createElement("span");
  hint.className = "watch-hint";
  hint.textContent = `${rel(story.published_at || story.fetched_at)} · click to expand`;
  foot.append(link, hint);

  summary.append(meta, title);
  if (payload.lede) summary.append(lede);
  if (shownTags.length) summary.append(tags);
  summary.append(meaningNode(intent));
  summary.append(foot);

  const evidence = document.createElement("div");
  evidence.className = "watch-evidence";
  evidence.hidden = true;
  for (const ev of payload.evidence || []) evidence.append(evidenceNode(ev));
  evidence.append(meaningNode(intent));

  summary.addEventListener("click", () => {
    const open = article.classList.toggle("open");
    summary.setAttribute("aria-expanded", open ? "true" : "false");
    evidence.hidden = !open;
    const when = rel(story.published_at || story.fetched_at);
    hint.textContent = open ? `${when} · click to collapse` : `${when} · click to expand`;
  });

  article.append(discordActions(story), summary, evidence);
  return article;
}

function alreadyPosted(story) {
  return /^\d{4}-\d{2}-\d{2}T/.test(String(story.discord_posted_at || ""));
}

function discordActions(story) {
  const box = document.createElement("div");
  box.className = "discord-actions";
  box.append(discordBtn(story, false), discordBtn(story, true));
  return box;
}

function discordBtn(story, test) {
  const btn = document.createElement("button");
  btn.type = "button";
  const posted = !test && alreadyPosted(story);
  btn.className = "discord-btn" + (test ? " test" : "") + (posted ? " posted" : "");
  btn.textContent = test ? "Test" : posted ? "Posted" : "Post";
  btn.title = test ? "Send to your private test webhook" : "Send to the live Discord channel";
  btn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = test ? "Testing…" : "Posting…";
    try {
      const res = await fetch("/api/discord/post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: story.id, test: Boolean(test) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (test) {
        btn.disabled = false;
        btn.textContent = "Test";
      } else {
        btn.textContent = "Posted";
        btn.classList.add("posted");
        story.discord_posted_at = data.postedAt || new Date().toISOString();
      }
    } catch (err) {
      btn.disabled = false;
      btn.textContent = test ? "Test" : "Retry";
      btn.title = err.message || "Discord failed";
    }
  });
  return btn;
}

function fmtCount(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "";
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}k`;
  return String(Math.trunc(v));
}

const X_FEEDBACK = [
  { id: "bad", label: "This was bad" },
  { id: "okay", label: "This was okay" },
  { id: "good", label: "This was good" },
];

function paintXFeedback(box, rating) {
  for (const btn of box.querySelectorAll(".x-fb-btn")) {
    const on = btn.dataset.rating === rating;
    btn.classList.toggle("selected", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
}

function xFeedback(item) {
  const box = document.createElement("div");
  box.className = "x-feedback";
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Rate this find");
  for (const r of X_FEEDBACK) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "x-fb-btn " + r.id;
    btn.dataset.rating = r.id;
    btn.textContent = r.label;
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.disabled) return;
      for (const b of box.querySelectorAll(".x-fb-btn")) b.disabled = true;
      try {
        const res = await fetch(`/api/x/${item.id}/feedback`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rating: r.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        const next = data.item || {};
        item.rating = next.rating || r.id;
        item.rated_at = next.rated_at || new Date().toISOString();
        if (Object.prototype.hasOwnProperty.call(next, "note")) item.note = next.note;
        paintXFeedback(box, item.rating);
      } catch (err) {
        btn.title = err.message || "Feedback failed";
      } finally {
        for (const b of box.querySelectorAll(".x-fb-btn")) b.disabled = false;
      }
    });
    box.append(btn);
  }
  paintXFeedback(box, item.rating);
  return box;
}

function xNode(item) {
  const wrap = document.createElement("div");
  wrap.className = "x-card";

  const a = document.createElement("a");
  a.className = "story";
  a.href = item.url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";

  const meta = document.createElement("div");
  meta.className = "meta";
  const author = document.createElement("span");
  const handle = String(item.author_handle || "").replace(/^@+/, "");
  author.textContent = handle ? `@${handle}` : "X";
  meta.append(author);
  const time = document.createElement("span");
  time.className = "time";
  const when = item.created_at || item.fetched_at;
  time.textContent = relAgo(when);
  if (when) time.title = new Date(when).toLocaleString();
  meta.append(time);
  const bits = [];
  if (item.likes != null) bits.push(`${fmtCount(item.likes)} likes`);
  if (item.reposts != null) bits.push(`${fmtCount(item.reposts)} reposts`);
  if (bits.length) {
    const eng = document.createElement("span");
    eng.className = "x-eng";
    eng.textContent = bits.join(" · ");
    meta.append(eng);
  }

  const title = document.createElement("h3");
  title.className = "title";
  title.textContent = esc(item.text || item.url);
  a.append(meta, title);

  if (item.fit_reason) {
    const why = document.createElement("p");
    why.className = "why";
    why.textContent = item.fit_reason;
    a.append(why);
  }
  const tags = item.criteria_tags || [];
  if (tags.length) {
    const row = document.createElement("div");
    row.className = "tickers";
    for (const t of tags) {
      const chip = document.createElement("span");
      chip.className = "ticker";
      chip.textContent = t;
      row.append(chip);
    }
    a.append(row);
  }
  wrap.append(a, xFeedback(item));
  return wrap;
}

function storyNode(story) {
  if (state.channel === "x") return xNode(story);
  const kind = sourceKind(story.source_id);
  if (kind === "watch" || state.channel === "watch") return watchNode(story);

  const a = document.createElement("a");
  a.className = "story";
  a.href = story.url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  const meta = document.createElement("div");
  meta.className = "meta";
  const src = document.createElement("span");
  src.textContent = story.source_name;
  meta.append(src);
  if (kind && kind !== "rss") {
    const tag = document.createElement("span");
    tag.className = "kind";
    tag.textContent = kindLabel(kind);
    meta.append(tag);
  }
  const time = document.createElement("span");
  time.className = "time";
  time.textContent = rel(story.published_at || story.fetched_at);
  meta.append(time);
  if (state.channel === "miaul") {
    const band = document.createElement("span");
    const bandId = story.narrative_band || "";
    band.className = "score band-" + (bandId || "dead");
    band.textContent = `${(bandId || "hit").toUpperCase()} ${story.miaul_score}`;
    const tmpl = document.createElement("span");
    const overlays = story.overlays?.length
      ? story.overlays.join(" · ")
      : (story.miaul_template || "").replace(/-/g, " ");
    tmpl.textContent = overlays;
    meta.append(band, tmpl);
  }
  const title = document.createElement("h3");
  title.className = "title";
  title.textContent = esc(story.title);
  a.append(meta, title);
  if (story.snippet) {
    const snip = document.createElement("p");
    snip.className = "snippet";
    snip.textContent = story.snippet;
    a.append(snip);
  }
  if (state.channel === "miaul") {
    const tickers = story.miaul_tickers || [];
    if (tickers.length) {
      const row = document.createElement("div");
      row.className = "tickers";
      for (const t of tickers) {
        const chip = document.createElement("span");
        chip.className = "ticker";
        chip.textContent = t.ticker || t;
        row.append(chip);
      }
      a.append(row);
    }
    const reasons = (story.miaul_reasons || []).slice(0, 4);
    if (reasons.length) {
      const why = document.createElement("p");
      why.className = "why";
      why.textContent = reasons.join(" · ");
      a.append(why);
    }
  }
  const wrap = document.createElement("div");
  wrap.className = "story-row";
  wrap.append(a, discordActions(story));
  return wrap;
}

function renderList(items, append) {
  if (!append) listEl.replaceChildren();
  for (const story of items) listEl.append(storyNode(story));
  const shown = state.stories.length;
  emptyEl.replaceChildren();
  emptyEl.hidden = shown > 0;
  const src = state.sources.find((row) => row.id === state.source);
  const name = src?.name || "this source";
  const wireN = src?.story_count || 0;
  const copy = document.createElement("p");
  copy.className = "empty-copy";
  if (state.status.refreshing && !state.source && !state.q && shown === 0 && !state.total) {
    copy.textContent = "Fetching feeds…";
  } else if (state.q) {
    copy.textContent = state.channel === "x" ? "No matching X finds." : "No matching headlines.";
  } else if (state.source && state.channel === "miaul") {
    copy.textContent = `No Miaul hits from ${name}.`;
  } else if (state.source && state.channel === "watch") {
    copy.textContent = `No site diffs from ${name} yet.`;
  } else if (state.source && state.channel === "reddit") {
    copy.textContent = `No Reddit stories from ${name}.`;
  } else if (state.source) {
    copy.textContent = `No stories from ${name}.`;
  } else if (state.channel === "miaul") {
    copy.textContent = "No Miaul/Liz-shaped stories in the current window.";
  } else if (state.channel === "watch") {
    copy.textContent = "No site diffs yet. The first pass stores a baseline.";
  } else if (state.channel === "x") {
    copy.textContent = "No X finds yet. Pulse POSTs curated posts to /api/x.";
  } else if (state.channel === "reddit") {
    copy.textContent = "No Reddit stories yet.";
  } else {
    copy.textContent = "No stories yet.";
  }
  emptyEl.append(copy);
  if (shown === 0 && state.source && state.channel === "miaul" && wireN > 0) {
    const jump = document.createElement("button");
    jump.type = "button";
    jump.className = "text-btn empty-action";
    const dest = sourceKind(state.source) === "reddit" ? "reddit" : "wire";
    jump.textContent = dest === "reddit" ? `View ${wireN} in Reddit` : `View ${wireN} in Wire`;
    jump.addEventListener("click", () => {
      setChannel(dest, { keepSource: true });
      load(true);
    });
    emptyEl.append(jump);
  }
  moreEl.hidden = shown >= state.total || shown === 0;
}

async function load(reset) {
  const offset = reset ? 0 : state.stories.length;
  const path = state.channel === "x" ? "/api/x" : "/api/stories";
  const data = await getJson(`${path}?${params(offset)}`);
  state.status = data.status || state.status;
  state.total = data.total;
  const rows = state.channel === "x" ? (data.items || []) : (data.stories || []);
  state.stories = reset ? rows : state.stories.concat(rows);
  state.dirty = false;
  newBar.hidden = true;
  if (data.source_counts) {
    for (const src of state.sources) {
      src.view_count = data.source_counts[src.id] || 0;
    }
  }
  renderChannels();
  renderCats();
  renderSources();
  renderCounts();
  renderList(rows, !reset);
}

async function loadSources() {
  const data = await getJson("/api/sources");
  state.channels = data.channels || [
    { id: "wire", label: "Wire", kicker: "Local · RSS · Headlines only" },
    { id: "reddit", label: "Reddit", kicker: "Subreddits · Headlines only" },
    { id: "miaul", label: "Miaul", kicker: "Narrative grade × Elon / gov / justice / animals" },
    { id: "watch", label: "Watch", kicker: "Site diffs · public HTML/JS · allowlist" },
    { id: "x", label: "X", kicker: "Pulse curated finds · local POST" },
  ];
  state.categories = data.categories;
  state.templates = data.templates || [];
  state.kinds = data.kinds || [];
  const prev = new Map(state.sources.map((src) => [src.id, src.view_count]));
  state.sources = (data.sources || []).map((src) => ({
    ...src,
    view_count: prev.get(src.id),
  }));
  state.status = data.status || state.status;
  renderChannels();
  renderCats();
  renderSources();
  renderCounts();
}

let searchTimer = 0;
searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = searchInput.value.trim();
    load(true);
  }, 180);
});
$("search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  state.q = searchInput.value.trim();
  load(true);
});
refreshBtn.addEventListener("click", async () => {
  await fetch("/api/refresh", { method: "POST" });
});
moreEl.addEventListener("click", () => load(false));
clearSource.addEventListener("click", () => {
  state.source = "";
  load(true);
});
newBar.addEventListener("click", () => load(true));

function setComposerOpen(open) {
  composerEl.hidden = !open;
  composerStatus.hidden = true;
  composerStatus.textContent = "";
  composerSend.disabled = false;
  if (composerTest) composerTest.disabled = false;
  if (open) {
    composerHeadline.focus();
  } else {
    composerHeadline.value = "";
    composerBody.value = "";
    composerUrl.value = "";
  }
}

function inComposer() {
  return !composerEl.hidden && composerEl.contains(document.activeElement);
}

async function sendManualPost(test) {
  const title = composerHeadline.value.trim();
  const body = composerBody.value.trim();
  const url = composerUrl.value.trim();
  if (!title && !body) {
    composerStatus.hidden = false;
    composerStatus.className = "composer-status err";
    composerStatus.textContent = "Write a title or a body.";
    return;
  }
  composerSend.disabled = true;
  if (composerTest) composerTest.disabled = true;
  composerStatus.hidden = false;
  composerStatus.className = "composer-status";
  composerStatus.textContent = test ? "Sending to test channel…" : "Sending…";
  try {
    const res = await fetch("/api/discord/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, body, url, test: Boolean(test) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (test) {
      composerStatus.textContent = "Sent to test channel.";
      composerSend.disabled = false;
      if (composerTest) composerTest.disabled = false;
    } else {
      composerStatus.textContent = "Sent.";
      setTimeout(() => setComposerOpen(false), 400);
    }
  } catch (err) {
    composerSend.disabled = false;
    if (composerTest) composerTest.disabled = false;
    composerStatus.className = "composer-status err";
    composerStatus.textContent = err.message || "Send failed";
  }
}

manualBtn.addEventListener("click", () => setComposerOpen(true));
composerCancel.addEventListener("click", () => setComposerOpen(false));
composerSend.addEventListener("click", () => sendManualPost(false));
if (composerTest) composerTest.addEventListener("click", () => sendManualPost(true));
composerEl.addEventListener("click", (e) => {
  if (e.target === composerEl) setComposerOpen(false);
});
composerEl.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    sendManualPost(false);
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "/" && document.activeElement !== searchInput && !inComposer()) {
    e.preventDefault();
    searchInput.focus();
  }
  if (e.key === "Escape") {
    if (!composerEl.hidden) {
      setComposerOpen(false);
      return;
    }
    if (searchInput.value) {
      searchInput.value = "";
      state.q = "";
      load(true);
    }
  }
  if ((e.key === "r" || e.key === "R") && document.activeElement !== searchInput && !inComposer()) {
    fetch("/api/refresh", { method: "POST" });
  }
});

const events = new EventSource("/api/events");
events.addEventListener("message", (ev) => {
  const next = JSON.parse(ev.data);
  const wasRefreshing = state.status.refreshing;
  const prevXAt = state.status.lastXAt;
  state.status = next;
  renderCounts();
  if (state.channel === "x" && next.lastXAt && next.lastXAt !== prevXAt) {
    if (window.scrollY < 80) load(true);
    else {
      state.dirty = true;
      newBar.hidden = false;
    }
  }
  if (wasRefreshing && !next.refreshing) {
    loadSources();
    if (window.scrollY < 80) load(true);
    else {
      state.dirty = true;
      newBar.hidden = false;
    }
  }
});

loadSources()
  .then(() => load(true))
  .catch((err) => {
    countsEl.textContent = err.message;
  });
