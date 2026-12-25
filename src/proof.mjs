// The page behind the card: every number, next to the place on GitHub where it can be checked.
import { DAY_MS, DAYS } from "./stats.mjs";
import { change } from "./card.mjs";

// Set this once the project has a public home. Until then the page carries no link to it.
const HOMEPAGE = "https://github.com/still-counting/still-counting";

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const num = (n) => n.toLocaleString("en-US");

function check(key, { repo, defaultBranch, from, to }) {
  const site = `https://github.com/${repo}`;
  const range = `${iso(from)}..${iso(to)}`;
  const search = (path, type) => `${site}/${path}?q=${encodeURIComponent(`is:${type} created:${range}`)}`;
  switch (key) {
    case "stars": return `[GitHub's daily star counts](https://api.github.com/repos/${repo}/stargazers/history)`;
    case "pulls": return `[Search on GitHub](${search("pulls", "pr")})`;
    case "issues": return `[Search on GitHub](${search("issues", "issue")})`;
    case "commits": return defaultBranch
      ? `[Commits on ${defaultBranch}](${site}/commits/${encodeURI(defaultBranch)}/?since=${iso(from)}&until=${iso(to)})`
      : "No commits yet";
  }
}

const list = (logins) => logins.map((l) => `[${l}](https://github.com/${encodeURIComponent(l)})`).join(", ");

export function renderProof(data) {
  const { metrics, missing } = data;
  const has = (key) => metrics.find((m) => m.key === key);
  const out = [
    `# ${data.repo}: where the numbers come from`,
    "",
    "<picture>",
    '  <source media="(prefers-color-scheme: dark)" srcset="card-dark.svg">',
    '  <img alt="Activity over the last 28 days" src="card-light.svg">',
    "</picture>",
    "",
    `These are the 28 days from **${iso(data.from)}** to **${iso(data.to)}**, compared with the 28 days before.`,
    "",
    "| | Count | Compared with before | Check it |",
    "|---|---:|---|---|",
    ...metrics.map((m) => `| ${m.label} | ${num(m.total)} | ${change(m)} | ${check(m.key, data)} |`),
    "",
  ];
  if (missing.length) {
    out.push("**Left off the card today:**", "", ...missing.map((m) => `- ${m.label}: ${m.reason.replace(/[\r\n|<>]+/g, " ")}`), "");
  }

  out.push("## How each number is counted", "");
  if (has("stars")) out.push("- **Stars:** stars given in this period that are still there. GitHub does not report removed stars, and its star days follow US Pacific time. Everything else uses UTC.");
  if (has("pulls") || has("issues")) out.push("- **Pull requests and issues:** everything opened in this period, including by bots, whatever happened to it later.");
  const people = has("commits");
  if (people) {
    out.push("- **Contributors:** people who wrote or co-wrote commits on the default branch. Someone active on several days counts once. Known coding agents and accounts marked or named as bots are left out.");
    if (people.logins.length) out.push("", `**Counted:** ${list(people.logins)}`);
    if (people.withoutAccount) out.push("", `**Also counted, by commit email:** ${people.withoutAccount} without a linked GitHub account.`);
    if (people.machines.length) out.push("", `**Left out:** ${people.machines.map((m) => `\`${m}\``).join(", ")}`);
  }

  out.push("", "## Day by day", "",
    `| Day | ${metrics.map((m) => m.label).join(" | ")} |`,
    `|---|${metrics.map(() => "---:").join("|")}|`,
    ...Array.from({ length: DAYS }, (_, i) => `| ${iso(data.from + i * DAY_MS)} | ${metrics.map((m) => num(m.daily[i])).join(" | ")} |`));
  if (people) out.push("", "The contributor column adds up to more than the total, because the same person can be active on several days.");
  out.push("", "---", "", HOMEPAGE
    ? `Drawn by [still-counting](${HOMEPAGE}) in this repo's own GitHub Actions. This branch is replaced on every run.`
    : "Drawn by still-counting in this repo's own GitHub Actions. This branch is replaced on every run.", "");
  return out.join("\n");
}
