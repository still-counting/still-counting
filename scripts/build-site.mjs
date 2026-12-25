// Puts the checker page into dist/: its own files, the modules it shares with the Action, and freshly counted examples.
// Usage: node scripts/build-site.mjs   (needs GITHUB_TOKEN)
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
// Browsers keep these files for a while. A folder named after their contents means a visitor
// always gets one matching set, never a mix of old and new.
const shared = ["stats", "card", "icons", "github"].map((f) => `src/${f}.mjs`);
const own = readdirSync(`${root}/site`, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => `${f.parentPath}/${f.name}`.replaceAll("\\", "/")).sort();
const hash = createHash("sha256");
for (const f of [...own, ...shared.map((f) => `${root}/${f}`)]) hash.update(readFileSync(f));
const folder = `v/${hash.digest("hex").slice(0, 12)}`;

mkdirSync(`${root}/dist/${folder}/src`, { recursive: true });
mkdirSync(`${root}/dist/examples`);
cpSync(`${root}/site`, `${root}/dist/${folder}`, { recursive: true });
rmSync(`${root}/dist/${folder}/index.html`);
cpSync(`${root}/LICENSE-octicons.txt`, `${root}/dist/${folder}/LICENSE-octicons.txt`);
for (const f of shared) cpSync(`${root}/${f}`, `${root}/dist/${folder}/${f}`);
cpSync(`${root}/site/og.png`, `${root}/dist/og.png`); // social sites need one lasting address
const html = readFileSync(`${root}/site/index.html`, "utf8")
  .replace(/(href|src)="(?!https?:)([^"]+)"/g, (_, attribute, file) => `${attribute}="${folder}/${file}"`);
writeFileSync(`${root}/dist/index.html`, html);
examples.forEach((e, i) => writeFileSync(`${root}/dist/examples/${repos[i].replace("/", "--")}.json`, JSON.stringify(e)));
console.log(examples.map((e) => `${e.data.repo}: ${e.items.pulls.length} pull requests, ${e.items.issues.length} issues`).join("\n"));
