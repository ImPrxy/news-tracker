/** Official RSS/Atom feeds. Headlines + links only. */

export const CHANNELS = [
  { id: "wire", label: "Wire", kicker: "Local · RSS · Headlines only" },
  { id: "reddit", label: "Reddit", kicker: "Subreddits · Headlines only" },
  { id: "miaul", label: "Miaul", kicker: "Narrative grade × Elon / gov / justice / animals" },
  { id: "watch", label: "Watch", kicker: "Site diffs · public HTML/JS · allowlist" },
  { id: "x", label: "X", kicker: "Pulse curated finds · local POST" },
];

export const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "world", label: "World" },
  { id: "us", label: "US" },
  { id: "politics", label: "Politics" },
  { id: "business", label: "Business" },
  { id: "tech", label: "Tech" },
  { id: "science", label: "Science" },
  { id: "odd", label: "Odd" },
];

export const KINDS = [
  { id: "rss", label: "RSS" },
  { id: "gnews", label: "Google News" },
  { id: "reddit", label: "Reddit" },
  { id: "watch", label: "Watch" },
];

const GNEWS = (q) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:7d`)}&hl=en-US&gl=US&ceid=US:en`;

const rss = (id, name, category, url) => ({ id, name, category, url, kind: "rss" });
const gnews = (id, name, category, q) => ({ id, name, category, url: GNEWS(q), kind: "gnews" });
const hunt = (id, name, q) => gnews(id, name, "odd", q);
const sub = (name, category = "odd") => ({
  id: `reddit-${name.toLowerCase()}`,
  name: `r/${name}`,
  category,
  url: `https://www.reddit.com/r/${name}/hot/.rss`,
  kind: "reddit",
});

export const FEEDS = [
  gnews("ap", "AP", "world", "site:apnews.com"),
  gnews("reuters", "Reuters", "world", "site:reuters.com"),
  rss("bbc", "BBC", "world", "https://feeds.bbci.co.uk/news/rss.xml"),
  rss("bbc-world", "BBC World", "world", "https://feeds.bbci.co.uk/news/world/rss.xml"),
  rss("guardian", "The Guardian", "world", "https://www.theguardian.com/world/rss"),
  rss("aljazeera", "Al Jazeera", "world", "https://www.aljazeera.com/xml/rss/all.xml"),
  rss("dw", "DW", "world", "https://rss.dw.com/rdf/rss-en-all"),
  rss("sky", "Sky News", "world", "https://feeds.skynews.com/feeds/rss/world.xml"),
  rss("france24", "France 24", "world", "https://www.france24.com/en/rss"),
  rss("cbc", "CBC", "world", "https://www.cbc.ca/webfeed/rss/rss-topstories"),
  rss("independent", "The Independent", "world", "https://www.independent.co.uk/news/world/rss"),
  rss("yahoo", "Yahoo News", "world", "https://news.yahoo.com/rss/"),
  rss("wapo-world", "Washington Post", "world", "https://feeds.washingtonpost.com/rss/world"),
  rss("nyt-world", "NYT World", "world", "https://rss.nytimes.com/services/xml/rss/nyt/World.xml"),
  rss("restofworld", "Rest of World", "world", "https://restofworld.org/feed/"),

  rss("nyt", "NYT", "us", "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml"),
  rss("nypost", "NY Post", "us", "https://nypost.com/feed/"),
  rss("npr", "NPR", "us", "https://feeds.npr.org/1001/rss.xml"),
  rss("abc", "ABC News", "us", "https://abcnews.go.com/abcnews/topstories"),
  rss("cbs", "CBS News", "us", "https://www.cbsnews.com/latest/rss/main"),
  rss("nbc", "NBC News", "us", "https://feeds.nbcnews.com/nbcnews/public/news"),
  rss("cnn", "CNN", "us", "http://rss.cnn.com/rss/edition.rss"),
  rss("newsweek", "Newsweek", "us", "https://www.newsweek.com/rss"),
  rss("time", "Time", "us", "https://time.com/feed/"),
  rss("atlantic", "The Atlantic", "us", "https://www.theatlantic.com/feed/all/"),

  rss("politico", "Politico", "politics", "https://rss.politico.com/politics-news.xml"),
  rss("thehill", "The Hill", "politics", "https://thehill.com/feed/"),
  rss("axios", "Axios", "politics", "https://api.axios.com/feed/"),
  rss("npr-politics", "NPR Politics", "politics", "https://feeds.npr.org/1014/rss.xml"),
  rss("whitehouse", "White House", "politics", "https://www.whitehouse.gov/news/feed/"),

  rss("bbc-business", "BBC Business", "business", "https://feeds.bbci.co.uk/news/business/rss.xml"),
  rss("nyt-business", "NYT Business", "business", "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml"),
  rss("guardian-business", "Guardian Business", "business", "https://www.theguardian.com/uk/business/rss"),
  rss("cnbc", "CNBC", "business", "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114"),
  rss("marketwatch", "MarketWatch", "business", "https://feeds.content.dowjones.io/public/rss/mw_topstories"),
  rss("fortune", "Fortune", "business", "https://fortune.com/feed/"),
  sub("wallstreetbets", "business"),

  rss("verge", "The Verge", "tech", "https://www.theverge.com/rss/index.xml"),
  rss("verge-ai", "The Verge AI", "tech", "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml"),
  rss("verge-space", "The Verge Space", "tech", "https://www.theverge.com/rss/space/index.xml"),
  rss("ars", "Ars Technica", "tech", "https://feeds.arstechnica.com/arstechnica/index"),
  rss("ars-ai", "Ars Technica AI", "tech", "https://arstechnica.com/ai/feed/"),
  rss("ars-space", "Ars Technica Space", "tech", "https://arstechnica.com/space/feed/"),
  rss("wired", "Wired", "tech", "https://www.wired.com/feed/rss"),
  rss("wired-ai", "Wired AI", "tech", "https://www.wired.com/feed/tag/ai/latest/rss"),
  rss("techcrunch", "TechCrunch", "tech", "https://techcrunch.com/feed/"),
  rss("techcrunch-ai", "TechCrunch AI", "tech", "https://techcrunch.com/category/artificial-intelligence/feed/"),
  rss("engadget", "Engadget", "tech", "https://www.engadget.com/rss.xml"),
  rss("mittr", "MIT Tech Review", "tech", "https://www.technologyreview.com/feed/"),
  rss("mit-tr-ai", "MIT Technology Review AI", "tech", "https://www.technologyreview.com/topic/artificial-intelligence/feed"),
  rss("bbc-tech", "BBC Tech", "tech", "https://feeds.bbci.co.uk/news/technology/rss.xml"),
  rss("nyt-tech", "NYT Tech", "tech", "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml"),
  rss("ieee", "IEEE Spectrum", "tech", "https://spectrum.ieee.org/feeds/feed.rss"),
  rss("register", "The Register", "tech", "https://www.theregister.com/headlines.atom"),
  rss("openai-news", "OpenAI", "tech", "https://openai.com/news/rss.xml"),
  rss("google-blog", "Google blog", "tech", "https://blog.google/rss/"),
  rss("google-ai", "Google AI", "tech", "https://blog.google/technology/ai/rss/"),
  rss("google-research", "Google Research", "tech", "https://research.google/blog/rss/"),
  rss("deepmind", "Google DeepMind", "tech", "https://deepmind.google/blog/rss.xml"),
  rss("huggingface", "Hugging Face", "tech", "https://huggingface.co/blog/feed.xml"),
  rss("bair-blog", "BAIR Blog", "tech", "https://bair.berkeley.edu/blog/feed.xml"),
  rss("alignment-forum", "AI Alignment Forum", "tech", "https://www.alignmentforum.org/feed.xml"),
  rss("lesswrong", "LessWrong", "tech", "https://www.lesswrong.com/feed.xml"),
  rss("import-ai", "Import AI", "tech", "https://importai.substack.com/feed"),
  rss("the-decoder", "The Decoder", "tech", "https://the-decoder.com/feed/"),
  rss("latent-space", "Latent Space", "tech", "https://www.latent.space/feed"),
  rss("interconnects", "Interconnects", "tech", "https://www.interconnects.ai/feed"),
  rss("simon-willison", "Simon Willison", "tech", "https://simonwillison.net/atom/everything/"),
  rss("the-gradient", "The Gradient", "tech", "https://thegradient.pub/rss/"),
  rss("payload", "Payload", "tech", "https://payloadspace.com/feed/"),
  rss("one-useful-thing", "One Useful Thing", "tech", "https://www.oneusefulthing.org/feed"),
  rss("lilian-weng", "Lil'Log", "tech", "https://lilianweng.github.io/index.xml"),
  rss("last-week-in-ai", "Last Week in AI", "tech", "https://lastweekin.ai/feed"),
  rss("chinai", "ChinAI", "tech", "https://chinai.substack.com/feed"),
  rss("exponential-view", "Exponential View", "tech", "https://www.exponentialview.co/feed"),
  rss("arxiv-cs-lg", "arXiv cs.LG", "tech", "https://rss.arxiv.org/rss/cs.LG"),
  rss("arxiv-cs-ai", "arXiv cs.AI", "tech", "https://rss.arxiv.org/rss/cs.AI"),
  rss("ms-research", "Microsoft Research", "tech", "https://www.microsoft.com/en-us/research/feed/"),
  rss("meta-eng", "Meta Engineering", "tech", "https://engineering.fb.com/feed/"),
  rss("ms-blog", "Microsoft blog", "tech", "https://blogs.microsoft.com/feed/"),
  rss("github-blog", "GitHub blog", "tech", "https://github.blog/feed/"),
  rss("electrek", "Electrek", "tech", "https://electrek.co/feed/"),
  rss("electrek-tesla", "Electrek Tesla", "tech", "https://electrek.co/guides/tesla/feed/"),
  rss("electrek-elon", "Electrek Elon", "tech", "https://electrek.co/guides/elon-musk/feed/"),
  // Teslarati / Gizmodo official RSS works when the host allows us; ingest backs off 30m on 403/429.
  rss("teslarati", "Teslarati", "tech", "https://www.teslarati.com/feed/"),
  rss("teslarati-neuralink", "Teslarati Neuralink", "tech", "https://www.teslarati.com/tag/neuralink/feed"),
  rss("teslarati-starlink", "Teslarati Starlink", "tech", "https://www.teslarati.com/tag/starlink/feed"),
  rss("teslarati-boring", "Teslarati Boring Company", "tech", "https://www.teslarati.com/tag/the-boring-company/feed"),
  rss("spaceflightnow", "Spaceflight Now", "tech", "https://spaceflightnow.com/feed/"),
  rss("everyday-astronaut-spacex", "Everyday Astronaut SpaceX", "tech", "https://everydayastronaut.com/category/spacex/feed/"),
  rss("spacenews", "SpaceNews", "tech", "https://spacenews.com/feed/"),
  rss("popsci-space", "Popular Science Space", "tech", "https://www.popsci.com/category/space/feed/"),
  rss("planetary-society", "The Planetary Society", "tech", "https://www.planetary.org/rss/articles"),
  rss("universe-today", "Universe Today", "tech", "https://www.universetoday.com/feed/"),
  rss("nasa-iss-blog", "NASA ISS Blog", "tech", "https://blogs.nasa.gov/spacestation/feed/"),
  rss("esa-space-eng", "ESA Space Engineering", "tech", "https://www.esa.int/rssfeed/Our_Activities/Space_Engineering_Technology"),
  // Official YouTube channel Atom feeds (videos.xml).
  rss("yt-spacex", "YouTube SpaceX", "tech", "https://www.youtube.com/feeds/videos.xml?channel_id=UCtI0Hodo5o5dUb67FeUjDeA"),
  rss("yt-tesla", "YouTube Tesla", "tech", "https://www.youtube.com/feeds/videos.xml?channel_id=UC5WjFrtBdufl6CZojX3D8dQ"),
  rss("yt-neuralink", "YouTube Neuralink", "tech", "https://www.youtube.com/feeds/videos.xml?channel_id=UCLt4d8cACHzrVvAz9gtaARA"),
  sub("Anthropic", "tech"),
  sub("ChatGPT", "tech"),
  sub("grok", "tech"),
  sub("LocalLLaMA", "tech"),
  sub("microsoft", "tech"),
  sub("OpenAI", "tech"),
  sub("singularity", "tech"),
  sub("SpaceX", "tech"),

  rss("npr-science", "NPR Science", "science", "https://feeds.npr.org/1007/rss.xml"),
  rss("guardian-science", "Guardian Science", "science", "https://www.theguardian.com/science/rss"),
  rss("guardian-env", "Guardian Environment", "science", "https://www.theguardian.com/environment/rss"),
  rss("guardian-wildlife", "Guardian Wildlife", "science", "https://www.theguardian.com/environment/wildlife/rss"),
  rss("bbc-science", "BBC Science", "science", "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml"),
  rss("nyt-science", "NYT Science", "science", "https://rss.nytimes.com/services/xml/rss/nyt/Science.xml"),
  rss("sciencedaily", "ScienceDaily", "science", "https://www.sciencedaily.com/rss/top.xml"),
  rss("sciencedaily-animals", "ScienceDaily Animals", "science", "https://www.sciencedaily.com/rss/plants_animals.xml"),
  rss("sciencedaily-ai", "ScienceDaily AI", "science", "https://www.sciencedaily.com/rss/computers_math/artificial_intelligence.xml"),
  rss("physorg", "Phys.org", "science", "https://phys.org/rss-feed/"),
  rss("livescience", "Live Science", "science", "https://www.livescience.com/feeds/all"),
  rss("nature", "Nature", "science", "https://www.nature.com/nature.rss"),
  rss("nature-mach-intell", "Nature Machine Intelligence", "science", "https://www.nature.com/natmachintell.rss"),
  rss("sciencenews", "Science News", "science", "https://www.sciencenews.org/feed"),
  rss("popsci", "Popular Science", "science", "https://www.popsci.com/feed/"),
  // Official animals category RSS (10 items). Same article URLs as site-wide `popsci`, so
  // inserted=0 after the main feed wins the hash. Keep the official feed; item_count should be ~10.
  rss("popsci-animals", "PopSci Animals", "science", "https://www.popsci.com/category/animals/feed/"),
  rss("earthtouch", "Earth Touch", "science", "https://www.earthtouchnews.com/feed/"),
  rss("zooborns", "ZooBorns", "science", "https://zooborns.com/feed/"),
  rss("lovemeow", "Love Meow", "science", "https://www.lovemeow.com/feeds/feed.rss"),
  rss("nwf-blog", "NWF Blog", "science", "https://blog.nwf.org/feed"),
  rss("wwf-stories", "WWF Stories", "science", "https://feeds.feedburner.com/WWFStories"),
  rss("cincinnati-zoo-news", "Cincinnati Zoo News", "science", "https://cincinnatizoo.org/news/feed"),
  rss("wpz-blog", "Woodland Park Zoo Blog", "science", "https://blog.zoo.org/feeds/posts/default?alt=rss"),
  rss("zoo-atlanta", "Zoo Atlanta", "science", "https://zooatlanta.org/feed/"),
  rss("houston-zoo", "Houston Zoo", "science", "https://houstonzoo.org/feed/"),
  rss("farm-sanctuary", "Farm Sanctuary", "science", "https://www.farmsanctuary.org/feed/"),
  rss("mongabay", "Mongabay", "science", "https://news.mongabay.com/feed/"),
  rss("lincoln-park-zoo", "Lincoln Park Zoo", "science", "https://www.lpzoo.org/feed/"),
  rss("philadelphia-zoo", "Philadelphia Zoo", "science", "https://philadelphiazoo.org/feed/"),
  rss("birmingham-zoo", "Birmingham Zoo", "science", "https://www.birminghamzoo.com/feed/"),
  rss("seneca-park-zoo", "Seneca Park Zoo", "science", "https://senecaparkzoo.org/feed/"),
  rss("indianapolis-zoo", "Indianapolis Zoo", "science", "https://indianapoliszoo.com/feed/"),
  rss("georgia-aquarium", "Georgia Aquarium", "science", "https://www.georgiaaquarium.org/feed/"),
  rss("detroit-zoo", "Detroit Zoo", "science", "https://detroitzoo.org/feed/"),
  rss("dublin-zoo", "Dublin Zoo", "science", "https://www.dublinzoo.ie/feed/"),
  rss("minnesota-zoo", "Minnesota Zoo", "science", "https://mnzoo.org/feed"),
  rss("seattle-aquarium", "Seattle Aquarium", "science", "https://www.seattleaquarium.org/feed/"),
  rss("ocean-conservancy", "Ocean Conservancy", "science", "https://www.oceanconservancy.org/feed/"),
  rss("cool-green-science", "Cool Green Science", "science", "https://blog.nature.org/feed/"),
  rss("yt-thedodo", "YouTube The Dodo", "science", "https://www.youtube.com/feeds/videos.xml?channel_id=UCINb0wqPz-A0dV9nARjJlOQ"),
  rss("yt-natgeo-animals", "YouTube Nat Geo Animals", "science", "https://www.youtube.com/feeds/videos.xml?channel_id=UCDPk9MG2RexnOMGTD-YnSnA"),
  rss("yt-bbc-earth", "YouTube BBC Earth", "science", "https://www.youtube.com/feeds/videos.xml?channel_id=UCwmZiChSryoWQCZMIQezgTg"),
  rss("yt-sandiego-zoo", "YouTube San Diego Zoo", "science", "https://www.youtube.com/feeds/videos.xml?channel_id=UCC5NfQ6Mf0dq_eEwv4P_hWA"),
  rss("yt-two-minute-papers", "Two Minute Papers", "science", "https://www.youtube.com/feeds/videos.xml?channel_id=UCbfYPyITQ-7l4upoX8nvctg"),
  rss("space", "Space.com", "science", "https://www.space.com/feeds/all"),
  rss("nasa", "NASA", "science", "https://www.nasa.gov/news-release/feed/"),
  // Official https://www.nasaspaceflight.com/feed/ 403s via Cloudflare from bot IPs.
  gnews("nasaspaceflight", "NASASpaceFlight", "science", "site:nasaspaceflight.com"),
  rss("esa", "ESA", "science", "https://www.esa.int/rssfeed/Our_Activities/Space_Science"),
  rss("newscientist", "New Scientist", "science", "https://www.newscientist.com/feed/home/"),
  rss("nautilus", "Nautilus", "science", "https://nautil.us/feed/"),
  rss("smithsonian-sci", "Smithsonian Science", "science", "https://www.smithsonianmag.com/rss/science-nature/"),
  rss("quanta-ai", "Quanta AI", "science", "https://www.quantamagazine.org/tag/artificial-intelligence/feed"),
  rss("quanta-biology", "Quanta Biology", "science", "https://www.quantamagazine.org/tag/biology/feed/"),
  rss("sky-and-telescope", "Sky & Telescope", "science", "https://www.skyandtelescope.com/feed/"),

  rss("aeon", "Aeon", "odd", "https://aeon.co/feed.rss"),
  rss("public-domain-review", "Public Domain Review", "odd", "https://publicdomainreview.org/rss.xml"),
  rss("atlas", "Atlas Obscura", "odd", "https://www.atlasobscura.com/feeds/latest"),
  rss("damn-interesting", "Damn Interesting", "odd", "https://www.damninteresting.com/feed/"),
  rss("futility-closet", "Futility Closet", "odd", "https://www.futilitycloset.com/feed/"),
  rss("aspca-blog", "ASPCA Blog", "odd", "https://www.aspca.org/blog/feed"),
  rss("alley-cat-allies", "Alley Cat Allies", "odd", "https://www.alleycat.org/feed/"),
  rss("oddity-central", "Oddity Central", "odd", "https://www.odditycentral.com/feed"),
  rss("laughing-squid", "Laughing Squid", "odd", "https://laughingsquid.com/feed/"),
  rss("metafilter", "MetaFilter", "odd", "https://www.metafilter.com/rss.xml"),
  rss("neatorama", "Neatorama", "odd", "https://www.neatorama.com/feed/"),
  rss("kottke", "Kottke", "odd", "https://kottke.org/index.xml"),
  rss("mentalfloss", "Mental Floss", "odd", "https://www.mentalfloss.com/rss.xml"),
  // Official /rss.xml 403s from bot IPs; Google News site: search is the working substitute.
  gnews("ifls", "IFLScience", "odd", "site:iflscience.com"),
  rss("boingboing", "Boing Boing", "odd", "https://boingboing.net/feed"),
  rss("gizmodo", "Gizmodo", "odd", "https://gizmodo.com/rss"),
  rss("register-odd", "Register Offbeat", "odd", "https://www.theregister.com/offbeat/headlines.atom"),
  rss("upi-odd", "UPI Odd", "odd", "https://rss.upi.com/news/odd_news.rss"),
  rss("404media", "404 Media", "odd", "https://www.404media.co/rss/"),
  rss("hn", "Hacker News", "odd", "https://hnrss.org/frontpage"),
  rss("hn-named", "HN named", "odd", "https://hnrss.org/newest?q=named"),

  hunt("gnews-ai-named", "AI named", "(OpenAI OR Claude OR Gemini OR Grok OR Anthropic) (named OR mode OR character OR mascot OR creature)"),
  hunt("gnews-cert-lore", "Cert lore", "(certificate OR subdomain) (OpenAI OR Google OR Microsoft)"),
  hunt("gnews-corp-character", "Corp character", '(Google OR Microsoft OR Meta OR Apple OR OpenAI) (mascot OR companion OR "meme character" OR "named it")'),
  hunt("gnews-elon", "Elon orbit", "(Elon OR Musk OR SpaceX OR Tesla OR Neuralink OR xAI OR Starship) (named OR called OR mascot OR character OR meme OR city)"),
  hunt("spacex-starship", "SpaceX Starship", "SpaceX OR Starship"),
  hunt("xai-grok", "xAI Grok", "xAI OR Grok"),
  hunt("neuralink-news", "Neuralink news", "Neuralink (implant OR trial OR patient OR FDA)"),
  hunt("starlink-dtc", "Starlink direct-to-cell", 'Starlink ("direct to cell" OR "direct-to-cell" OR DTC)'),
  hunt("boring-company-news", "Boring Company news", '"Boring Company" (tunnel OR Loop OR Vegas OR PR)'),
  hunt("gnews-first-ever", "First / highest", '("first ever" OR "first city" OR "highest ever" OR "never before" OR "world record") (named OR animal OR scientists OR Mars OR called)'),
  hunt("gnews-first-city", "First city", '("first city" OR "city on Mars" OR "Martian city") (called OR named OR Mars)'),
  hunt("gnews-github-mascot", "GitHub mascot", "site:github.com (mascot OR companion) (Microsoft OR OpenAI OR Google OR Meta OR Apple)"),
  hunt("gnews-gov-named", "Gov named", '(government OR "white house" OR department) (named OR "stands for" OR mascot OR character OR "literally called")'),
  hunt("gnews-justice", "Justice for", '("justice for" OR petition OR euthanasia) (named OR dog OR cat OR animal)'),
  hunt("gnews-mars-named", "Mars named", "Mars (city OR colony OR called OR named OR roadmap)"),
  hunt("gnews-named-animal", "Named animal", "named (dog OR cat OR bear OR whale OR penguin OR frog OR elephant) (scientist OR zoo OR wildlife OR escaped OR journey OR record)"),
  hunt("rescued-named", "Rescued/named big animals", "(escaped OR rescued) (named OR called) (tiger OR lion OR elephant OR bear)"),
  hunt("viral-named-animal", "Viral named animals", '"Moo Deng" OR Pesto penguin OR "viral animal" OR "internet famous" animal'),
  hunt("gnews-naming-contest", "Naming contest", '"naming contest" (panda OR cub OR mascot OR animal)'),
  hunt("zoo-naming", "Zoo naming", '("named" OR naming OR "has been named") (zoo OR sanctuary OR aquarium) (cub OR pup OR calf OR chick OR joey)'),
  hunt("zoo-name-reveal", "Zoo name reveal", '"officially named" OR "name reveal" OR "has been named" (cub OR calf OR chick OR joey OR gorilla OR panda) (zoo OR aquarium)'),
  hunt("gnews-stands-for", "Stands for", '"stands for" (program OR department) (meme OR acronym)'),

  sub("Awwducational"),
  sub("Damnthatsinteresting"),
  sub("dogs"),
  sub("likeus", "odd"),
  sub("nottheonion"),
  sub("offbeat"),
  sub("todayilearned"),
  sub("zoology"),
];

const CAT_RANK = Object.fromEntries(
  CATEGORIES.filter((c) => c.id !== "all").map((c, i) => [c.id, i]),
);

function sourceSortKey(name) {
  return String(name || "")
    .replace(/^r\//i, "")
    .replace(/^the\s+/i, "")
    .toLowerCase();
}

export function compareSources(a, b) {
  const ca = CAT_RANK[a.category] ?? 99;
  const cb = CAT_RANK[b.category] ?? 99;
  if (ca !== cb) return ca - cb;
  const na = sourceSortKey(a.name);
  const nb = sourceSortKey(b.name);
  return na.localeCompare(nb, undefined, { sensitivity: "base" })
    || String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" });
}

FEEDS.sort(compareSources);
