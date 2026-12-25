export const DAY_MS = 86_400_000;
export const DAYS = 28;

// GitHub counts pull requests, issues and commits by UTC day, but its star days follow US Pacific
// time, which ends up to 8 hours later. Waiting for both means the last day shown is always over.
const LAST_DAY_ENDS_AFTER_MS = 8 * 3_600_000;

/** The last 28 days that are complete everywhere, preceded by the 28 before them. */
export function windowFor(now = Date.now()) {
  const to = Math.floor((now - LAST_DAY_ENDS_AFTER_MS) / DAY_MS) * DAY_MS;
  return { from: to - 2 * DAYS * DAY_MS, middle: to - DAYS * DAY_MS, to };
}

const split = (daily) => ({ previousDaily: daily.slice(0, DAYS), daily: daily.slice(DAYS) });
const sum = (list) => list.reduce((a, b) => a + b, 0);

function countSeries(items, { from, to }) {
  const all = new Array(2 * DAYS).fill(0);
  for (const { time, count } of items) {
    if (time >= from && time < to) all[Math.floor((time - from) / DAY_MS)] += count;
  }
  const { daily, previousDaily } = split(all);
  return { daily, previousDaily, total: sum(daily), previousTotal: sum(previousDaily) };
}

/** Distinct people: someone active on five days counts once in the total, and once on each of those days. */
function peopleSeries(commits, { from, middle, to }) {
  const days = Array.from({ length: 2 * DAYS }, () => new Set());
  const now = new Map();
  const before = new Set();
  const machines = new Set();
  // One commit can give an account away as a bot while another does not. Once a bot, always a bot.
  const bots = new Set(commits.flatMap((c) => c.machines));
  for (const { time, people, machines: found } of commits) {
    if (time < from || time >= to) continue;
    for (const { who, login } of people) {
      if (bots.has(login)) continue;
      days[Math.floor((time - from) / DAY_MS)].add(who);
      if (time >= middle) now.set(who, login);
      else before.add(who);
    }
    if (time >= middle) for (const m of found) machines.add(m);
  }
  const logins = [...now.values()].filter(Boolean).sort((a, b) => a.localeCompare(b));
  return {
    ...split(days.map((d) => d.size)),
    total: now.size,
    previousTotal: before.size,
    logins,
    withoutAccount: now.size - logins.length,
    machines: [...machines].sort((a, b) => a.localeCompare(b)),
  };
}

export const LABELS = { stars: "Stars", pulls: "Pull requests opened", commits: "Contributors", issues: "Issues opened" };

export function summarize(activity, win) {
  const once = (times) => countSeries(times.map((time) => ({ time, count: 1 })), win);
  const read = {
    stars: (items) => countSeries(items, win),
    pulls: once,
    commits: (items) => peopleSeries(items, win),
    issues: once,
  };
  return {
    repo: activity.repo,
    defaultBranch: activity.defaultBranch,
    from: win.middle,
    to: win.to - DAY_MS, // last day shown, inclusive
    metrics: Object.keys(LABELS).filter((key) => activity[key])
      .map((key) => ({ key, label: LABELS[key], ...read[key](activity[key]) })),
    missing: Object.entries(activity.problems ?? {}).map(([key, reason]) => ({ label: LABELS[key], reason })),
  };
}
