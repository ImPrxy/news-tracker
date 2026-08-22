/** Public pages to watch for frontend/JS diffs. Not RSS. */

const named = (id, name, url) => ({
  id: `watch-${id}`,
  name,
  category: "watch",
  url,
  kind: "watch",
  group: "named",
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
  named("pump", "Pump.fun", "https://pump.fun/"),
  named("spacex", "SpaceX", "https://www.spacex.com/"),
  named("terafab", "TeraFab", "https://terafab.ai/"),
  named("tesla", "Tesla", "https://www.tesla.com/"),

  gov("irs", "IRS", "https://www.irs.gov/"),
  gov("nasa", "NASA", "https://www.nasa.gov/"),
  gov("usa", "USA.gov", "https://www.usa.gov/"),
  gov("whitehouse", "White House", "https://www.whitehouse.gov/"),
];
