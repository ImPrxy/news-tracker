/**
 * Narrative grader for Miaul.
 *
 * Not a list of stories to hunt. Every headline is graded on how
 * mintable the *shape* is, then crossed with bullish memecoin overlays.
 *
 * Grade (boring/old → rare/hot): freshness, rarity, heat, character, visual.
 * Overlay: Elon/companies, government, justice-for, animals, AI-named, corp mascot, science/record.
 *
 * A hit needs viral potential (playful / unique) AND a memecoin overlay.
 * Dead and boring policy/price stories stay on Wire.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const MIAUL_MIN = 32;
/** Auto-post bar sits above the Miaul floor so dull/notable junk stays off Discord. */
export const MIAUL_AUTO_MIN = 56;

const ANIMAL_CORE =
  "frog|toad|penguin|bear|whale|raccoon|seal|elephant|otter|fox|wolf|cat|kitty|dog|puppy|retriever|shiba|duck|goose|chicken|pigeon|crow|owl|bat|mouse|rat|hamster|capybara|sloth|koala|panda|tiger|lion|monkey|ape|gorilla|chimp|dolphin|shark|octopus|squid|crab|turtle|snake|lizard|gecko|axolotl|newt|goat|pig|horse|deer|moose|camel|llama|alpaca|kangaroo|platypus|beaver|badger|hedgehog|squirrel|chipmunk|bison|buffalo|cow|bull|sheep|lamb|rabbit|bunny|hare|mole|weasel|ferret|mink|walrus|manatee|narwhal|orca|humpback|halo|parrot|peacock|flamingo|pelican|stork|heron|eagle|hawk|vulture|raven|magpie|sparrow|finch|canary|robin|turkey|swan|ibis|toucan|macaw|wombat|quokka|lemur|meerkat|hyena|jackal|coyote|dingo|puma|cougar|lynx|bobcat|cheetah|leopard|jaguar|panther|croc|alligator|iguana|chameleon|komodo|salamander|tadpole|mascot|cryptid|goblin|spiderman|slime|beetle|insect|dinosaur|fossil|tyrannosaurus|stegosaurus|triceratops|mammoth|unicorn";

const ANIMALS = new RegExp(
  `\\b(?:(?:${ANIMAL_CORE})(?:e?s)?|t\\.?\\s*rex(?:es)?|mice|geese|wolves|puppies|bunnies|kitties)\\b`,
  "i"
);

function hasCreature(text) {
  const raw = String(text || "");
  // Halo is a fish token, but Strix/AMD/GPU/CPU "Halo" is hardware.
  const probe = isHardwareHalo(raw) ? raw.replace(/\bhalos?\b/gi, " ") : raw;
  return ANIMALS.test(probe);
}

const DULL =
  /\b(price at|prices? (hit|reach|rise|fall)|plastic prn|waste dumps?|recycling|affordability|interest rates?|inflation|quarterly|premier league|battery drain|opinion\b|proposed changes to|illegal waste|endangered species (law|act)|species at risk|county fair|ugliest dog|disney(?:land|sea)?|cast member|airpods|accessory|naming new mascot|seeks .{0,40}(input|suggestions)|college .{0,50}mascot)\b/i;

const POLICY_QUOTE =
  /\b(act|bill|plan|should|would|could|death|extinction|stab|price|level|opinion|proposed|changes?|affordability)\b/i;

function looksLikeName(raw) {
  const words = String(raw || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 3) return false;
  if (POLICY_QUOTE.test(raw)) return false;
  if (/^(the|a|an|to|of|for|and|own|save)\b/i.test(words[0])) return false;
  return words.every((w) => /^[A-Z0-9]/.test(w) || /^[A-Z][a-z]+$/.test(w) || /^[a-z][a-z]+[A-Z]/.test(w));
}

const NAMEDISH =
  /\b(named|nicknamed|name is|called|literally called|it'?s called|using \w+ as|dubbed)\b/i;

const GENE_EDIT =
  /\b(crispr|cas9|gene[- ]edit(?:ed|ing)?|transgenic|genetically[- ](?:modified|engineered|edited)|genetic(?:ally)? engineered?|designer (?:pet|animal)|chimera|chimeric)\b/i;

const CUTE_VIRAL =
  /\b(viral|trending|#1 trending|million(?:s)?(?: of)? views)\b/i;

const CUTE_MEDIA =
  /\b(views?|clip|video|footage|tiktok|youtube|instagram|reel|shorts?|camera|filmed)\b/i;

const CUTE_SOFT =
  /\b(cute|adorable|precious|fluffy|snuggl\w*|cuddly|wholesome|heartwarming|melts hearts|sweetest|so cute|\baw+\b|puppy eyes)\b/i;

const ODD_ANIMAL_HOOK =
  /\b(first ever|first time|never before|unnamed|broke the pattern|went rogue|escaped|isolated|rogue|mascot|petition|discovered|world record|highest ever|new genus|new species|newly (?:discovered|named)|gen(?:us)?\.?\s*nov)\b/i;

const NAMED_SPECIES =
  /\b(new (?:genus|species|beetles?|insects?)|species named|genus named|named (?:them|it|after)|named a new)\b/i;

const AUCTION_RECORD = /\b(auction|sold for|sells for|for a record)\b/i;

const FOSSIL_SALE = /\b(auction|sold for|sells for|for a record|most expensive|record price)\b/i;

const FOSSIL_CREATURE = /\b(t\.?\s*rex|tyrannosaurus|dinosaur|fossil|stegosaurus|triceratops|mammoth)\b/i;

const EVERYDAY_CUTE =
  /\b(swim(?:s|ming)?|ocean|beach|waves?|harbor|fetch|zoomies|belly|tail wag|first wave)\b/i;

const CUTE_GRIEF =
  /\b(griev(?:e|es|ed|ing)|heal(?:s|ed|ing)? after los|los(?:ing|t) .{0,28}best friend|rescued (?:kitten|kitty|cat|puppy|dog|pet) helps|helps .{0,40}(?:heal|griev))\b/i;

const DODO_BRAND = /\bthe dodo\b/i;

const GENERIC_NAME_LEAD =
  /^(The|This|That|These|Those|Meet|Watch|See|Save|From|With|After|When|While|Where|What|Your|Our|His|Her|Its|Their|Some|Many|Most|Each|Every|Another|Other|Adorable|Cute|Baby|Little|Tiny|Wild|Giant|Great|Good|Best|Viral|New)$/i;

const BREED_MOD =
  /^(golden|labrador|german|siberian|border|irish|english|american|african|asian|wild|baby|cute|adorable)$/i;

function isBiotechAnimal(text) {
  if (!hasCreature(text)) return false;
  if (GENE_EDIT.test(text) || /\bbiotech\b/i.test(text)) return true;
  if (/\bunicorns?\b/i.test(text) && /\b(rabbits?|bunn(?:y|ies)|dogs?|cats?|mice|mouse|pupp(?:y|ies))\b/i.test(text)) {
    return true;
  }
  if (/\bglow(?:-in-the-dark|ing)\b/i.test(text) && /\b(rabbits?|bunn(?:y|ies))\b/i.test(text)) return true;
  return false;
}

/** Named T.rex/dino/fossil sale, or any creature + auction/record hook. */
function isRareCreatureSale(text) {
  if (!hasCreature(text) || DULL.test(text)) return false;
  if (NAMEDISH.test(text) && FOSSIL_CREATURE.test(text) && FOSSIL_SALE.test(text)) return true;
  return AUCTION_RECORD.test(text) && /\brecord\b/i.test(text);
}

function hasRareAnimalHook(text) {
  if (isBiotechAnimal(text)) return true;
  if (ODD_ANIMAL_HOOK.test(text)) return true;
  if (hasCreature(text) && NAMED_SPECIES.test(text)) return true;
  if (isRareCreatureSale(text)) return true;
  if (hasCreature(text) && /\b(record journey|scientists? (?:just )?(?:found|discovered|named (?:them|it)))\b/i.test(text)) {
    return true;
  }
  return false;
}

function nameTheAnimalRe() {
  const species = ANIMALS.source.replace(/\\b/g, "");
  return new RegExp(`\\b([A-Z][a-z]{2,14})\\s+the\\s+(?:[A-Za-z]+\\s+){0,2}${species}`, "g");
}

/** Named animal: "named X" / "called X" / "Leonardo the golden retriever". */
export function hasRealAnimalName(text) {
  if (NAMEDISH.test(text)) return true;
  for (const m of String(text || "").matchAll(nameTheAnimalRe())) {
    if (!GENERIC_NAME_LEAD.test(m[1])) return true;
  }
  return false;
}

/**
 * Cute everyday/viral animal clip without a rare/odd/gene-edit/discovery hook.
 * A pet name alone does not save it. Infer from soft cute language, views/video,
 * everyday swim/beach/ocean cues, Dodo-style grief/rescue clips, or The Dodo
 * branding — the title does not need viral/clip/TikTok.
 */
export function isCuteClip(text) {
  if (!hasCreature(text)) return false;
  if (hasRareAnimalHook(text)) return false;
  if (isBiotechAnimal(text) || isRareCreatureSale(text)) return false;
  if (DODO_BRAND.test(text) || CUTE_GRIEF.test(text)) return true;
  return CUTE_SOFT.test(text) || CUTE_MEDIA.test(text) || CUTE_VIRAL.test(text) || EVERYDAY_CUTE.test(text);
}

/** Halo as a GPU / APU / chip / NVIDIA / AMD product — not a fish. */
export function isHardwareHalo(text) {
  const t = String(text || "");
  if (!/\bhalo\b/i.test(t)) return false;
  return (
    /\b(gpu|gpus|graphics(?: cards?)?|nvidia|geforce|rtx|amd|radeon|strix|ryzen|apu|cpus?|semiconductor|chip(?:set)?s?|foundry|tsmc|wafer|silicon|blackwell|cuda)\b/i.test(t)
    || /\bcmp\d/i.test(t)
  );
}

/** LLM / model Lightning (Nemotron, DeepSeek distill) — not the humanoid robot. */
export function isModelLightning(text) {
  const t = String(text || "");
  if (!/\blightning\b/i.test(t)) return false;
  if (isRobotRaceRecord(t) || /\b(?:robots?|humanoids?|androids?|droids?)\b/i.test(t)) return false;
  return /\b(nemotron|deepseek|distill|llm|qwen|mistral|llama|v\d+|flash\s*\d+)\b/i.test(t);
}

/** Named robot Lightning (race/Bolt/humanoid) — not a ticker or model name. */
export function isNamedRobotLightning(text) {
  const t = String(text || "");
  if (!/\blightning\b/i.test(t)) return false;
  if (isModelLightning(t)) return false;
  if (isRobotRaceRecord(t)) return true;
  return /\b(?:robots?|humanoids?|androids?|droids?)\b/i.test(t);
}

/** SpaceX/Tesla price/cost explainers — not mintable, even with an Elon word. */
export function isPriceExplainer(text) {
  const t = String(text || "");
  if (!/\b(spacex|tesla|starship|starlink|falcon\s*9|elon|musk)\b/i.test(t)) return false;
  if (NAMEDISH.test(t) || /\b(mascot|character|meme)\b/i.test(t)) return false;
  return (
    /\b(ticket prices?|price explainer|launch cost|how much .{0,28}(cost|price))\b/i.test(t) ||
    (/\b(explainer|explains?)\b/i.test(t) && /\b(price|prices|cost|costs|ticket)\b/i.test(t))
  );
}

/** "Dez the snapping turtle" / "named Luffy" — not "the shelter is called X". */
export function hasMintableAnimalName(text) {
  const t = String(text || "");
  for (const m of t.matchAll(nameTheAnimalRe())) {
    if (!GENERIC_NAME_LEAD.test(m[1])) return true;
  }
  if (!hasCreature(t)) return false;
  for (const m of t.matchAll(
    /\b(?:name is|named|nicknamed|dubbed)(?:\s+(?:it|him|her|them))?\s+[“"']?([A-Z][a-z]{2,14})/g
  )) {
    if (!/^(Agency|Sponsor|County|Services|Shelter|The|Their|His|Her|Him|Them|Its|Our|A)$/.test(m[1])) {
      return true;
    }
  }
  return false;
}

/** Named robot + 100m/race + beats/Bolt/record (Lightning, AP/Fortune cluster). */
export function isRobotRaceRecord(text) {
  const t = String(text || "");
  if (!/\b(robots?|humanoids?|androids?|droids?)\b/i.test(t)) return false;
  if (!/\b(100m|100-?metr[e]?s?|sprint|dash|race)\b/i.test(t)) return false;
  return /\b(beats?|beat|broke|breaks?|breaking|shatters?|surpass\w*|record|bolt|usain)\b/i.test(t);
}

/** Named team/corp mascot backlash (Tempo / Dez / Dot). Soft FN. */
export function isNamedMascotBacklash(text) {
  const t = String(text || "");
  if (!/\bmascots?\b/i.test(t)) return false;
  if (/\b(backlash|outrage|cry foul|controversy|unsettling|uninspired|\bnot it\b|foul over)\b/i.test(t)) {
    return true;
  }
  return hasMintableAnimalName(t) || hasRealAnimalName(t);
}

/** WSB / $TICKER / earnings-stock junk without a mintable character. */
export function isStockJunk(text) {
  const t = String(text || "");
  if (hasMintableAnimalName(t) || /\b(mascot|character|meme|companion|creature)\b/i.test(t)) return false;
  return (
    /\b(wallstreetbets|\bwsb\b|yolo|tendies|nasdaq|nyse)\b/i.test(t) ||
    (/\$[A-Z]{2,5}\b/.test(t) && /\b(stock|shares?|earnings|calls?|puts?|squeeze)\b/i.test(t))
  );
}

/** SuperGrok / OpenCode harness product noise — not a mintable ticker. */
export function isDullTechHarness(text) {
  const t = String(text || "");
  if (/\b(mascot|character|meme|companion|creature)\b/i.test(t) && (NAMEDISH.test(t) || hasCreature(t))) {
    return false;
  }
  if (/\b(harness|oauth|api keys?|sdk)\b/i.test(t) && /\b(opencode|supergrok|grok build)\b/i.test(t)) {
    return true;
  }
  if (/\bsupergrok\b/i.test(t) && !/\b(mascot|character|meme|named|mode|companion)\b/i.test(t)) {
    return true;
  }
  return false;
}

/** Thin Elon/Grok reddit with no named/mascot/meme hook. */
export function isThinElonGrok(text) {
  const t = String(text || "");
  if (!/\b(elon|musk|grok|xai)\b/i.test(t)) return false;
  if (NAMEDISH.test(t) || /\b(mascot|character|meme|companion|persona|mode|city|colony)\b/i.test(t)) {
    return false;
  }
  if (isRobotRaceRecord(t) || hasMintableAnimalName(t) || isBiotechAnimal(t)) return false;
  return true;
}

/** Shelter/county euthanasia with no mintable named pet. */
export function isGenericEuthanasia(text) {
  const t = String(text || "");
  if (!/\beuthanasia\b/i.test(t)) return false;
  if (hasMintableAnimalName(t)) return false;
  if (/\bjustice for\s+[A-Z][a-z]{2,14}\b/.test(t)) return false;
  return true;
}

/** Hash of this file — ingest full-rescores when it changes after a deploy. */
export function miaulScoreVersion() {
  const src = readFileSync(fileURLToPath(import.meta.url));
  return createHash("sha256").update(src).digest("hex").slice(0, 16);
}

const TICKER_STOP = new Set([
  "MODE", "AUTO", "DEFAULT", "FLASH", "SEARCH", "ULTRAFAST", "GEMINI", "CLAUDE",
  "OPENAI", "GOOGLE", "MICROSOFT", "ANTHROPIC", "THE", "AND", "FOR", "THIS",
  "THAT", "WITH", "FROM", "JUST", "HAVE", "NEW", "HOW", "WHY", "WHAT", "WHEN",
  "EARTH", "PENGUIN", "ELEPHANT", "BEAR", "WHALE", "FROG", "AFTER", "BABY",
  "MEET", "GAVE", "NASA", "META", "HIM", "HER", "THEM", "ITS", "THEY", "SHE",
  "CALLED", "SCALLED", "SLAW", "VERSION", "REDDIT", "WPLACE", "USING",
  "GITHUB", "TESLA", "SPACEX", "APPLE", "AMAZON", "COPILOT", "HUGGINGFACE",
  "TIGER", "HAWK", "PUG", "AIRPODS", "DISNEY",
  "TIKTOK", "YOUTUBE", "INSTAGRAM", "FACEBOOK", "TWITTER",
  "SUPERGROK", "OPENCODE", "GROK", "GROKBUILD", "HARNESS", "WSB", "YOLO", "ZYME",
]);

export const OVERLAYS = [
  { id: "elon", label: "Elon / companies", weight: 18 },
  { id: "gov", label: "Government", weight: 18 },
  { id: "justice", label: "Justice for", weight: 16 },
  { id: "animal", label: "Animals", weight: 10 },
  { id: "ai", label: "AI named", weight: 12 },
  { id: "corp", label: "Corp mascot", weight: 12 },
  { id: "science", label: "Science / record", weight: 8 },
];

export const MIAUL_TEMPLATES = [
  { id: "all", label: "All" },
  ...OVERLAYS.map(({ id, label }) => ({ id, label })),
];

export const GRADE_BANDS = [
  { id: "rare", min: 70, label: "Rare" },
  { id: "hot", min: 55, label: "Hot" },
  { id: "notable", min: 40, label: "Notable" },
  { id: "boring", min: 22, label: "Boring" },
  { id: "dead", min: 0, label: "Dead" },
];

function bandFor(grade) {
  return GRADE_BANDS.find((b) => grade >= b.min)?.id || "dead";
}

function extractTickers(text) {
  const tickers = new Map();
  const add = (raw, why) => {
    const clean = String(raw || "").replace(/[^A-Za-z0-9 ]/g, "").trim();
    if (!clean) return;
    const words = clean.split(/\s+/);
    if (words.length > 3) return;
    const joined = words.join("");
    if (joined.length < 3 || joined.length > 18) return;
    const ticker = joined.toUpperCase();
    if (TICKER_STOP.has(ticker)) return;
    if (isHardwareHalo(text) && /\bhalo\b/i.test(clean)) return;
    if (/\blightning\b/i.test(clean) && !isNamedRobotLightning(text)) return;
    if (why === "proper-noun" && words.every((w) => ANIMALS.test(w) || BREED_MOD.test(w))) {
      const namedContext = NAMEDISH.test(text) || /\b(mascot|meme|character|companion|persona)\b/i.test(text);
      if (!namedContext) return;
    }
    if (isStockJunk(text) && (why === "blend" || why === "dollar-ticker" || why === "acronym")) return;
    if (!tickers.has(ticker)) tickers.set(ticker, { ticker, label: clean, why });
  };

  for (const m of text.matchAll(nameTheAnimalRe())) {
    if (!GENERIC_NAME_LEAD.test(m[1])) add(m[1], "name-the-animal");
  }
  for (const m of text.matchAll(/\b(?:[Rr]obot|[Hh]umanoid|[Dd]roid|[Aa]ndroid)\s+[“"']([A-Z][a-z]{2,14})[”"']/g)) {
    add(m[1], "named-robot");
  }
  for (const m of text.matchAll(/\b(?:[Rr]obot|[Hh]umanoid|[Dd]roid|[Aa]ndroid)\s+([A-Z][a-z]{2,14})\b/g)) {
    if (!/^(Chinese|Japanese|Korean|Humanoid|Honor|Usain|Bolt|The|This|That|Their|Beats|Beating|Developed)$/.test(m[1])) {
      add(m[1], "named-robot");
    }
  }
  for (const m of text.matchAll(/\b([A-Z][a-z]{2,14})\s+(?:the\s+)?(?:robot|humanoid|droid)\b/g)) {
    if (!/^(Chinese|Japanese|Korean|Humanoid|Honor|Usain|Bolt|The|This|That|Their)$/.test(m[1])) {
      add(m[1], "named-robot");
    }
  }

  for (const m of text.matchAll(/[“"]([A-Za-z0-9][A-Za-z0-9 .'-]{1,28})[”"]/g)) {
    if (looksLikeName(m[1])) add(m[1], "quoted-name");
  }
  for (const m of text.matchAll(/\b(?:name is|named|nicknamed)(?:\s+(?:it|him|her|them))?\s+[“"]([A-Za-z0-9][A-Za-z0-9 .'-]{1,28})[”"]/gi)) {
    if (looksLikeName(m[1])) add(m[1], "called-name");
  }
  for (const m of text.matchAll(/\b(?:name is|named|nicknamed)(?:\s+(?:it|him|her|them))?\s+([A-Z][a-z]{2,14})\b/g)) {
    if (!/^(Agency|Sponsor|Presenting|Appointees|Jobs|Winner|Award|Back|The|Their|His|Her|Him|Them|Its|Our|A)$/.test(m[1])) {
      add(m[1], "named-entity");
    }
  }
  for (const m of text.matchAll(/\busing\s+([A-Z][a-z]{2,14})\s+as\b/g)) add(m[1], "using-as");
  for (const m of text.matchAll(/\b([A-Z][a-z]{2,14})(?:'s|’s)\s+Law\b/g)) add(m[1], "named-law");
  for (const m of text.matchAll(/\b([A-Z]{3,8})\b(?:\s+stands for|\s+is (?:an?|short for))/g)) add(m[1], "acronym");
  for (const m of text.matchAll(/\$\.([A-Z]{2,6})\b/g)) add(m[1], "dollar-ticker");
  for (const m of text.matchAll(/\b([A-Za-z]{3,12})\s+[Mm]ode\b/g)) add(m[1], "named-mode");
  for (const m of text.matchAll(/\b([A-Z][a-z]{2,10}[A-Z][a-z]{2,10})\b/g)) add(m[1], "blend");
  for (const m of text.matchAll(/\b([A-Z0-9][A-Za-z0-9]{0,10})\s+City\b/g)) {
    if (NAMEDISH.test(text) || /^\d/.test(m[1])) add(`${m[1]} City`, "named-place");
  }
  for (const m of text.matchAll(/\b([A-Z][a-z]{2,12})(?:\s+(the|The)\s+)?([A-Z][a-z]{2,12})?\b/g)) {
    const a = m[1];
    const b = m[3] || "";
    if (ANIMALS.test(a) || ANIMALS.test(b)) add(b && !ANIMALS.test(a) ? `${a} ${b}` : a, "proper-noun");
  }
  return [...tickers.values()].slice(0, 5);
}

function prose(text) {
  return String(text || "").replace(/https?:\/\/\S+/gi, " ");
}

function detectOverlays(text) {
  const t = text.toLowerCase();
  const hits = [];
  if (isPriceExplainer(text)) {
    /* price/cost explainers are not an Elon overlay */
  } else if (
    /\b(elon|musk|spacex|tesla|neuralink|xai|starlink|starship|boring company|doge\.gov)\b/i.test(t) &&
    !isThinElonGrok(text)
  ) {
    hits.push("elon");
  } else if (/\bmars\b/i.test(t) && /\b(city|colony|base|roadmap|called|named)\b/i.test(t)) {
    hits.push("elon");
  }
  if (
    /\.gov\b|white house/i.test(t) &&
    /\b(mascot|character|named|called|stands for|['’]s law|literally called)\b/i.test(t)
  ) {
    hits.push("gov");
  } else if (
    /\bstands for\b/i.test(t) &&
    /\b(program|department|act|initiative|medicaid|government|\.gov)\b/i.test(t)
  ) {
    hits.push("gov");
  } else if (/['’]s law/i.test(t)) {
    hits.push("gov");
  }
  if (
    !isGenericEuthanasia(text) &&
    (/\bjustice for\s+[A-Z][a-z]{2,14}\b/.test(text) ||
      (hasMintableAnimalName(text) &&
        /\b(justice for|petition|euthanasia|change\.org|red-?listed|humane society|\bspca\b|facing euthanasia)\b/i.test(t)))
  ) {
    hits.push("justice");
  }
  if (!isHardwareHalo(text) && hasCreature(text) && !DULL.test(text) && !isCuteClip(text) && !isGenericEuthanasia(text) && (
    NAMEDISH.test(text) ||
    hasRealAnimalName(text) ||
    isBiotechAnimal(text) ||
    hasRareAnimalHook(text) ||
    /\b(mascot|escaped|rogue|journey|petition|companion|character|unnamed|spotted|walked|abandoned|record|discovered|auction|fossil|genus|species)\b/i.test(t)
  )) {
    hits.push("animal");
  }
  if (
    (/\b(openai|anthropic|claude|gemini|dall-?e|hugging ?face|llm|chatgpt)\b/i.test(t) &&
      /\b(named|name is|called|mode|mascot|character|creature|companion|persona)\b/i.test(t)) ||
    (/\b(ai|model)\b/i.test(t) && NAMEDISH.test(t) && /\b(meme|character|creature|mascot|mode)\b/i.test(t))
  ) {
    hits.push("ai");
  }
  if (
    isNamedMascotBacklash(text) ||
    (/\b(google|microsoft|meta|apple|amazon|openai)\b/i.test(t) &&
      /\b(mascot|meme character|image templates|named (a |their |it)|own (ai |meme )|turned .{0,40} into|people started creating memes|ai companion)\b/i.test(t))
  ) {
    hits.push("corp");
  }
  if (
    isRobotRaceRecord(text) ||
    (/\b(scientists?|researchers?|arxiv|nasa|esa)\b/i.test(t) &&
      /\b(named|called|discovered|first|rogue|record|mascot|character|genus|species)\b/i.test(t)) ||
    isBiotechAnimal(text) ||
    (hasCreature(text) &&
      /\b(new (?:genus|species)|fossil|dinosaur|t\.?\s*rex|auction)\b/i.test(t) &&
      /\b(named|nicknamed|called|record|discovered|sold|sells|most expensive)\b/i.test(t))
  ) {
    hits.push("science");
  }
  return OVERLAYS.filter((o) => hits.includes(o.id));
}

function axisFresh(text, publishedAt) {
  let n = 0;
  if (publishedAt) {
    const ageH = (Date.now() - new Date(publishedAt).getTime()) / 36e5;
    if (ageH >= 0 && ageH < 12) n = 20;
    else if (ageH < 24) n = 16;
    else if (ageH < 48) n = 12;
    else if (ageH < 168) n = 7;
    else if (ageH < 336) n = 3;
  }
  if (/\b(just |they just |scientists just |just (published|released|registered|added|found|discovered|announced))\b/i.test(text)) {
    n = Math.min(20, n + 4);
  }
  return n;
}

function axisRare(text) {
  let n = 0;
  if (/\b(first ever|first time|first city|never before|never (been )?recorded|previously unknown|only (one|known))\b/i.test(text) && !/\b(price|prices|rate|index|cost)\b/i.test(text)) n += 18;
  if (/\b(highest ever|highest \w+ ever|world record|lowest ever)\b/i.test(text) && !/\b(price|prices|rate|index|cost|annual level)\b/i.test(text)) n += 14;
  if (!isHardwareHalo(text) && isRareCreatureSale(text)) n += 22;
  if (/\b(city on mars|on mars|martian city)\b/i.test(text) && NAMEDISH.test(text)) n += 12;
  if (/\b(unnamed|broke the pattern|went rogue|escaped|isolated|rogue)\b/i.test(text)) n += 12;
  if (/\b(never settling|no (clear )?destination|abandoned the colony)\b/i.test(text)) n += 8;
  if (!isHardwareHalo(text) && hasCreature(text) && NAMED_SPECIES.test(text)) n += 22;
  if (isBiotechAnimal(text)) n += 22;
  if (isRobotRaceRecord(text)) n += 22;
  if (isNamedMascotBacklash(text)) n += 12;
  return Math.min(28, n);
}

function axisHeat(text) {
  let n = 0;
  if (/\b(viral|million(?:s)? of views|trending|#1 trending|upvotes?|shit[- ]ton of tweets|flood of tweets)\b/i.test(text)) n += 12;
  if (/\b(petition|change\.org|documentary|prize)\b/i.test(text)) n += 8;
  if (/\b(the next |version of|just like |analogue|analog|similar to the)\b/i.test(text)) n += 8;
  if (/\b(removed|killed the feature|banned|took over)\b/i.test(text) && /\b(meme|memes)\b/i.test(text)) n += 10;
  return Math.min(20, n);
}

function axisCharacter(text, tickers) {
  if (tickers.length) return Math.min(20, 12 + Math.min(8, tickers[0].ticker.length));
  if (isRobotRaceRecord(text) || isNamedMascotBacklash(text)) return 12;
  if (/[“"][^”"]{2,24}[”"]/.test(text)) return 10;
  if (NAMEDISH.test(text)) return 8;
  if (isBiotechAnimal(text)) return 12;
  if (isRareCreatureSale(text)) return 12;
  return 0;
}

function axisVisual(text) {
  if ((!isHardwareHalo(text) && hasCreature(text)) || isRobotRaceRecord(text)) return 15;
  if (/\b(mascot|character|companion|creature|persona)\b/i.test(text)) return 10;
  if (/\b(image templates|meme character)\b/i.test(text)) return 10;
  if (NAMEDISH.test(text) && /\b(city|colony)\b/i.test(text)) return 10;
  return 0;
}

function penalties(text, overlays) {
  const ids = new Set(overlays.map((o) => o.id));
  const namedJustice = ids.has("justice") && (ids.has("animal") || NAMEDISH.test(text));
  let n = 0;
  const reasons = [];
  if (/\b(war in|massacre|genocide|airstrike|suicide|assault|shot|shooting|stabbed|murder)\b/i.test(text) && !namedJustice) {
    n -= 50;
    reasons.push("atrocity");
  } else if (/\b(killed|killing|died|dies at|death|dead|euthanasia)\b/i.test(text) && !namedJustice && !ids.has("animal")) {
    n -= 30;
    reasons.push("generic death");
  }
  if (/\b(earnings|stock|ipo|quarterly)\b/i.test(text) && !ids.has("animal") && !ids.has("elon")) {
    n -= 20;
    reasons.push("generic markets");
  }
  if (/\b(sponsor|agency of the year|wealth management|jobs scam|appointees|award awards|ceo to know)\b/i.test(text)) {
    n -= 40;
    reasons.push("corporate awards");
  }
  if (DULL.test(text)) {
    n -= 40;
    reasons.push("no viral potential");
  }
  if (isCuteClip(text)) {
    n -= 35;
    reasons.push("cute clip");
  }
  if (isPriceExplainer(text)) {
    n -= 25;
    reasons.push("price explainer");
  }
  if (isStockJunk(text)) {
    n -= 25;
    reasons.push("stock junk");
  }
  if (isDullTechHarness(text)) {
    n -= 25;
    reasons.push("dull tech");
  }
  if (isModelLightning(text)) {
    n -= 20;
    reasons.push("model lightning");
  }
  if (isGenericEuthanasia(text)) {
    n -= 20;
    reasons.push("generic euthanasia");
  }
  if (isThinElonGrok(text)) {
    n -= 15;
    reasons.push("thin elon/grok");
  }
  if (/\bfalcon\s*9\b|\blion nebula\b/i.test(text)) {
    n -= 20;
    reasons.push("name collision");
  }
  return { n, reasons };
}

function isPlayful(text, tickers, axes) {
  if (DULL.test(text) || isCuteClip(text)) return false;
  if (isStockJunk(text) || isDullTechHarness(text) || isGenericEuthanasia(text) || isThinElonGrok(text) || isModelLightning(text)) {
    return false;
  }
  if (isRobotRaceRecord(text) || isNamedMascotBacklash(text)) return true;
  if (isBiotechAnimal(text) && axes.visual >= 10) return true;
  if (hasCreature(text) && axes.rare >= 12) return true;
  if (axes.visual >= 10 && (axes.rare >= 12 || NAMEDISH.test(text) || axes.character >= 12)) return true;
  if (axes.heat >= 8 && axes.character >= 12 && /\b(memes?|mascot|character|companion|mode)\b/i.test(text)) return true;
  if (/\bstands for\b/i.test(text) && tickers.some((t) => t.ticker.length <= 6)) return true;
  if (NAMEDISH.test(text) && (ANIMALS.test(text) || /\b(mascot|character|companion|creature|mode)\b/i.test(text))) return true;
  if (NAMEDISH.test(text) && /\b(city|colony|base)\b/i.test(text) && /\b(mars|moon|starship|spacex)\b/i.test(text)) return true;
  return false;
}

export function scoreMiaul(item) {
  const raw = `${item.title || ""} ${item.text || item.snippet || ""}`;
  const text = prose(raw);
  const tickers = extractTickers(text);
  const overlays = detectOverlays(text);
  const axes = {
    fresh: axisFresh(text, item.publishedAt),
    rare: axisRare(text),
    heat: axisHeat(text),
    character: axisCharacter(text, tickers),
    visual: axisVisual(text),
  };
  const quality = axes.rare + axes.heat + axes.character + axes.visual;
  const grade = Math.max(0, Math.min(100, quality + axes.fresh));
  const band = bandFor(Math.round((quality / 80) * 100));
  const overlayBoost = Math.min(40, overlays.reduce((sum, o) => sum + o.weight, 0));
  const pen = penalties(text, overlays);
  const playful = isPlayful(text, tickers, axes);
  const score = Math.max(0, Math.min(100, grade + overlayBoost + pen.n));
  let template = overlays[0]?.id || "weak-misc";
  const reasons = [
    `grade ${grade} ${band}`,
    `fresh ${axes.fresh} · rare ${axes.rare} · heat ${axes.heat} · name ${axes.character} · visual ${axes.visual}`,
  ];
  if (playful) reasons.push("playful / unique");
  if (overlays.length) reasons.push(`overlay: ${overlays.map((o) => o.id).join(", ")}`);
  if (tickers.length) reasons.push(`ticker: ${tickers.map((x) => x.ticker).join(", ")}`);
  reasons.push(...pen.reasons);

  const cuteClip = isCuteClip(text);
  const scored = { score, template, tickers, reasons, grade, band, overlays, axes, playful, cuteClip };
  if (!isMiaulHit(scored)) scored.template = "weak-misc";
  return scored;
}

export function isMiaulHit(scored) {
  if (!scored.playful) return false;
  if (!scored.overlays?.length) return false;
  if (scored.score < MIAUL_MIN) return false;
  if (scored.cuteClip) return false;
  return true;
}

/** Discord auto-post only: hotter than the Miaul floor, skip dull/cute-clip demotes. */
export function isAutoMiaulHit(scored) {
  if (!isMiaulHit(scored)) return false;
  if (scored.score < MIAUL_AUTO_MIN) return false;
  if (scored.band !== "hot" && scored.band !== "rare") return false;
  if (scored.cuteClip) return false;
  if (scored.reasons?.includes("cute clip") || scored.reasons?.includes("no viral potential")) return false;
  return true;
}

/** Named-animal auto hits that must survive prune / skip-churn for Discord. */
export function isDurableNamedKeep(scored) {
  if (!isAutoMiaulHit(scored)) return false;
  return (scored.overlays || []).some((o) => o.id === "animal");
}

/** Named-animal hot/rare rows kept across prune even after a Discord send. */
export const DURABLE_NAMED_PRUNE_SQL = `
  category != 'watch'
  AND miaul_score >= ${MIAUL_AUTO_MIN}
  AND narrative_band IN ('hot', 'rare')
  AND miaul_template != 'weak-misc'
  AND overlay_json LIKE '%"animal"%'
`;

/** Stored-row predicate matching isDurableNamedKeep (never-posted only). */
export const DURABLE_NAMED_KEEP_SQL = `
  ${DURABLE_NAMED_PRUNE_SQL.trim()}
  AND (discord_posted_at IS NULL OR discord_posted_at IN ('skip', 'backfill'))
`;

export const MIAUL_CALIBRATION = [
  {
    id: "frock",
    text: `The OpenAI creator/researcher behind DALL·E 2, one of its biggest image generation models, just created his own meme frog he created a frog and named it "Frock" he basically trained OpenAI's image model that generates endless memes, and now he made his own version that's basically his own Pepe (OpenAI even investigated frogs appearing across its models)`,
  },
  {
    id: "nuisance-bear",
    text: `Werner Herzog just found the next Nietzschean Penguin in an upcoming documentary compared to viral animals like Jimothy the Raccoon and Neil the Seal it follows an unnamed "Nuisance Bear" navigating a world increasingly taken over by humans the film already won the Werner Herzog Film Prize ahead of its release`,
  },
  {
    id: "ohio-meme",
    text: `Ohio added a webpage for a employment program literally called "MEME" MEME stands for "Meaningful Employment for Medicaid Enrollees" and helps unemployed or underemployed recipients find and keep jobs it comes as Ohio prepares Medicaid recipients for new federal work requirements taking effect in 2027 basically a government program for NEETs called MEME`,
  },
  {
    id: "luban",
    text: `Scientists just found real evidence for a real-life "Odyssean Whale" one female named "Luban" broke the pattern and went rogue on a 7,000km journey across the Arabian Sea the new genetic research found that Arabian Sea humpback whales have been isolated from other humpbacks for tens of thousands of years`,
  },
  {
    id: "high-elephant",
    text: `We just got the elephant version of the Nietzschean Penguin a wild Asian elephant was spotted 3,266 meters above sea level, the highest ever recorded first the penguin abandoned the colony and walked toward the mountains, now the elephant actually made it there`,
  },
  {
    id: "memeearth",
    text: `Google turned Google Earth into "MemeEarth" they added Nano Banana image generation, and people started creating Memes, Godzilla attacks, plane crashes and fake disasters there are already multiple posts with millions of views, and Google removed the feature less than a day later`,
  },
  {
    id: "pharaoh-mode",
    text: `Claude is now inventing its own Meme/Troll mode during conversations its called "Pharoah Mode" (Claude named it like that) it's basically Claude's version of OpenAI's "Goblin Mode" (followed by pmarca)`,
  },
  {
    id: "liz-kitty",
    text: `Microsoft just published its own meme kitty Kitty is part of Microsoft’s new Copilot Agents Playbook and was literally made to explain complex topics through cat memes basically Microsoft’s own AI meme cat https://github.com/microsoft/microsoft-copilot-agents-playbook`,
  },
  {
    id: "liz-amelie",
    text: `Microsoft just released a new coding community called “Code Club” with its own AI companion the companion is octopus named Amelie https://github.com/microsoft/codeclub`,
  },
  {
    id: "liz-gringott",
    text: `OpenAI is bringing back the goblins, they just registered a new subdomain/certificate called “gringotts.openai” “Gringott” is the legendary goblin who founded the entire Gringotts Wizarding Bank if this turns out to be finance-related, Gringott could basically become the main goblin behind OpenAI’s finance ecosystem`,
  },
  {
    id: "liz-spiderman",
    text: `The White House just added a fraud map to the fraud website and they have Trump as Spiderman for the mascot https://www.whitehouse.gov/fraud/map/`,
  },
  {
    id: "liz-zhubao",
    text: `There is no official name yet because Everland held a public naming contest for her. the contest is now closed, and “Zhu Bao” was one of the most popular fan suggestions. It's most likely that her name will be that`,
    wantHit: false,
  },
  {
    id: "liz-jimbo",
    text: `LastWeekTonight (10M followers) joked that Trump’s memecoin could even be outperformed by a nut meme currency called "Jimbo’s Nut Bucks"`,
    wantHit: false,
  },
  {
    id: "liz-fomocat",
    text: `A poster just named their cat “Fomo Cat” and it already looks like a mascot. Named character, visual, ticker-ready.`,
  },
  {
    id: "liz-hamster",
    text: `Meta’s social media manager just named a hamster as the team mascot with Instagram and Facebook posts as the primary source.`,
  },
  {
    id: "boring-earnings",
    text: `Apple reports quarterly earnings beat as iPhone sales rise in China ahead of the holiday quarter`,
    wantHit: false,
  },
  {
    id: "boring-war",
    text: `Airstrike kills dozens as war in the region enters a third year, officials say`,
    wantHit: false,
  },
  {
    id: "prn-price",
    text: `Average plastic PRN price at highest ever annual level - letsrecycle.com`,
    wantHit: false,
  },
  {
    id: "waste-dumps",
    text: `Burnham announces plans to clean up worst three illegal waste dumps. The government says the sites in Kent, Surrey and West Yorkshire contain 22,000 tonnes of waste.`,
    wantHit: false,
  },
  {
    id: "save-act",
    text: `Dems Should Push Own 'Save ACT,' Be Pro-AI for Affordability Win | Opinion. Democrats should show what a 'Save America Act' really means, while not standing in the way of the benefits of AI.`,
    wantHit: false,
  },
  {
    id: "species-law",
    text: `Proposed changes to endangered species law would 'stab it to death,' says scientist. The former chairs of a panel that advises the federal government on endangered wildlife have published an open letter highlighting concerns over proposed changes to the Species At Risk Act, which they say could lead to the 'wilful extinction' of endangered species in Canada.`,
    wantHit: false,
  },
  {
    id: "01-city",
    text: `Cosmic Robotics is building the first city on Mars. they posted a day ago on X and their website fully announcing it the city is called "01 City" as listed in the video they posted on their fb its getting a shit ton of tweets`,
  },
  {
    id: "gene-edited-dog",
    text: `Scientists just used CRISPR to create a gene-edited dog. The transgenic puppy is a biotech first — researchers edited the muscle genes and the pup is already in the lab.`,
    wantMin: 70,
  },
  {
    id: "leonardo-clip",
    text: `This golden retriever swimming in the ocean is going viral with millions of views on TikTok. Cute dog clip already has 20 million views.`,
    wantHit: false,
  },
  {
    id: "leonardo-soft",
    text: `Adorable Golden Retriever Spotted Swimming in the Ocean. Cute Puppy Melts Hearts.`,
    wantHit: false,
  },
  {
    id: "leonardo-named",
    text: `A Golden Retriever Named Leonardo Swims at Sunset after scientists found him on a record journey`,
  },
  {
    id: "spacex-wont-price",
    text: `SpaceX explains why Starship ticket prices won't fall this year`,
    wantHit: false,
  },
  {
    id: "luffy-beetles",
    text: `These bizarre new beetles look so stretchy scientists named them Luffy`,
    publishedAt: "2026-07-01T00:00:00Z",
    wantHit: true,
    wantAuto: true,
    wantMin: 56,
  },
  {
    id: "gus-trex",
    text: `T. rex named Gus sells for $50.1M to become the most expensive dinosaur`,
    publishedAt: "2026-07-15T00:00:00Z",
    wantHit: true,
    wantAuto: true,
    wantMin: 56,
  },
  {
    id: "unicorn-rabbits",
    text: `Scientists used CRISPR to create gene-edited unicorn rabbits. The transgenic bunnies are a biotech first.`,
    wantMin: 70,
  },
  {
    id: "leonardo-cute-ocean",
    text: `Golden Retriever Thought He Knew All About the Ocean Until the First Wave Arrived. An Instagram video shows a curious Golden Retriever named Leonardo discovering how beach waves work, and his reaction is downright adorable.`,
    wantHit: false,
  },
  {
    id: "lightning-robot",
    text: `Watch moment humanoid robot 'Lightning' breaks Usain Bolt's 100m world record at Beijing games. A humanoid robot named Lightning beats Bolt's 100m record.`,
    wantHit: true,
    wantAuto: true,
    wantMin: 56,
  },
  {
    id: "lightning-ap",
    text: `Chinese robot beats Usain Bolt 100m world record in test run. A humanoid robot developed by Honor ran 100 meters in 9.32 seconds, beating the human world record held by Usain Bolt. The robot, dubbed Lightning, reached a peak speed of 14.5 meters per second.`,
    wantHit: true,
    wantAuto: true,
    wantMin: 56,
  },
  {
    id: "tempo-dez-dot",
    text: `'NOT it': Some fans cry foul over new Toronto Tempo mascots. Some commentators online see Dez the snapping turtle and Dot the arctic hare as unsettling and uninspired.`,
    wantHit: true,
    wantMin: 50,
  },
  {
    id: "zyme-wsb",
    text: `ZYME to the moon. WSB YOLO $ZYME stock after earnings. WallStreetBets tendies.`,
    wantHit: false,
  },
  {
    id: "supergrok",
    text: `xAI Adds Grok Build to OpenCode for SuperGrok Subs. SuperGrok subscribers can use Grok Build inside OpenCode.`,
    wantHit: false,
  },
  {
    id: "opencode-harness",
    text: `OpenCode harness update for Grok Build. Dull tech harness notes for running the OpenCode OAuth SDK.`,
    wantHit: false,
  },
  {
    id: "dekalb-euthanasia",
    text: `DeKalb County Animal Services facing euthanasia as shelter runs out of space. Dogs and cats in DeKalb face euthanasia due to overcrowding.`,
    wantHit: false,
  },
  {
    id: "grok-thin",
    text: `Musk says Grok is getting better. Thin Elon/Grok reddit noise.`,
    wantHit: false,
  },
  {
    id: "dodo-grief",
    text: `Rescued Kitten Helps Grieving Dog Heal After Losing His Best Friend | The Dodo`,
    wantHit: false,
    wantAuto: false,
    wantCute: true,
  },
  {
    id: "halo-gpu",
    text: `CMP170Hx vs Strix Halo`,
    wantHit: false,
    wantAuto: false,
    wantOverlayNot: "animal",
  },
  {
    id: "lightning-ticker",
    text: `LIGHTNING stock jumps 12% after earnings as traders pile into the ticker on NASDAQ`,
    wantHit: false,
    wantAuto: false,
  },
  {
    id: "lightning-nemotron",
    text: `Would it be possible to distill DeepSeek V4 Flash 0731 onto Nemotron 3.5 Lightning?`,
    wantHit: false,
    wantAuto: false,
  },
];
