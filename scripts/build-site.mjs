// Puts the checker page into dist/: its own files, the modules it shares with the Action, and freshly counted examples.
// Usage: node scripts/build-site.mjs   (needs GITHUB_TOKEN)
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "../src/build.mjs";
import { DAY_MS } from "../src/stats.mjs";
import { request } from "../src/github.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const token = process.env.GITHUB_TOKEN;
const repos = JSON.parse(readFileSync(`${root}/site/checker.mjs`, "utf8").match(/^const EXAMPLES = (\[.*\]);$/m)[1]);

/** The page needs the title and number behind every mark, which the card itself never reads. */
async function listed(repo, { from, to }) {
  const items = { pulls: [], issues: [] };
  for (let page = 1; page <= 30; page++) {
    const list = await request(`https://api.github.com/repos/${repo}/issues?state=all&sort=created&direction=desc&per_page=100&page=${page}`, { token });
    for (const item of list) {
      const time = Date.parse(item.created_at);
      if (time >= from && time < to + DAY_MS) items[item.pull_request ? "pulls" : "issues"].push([time, item.number, item.title.slice(0, 160)]);
    }
    if (list.length < 100 || Date.parse(list.at(-1).created_at) < from) return items;
  }
  throw new Error(`${repo} is too busy to be an example`);
}

const examples = await Promise.all(repos.map(async (repo) => {
  const { data } = await build(repo, token);
  const items = await listed(repo, data);
  for (const key of ["pulls", "issues"]) {
    const total = data.metrics.find((m) => m.key === key)?.total;
    if (total !== items[key].length) throw new Error(`${repo}: the card says ${total} ${key}, but ${items[key].length} are listed`);
  }
  const metrics = data.metrics.map(({ key, label, daily, previousDaily, total, previousTotal }) => ({ key, label, daily, previousDaily, total, previousTotal }));
  return { data: { repo: data.repo, from: data.from, to: data.to, metrics }, items };
}));

rmSync(`${root}/dist`, { recursive: true, force: true });
mkdirSync(`${root}/dist/src`, { recursive: true });
mkdirSync(`${root}/dist/examples`);
cpSync(`${root}/site`, `${root}/dist`, { recursive: true });
for (const f of ["stats", "card", "github"]) cpSync(`${root}/src/${f}.mjs`, `${root}/dist/src/${f}.mjs`);
examples.forEach((e, i) => writeFileSync(`${root}/dist/examples/${repos[i].replace("/", "--")}.json`, JSON.stringify(e)));
console.log(examples.map((e) => `${e.data.repo}: ${e.items.pulls.length} pull requests, ${e.items.issues.length} issues`).join("\n"));
