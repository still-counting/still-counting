// Compares our numbers with GitHub's own answers, reached by a different route:
// pull requests and issues against search, contributors against the REST commit list,
// stars against the star history read again and matched by date.
// Usage: node scripts/accuracy.mjs [owner/name ...]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "../src/github.mjs";
import { build } from "../src/build.mjs";
import { windowFor, DAY_MS } from "../src/stats.mjs";

const token = process.env.GITHUB_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
const repos = process.argv.slice(2).length ? process.argv.slice(2)
  : readFileSync(new URL("accuracy-repos.txt", import.meta.url), "utf8").split(/\r?\n/).filter(Boolean);
const api = "https://api.github.com";
const now = Date.now();
const { from, middle, to } = windowFor(now);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

async function search(repo) {
  const part = (alias, type, a, b) => `${alias}:search(type:ISSUE,query:"repo:${repo} is:${type} created:${iso(a)}..${iso(b - DAY_MS)}"){issueCount}`;
  const { data } = await request(`${api}/graphql`, { token, method: "POST", body: { query:
    `{${part("pulls", "pr", middle, to)}${part("pullsBefore", "pr", from, middle)}${part("issues", "issue", middle, to)}${part("issuesBefore", "issue", from, middle)}repository(owner:"${repo.split("/")[0]}",name:"${repo.split("/")[1]}"){hasIssuesEnabled}}` } });
  return Object.fromEntries(Object.entries(data).map(([k, v]) => (k === "repository" ? ["issuesOn", v.hasIssuesEnabled] : [k, v.issueCount])));
}

async function stars(repo) {
  const weeks = await request(`${api}/repos/${repo}/stargazers/history`, { token });
  const byDate = new Map(weeks.flatMap((w) => w.days.map((n, i) => [iso(w.week * 1000 + i * DAY_MS), n])));
  let total = 0;
  for (let d = middle; d < to; d += DAY_MS) total += byDate.get(iso(d)) ?? 0;
  return total;
}

/** First authors with an account. We also count co-authors, so every login here must be on our list. */
async function authors(repo) {
  const found = new Map(); // login -> one of their commits
  let oldPages = 0;
  for (let page = 1; page <= 60 && oldPages < 2; page++) {
    const list = await request(`${api}/repos/${repo}/commits?per_page=100&page=${page}`, { token });
    const dates = list.map((c) => Date.parse(c.commit.committer.date));
    oldPages = dates.some((d) => d >= middle) ? 0 : oldPages + 1;
    list.forEach((c, i) => { if (dates[i] >= middle && dates[i] < to && c.author?.type === "User") found.set(c.author.login, c.sha); });
    if (list.length < 100) break;
  }
  return found;
}

/** GitHub's two APIs can disagree on whether a commit belongs to an account (a deleted one, for example).
 *  The card uses GraphQL. If GraphQL knows no account for this commit, we count the person by email. */
async function isUnlinked(repo, sha) {
  const [owner, name] = repo.split("/");
  const { data } = await request(`${api}/graphql`, { token, method: "POST", body: { variables: { owner, name, sha }, query:
    "query($owner:String!,$name:String!,$sha:String!){repository(owner:$owner,name:$name){object(expression:$sha){... on Commit{author{user{login}}}}}}" } });
  return data.repository.object.author.user === null;
}

async function compare(repo) {
  const [{ data }, s, starTotal, names] = await Promise.all([build(repo, token, now), search(repo), stars(repo), authors(repo)]);
  const m = Object.fromEntries(data.metrics.map((x) => [x.key, x]));
  const wrong = [];
  const same = (label, ours, theirs) => { if (ours !== theirs) wrong.push(`${label}: ours ${ours}, GitHub ${theirs}`); };
  same("stars", m.stars?.total, starTotal);
  same("pull requests", m.pulls?.total, s.pulls);
  same("pull requests before", m.pulls?.previousTotal, s.pullsBefore);
  if (s.issuesOn) {
    same("issues", m.issues?.total, s.issues);
    same("issues before", m.issues?.previousTotal, s.issuesBefore);
  } else if (m.issues) wrong.push("issues are switched off, but the card shows them");
  const ours = new Set([...(m.commits?.logins ?? []), ...(m.commits?.machines ?? [])]);
  const absent = [...names.keys()].filter((n) => !ours.has(n));
  const unlinked = await Promise.all(absent.map((n) => isUnlinked(repo, names.get(n))));
  const missing = absent.filter((_, i) => !unlinked[i]);
  if (missing.length) wrong.push(`contributors missing: ${missing.join(", ")}`);
  const byEmail = absent.length - missing.length;
  if (byEmail > (m.commits?.withoutAccount ?? 0)) wrong.push(`${byEmail} people without an account, but only ${m.commits?.withoutAccount} counted by email`);
  return { wrong, line: data.metrics.map((x) => x.total).join(" / ") };
}

let failed = 0;
const queue = [...repos];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let repo; (repo = queue.shift());) {
    let result;
    try { result = await compare(repo); } catch (err) { result = { wrong: [`could not check: ${err.message}`], line: "" }; }
    if (result.wrong.length) failed++;
    console.log(`${result.wrong.length ? "WRONG" : "ok   "} ${repo.padEnd(44)} ${result.line} ${result.wrong.join("; ")}`);
  }
}));
console.log(`\n${repos.length - failed} of ${repos.length} projects match GitHub (${iso(middle)} to ${iso(to - DAY_MS)}).`);
process.exitCode = failed ? 1 : 0;
