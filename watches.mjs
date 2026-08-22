/** Public pages to watch for frontend/JS diffs. Not RSS. */

const named = (id, name, url, extra = {}) => ({
  id: `watch-${id}`,
  name,
  category: "watch",
  url,
  kind: "watch",
  group: "named",
  ...extra,
});

const gov = (id, name, url) => ({
  id: `watch-${id}`,
  name,
  category: "watch",
  url,
  kind: "watch",
  group: "gov",
});

export const WATCHES = [
  named("ansem", "Ansem", "https://ansem.io/"),
  named("boring", "Boring Company", "https://www.boringcompany.com/"),
  named("cosmic", "Cosmic Robotics", "https://cosmicrobotics.com/"),
  named("cosmic-roadmap", "Cosmic roadmap", "https://cosmicrobotics.com/roadmap"),
  named("doge", "DOGE", "https://doge.gov/"),
  named("fomo", "Fomo.family", "https://fomo.family/"),
  named("neuralink", "Neuralink", "https://neuralink.com/"),
  named("pump", "Pump.fun", "https://pump.fun/", {
    group: "noisy",
    maxScripts: 4,
    followImports: false,
    preferMainBundles: true,
    // Product surfaces only — raw meme / chart copy never becomes a story.
    stringAllowRe:
      /holder|fee[- ]?share|claim rewards|no holders yet|distribut|opt[- ]?in|referral|deposit.{0,20}usdc|livestream|advanced\s*trading/i,
  }),
  named("spacex", "SpaceX", "https://www.spacex.com/"),
  named("spacex-launches", "SpaceX launches", "https://www.spacex.com/launches/"),
  named("terafab", "TeraFab", "https://terafab.ai/"),

  gov("irs", "IRS", "https://www.irs.gov/"),
  gov("nasa", "NASA", "https://www.nasa.gov/"),
  gov("usa", "USA.gov", "https://www.usa.gov/"),
  gov("whitehouse", "White House", "https://www.whitehouse.gov/"),
];
