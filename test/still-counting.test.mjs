import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { windowFor, summarize, DAY_MS } from "../src/stats.mjs";
import { renderCard, change } from "../src/card.mjs";
import { renderProof } from "../src/proof.mjs";
import { publish } from "../src/publish.mjs";
import { request, peopleIn, readStarWeeks, cleanToken } from "../src/github.mjs";
import { build, snippet } from "../src/build.mjs";

const NOW = Date.UTC(2026, 11, 25, 9, 30);
const win = windowFor(NOW);
const empty = { repo: "a/b", defaultBranch: "main", stars: [], pulls: [], issues: [], commits: [], problems: {} };
const metric = (data, key) => data.metrics.find((m) => m.key === key);
const ana = { who: "ana", login: "ana" };

test("window is 28 + 28 complete days", () => {
  assert.equal(new Date(win.to).toISOString(), "2026-12-25T00:00:00.000Z");
  assert.equal((win.to - win.middle) / DAY_MS, 28);
  assert.equal((win.middle - win.from) / DAY_MS, 28);
});

test("a day is only shown once it is over in US Pacific time too", () => {
  const last = (h, m) => new Date(windowFor(Date.UTC(2026, 11, 25, h, m)).to - DAY_MS).toISOString().slice(0, 10);
  assert.equal(last(1, 23), "2026-12-23"); // 24 Dec is still running in California
  assert.equal(last(7, 59), "2026-12-23");
  assert.equal(last(8, 0), "2026-12-24");
});

test("items land in the right period at every boundary", () => {
  const pulls = [win.from - 1, win.from, win.middle - 1, win.middle, win.to - 1, win.to];
  const m = metric(summarize({ ...empty, pulls }, win), "pulls");
  assert.deepEqual([m.previousTotal, m.total, m.daily[0], m.daily[27]], [2, 2, 1, 1]);
});

test("a contributor active on several days is one person", () => {
  const commits = [0, 1, 1, 5].map((d) => ({ time: win.middle + d * DAY_MS, people: [ana], machines: [] }));
  const m = metric(summarize({ ...empty, commits }, win), "commits");
  assert.equal(m.total, 1);
  assert.equal(m.daily.reduce((a, b) => a + b), 3);
});

test("contributors are people: no bots, coding agents or unlinked co-authors", () => {
  const a = (login, name = "N", email = "n@x") => ({ name, email, user: login ? { login } : null });
  const who = (list) => peopleIn(list).map((p) => p.who);
  assert.deepEqual(who([a("ana"), a("bo"), a("claude"), a(null, "Claude", "noreply@anthropic.com"), a(null, "Ana", "ana@laptop.local"), a("dependabot[bot]")]), ["ana", "bo"]);
  assert.deepEqual(who([a(null, "Cy", "Cy@X.com")]), ["cy@x.com"]);
  assert.deepEqual(who([a("claude"), a("ana")]), ["ana"]);
});

test("bots on ordinary accounts are left out, and a name cannot make someone a bot", () => {
  const a = (login, email = "n@x") => ({ name: "N", email, user: { login } });
  assert.deepEqual(peopleIn([a("renovate-bot"), a("codex", "odd@x"), a("talbot"), a("abbot")]).map((p) => p.who), ["talbot", "abbot"]);
  // A commit can carry any name. It must not be able to turn a person into a bot.
  assert.deepEqual(peopleIn([{ name: "x[bot]", email: "ana@x", user: { login: "ana" } }]).map((p) => p.who), ["ana"]);
});

test("change wording", () => {
  assert.equal(change({ total: 5, previousTotal: 1200 }), "down from 1,200");
  assert.equal(change({ total: 5, previousTotal: 0 }), "up from 0");
  assert.equal(change({ total: 5, previousTotal: 5 }), "same as before");
  assert.equal(change({ total: 0, previousTotal: 0 }), "none before");
});

test("a quiet repo looks quiet", () => {
  const svg = renderCard(summarize({ ...empty, stars: [{ time: win.middle, count: 1 }] }, win));
  assert.match(svg, /height="11"/); // one star is a quarter of the 44px chart
  assert.equal(svg.match(/scale\(\.875\)" d="M/g).length, 4); // every number has its icon
  assert.equal(svg.match(/stroke-width="1.5"/g).length, 1); // only the legend's line
});

test("card is safe with an empty repo, huge numbers and markup in the name", () => {
  const data = summarize({ ...empty, repo: '<script>"&/x', stars: [{ time: win.middle, count: 98765 }] }, win);
  for (const theme of ["light", "dark"]) {
    const svg = renderCard(data, theme);
    assert.doesNotMatch(svg, /<script|NaN|undefined|Infinity/);
    assert.match(svg, /98,765/);
  }
});

test("star history in an unknown format is refused, not guessed at", () => {
  const week = { week: 1797724800, total: 1, days: [1, 0, 0, 0, 0, 0, 0] };
  const born = Date.UTC(2026, 11, 21);
  const read = (weeks, createdAt = born) => readStarWeeks(weeks, win, createdAt);
  assert.equal(read([week]).length, 7);
  const back = (n) => ({ ...week, week: week.week - n * 7 * 86400 });
  assert.equal(read([0, 1, 2, 3, 4, 5, 6, 7, 8].map(back), 0).length, 63);
  // Anything missing would be drawn as days without stars, so it is refused, but only for today.
  for (const partial of [[], [back(5)], [week, back(2)], [{ ...week, total: 9 }]]) {
    assert.throws(() => read(partial), (e) => /incomplete/.test(e.message) && !e.gone);
  }
  assert.throws(() => read([week], 0), /incomplete/); // an old repo needs all its weeks
  for (const bad of [{}, [{ ...week, days: [1] }], [{ ...week, week: "x" }], [{ ...week, week: week.week + 3600 }], [{ ...week, days: [1, 0, 0, null, 0, 0, 0] }]]) {
    assert.throws(() => read(bad), (e) => /format/.test(e.message) && e.gone);
  }
});

test("proof page shows sources and names, and never an email address", () => {
  const commits = [{ time: win.middle, people: [ana, { who: "cy@secret.com", login: null }], machines: ["claude"] }];
  const page = renderProof(summarize({ ...empty, commits, pulls: [win.middle], stars: null, problems: { stars: "gone" } }, win));
  assert.doesNotMatch(page, /secret/);
  assert.match(page, /1 without a linked GitHub account/);
  assert.match(page, /\[ana\]\(https:\/\/github\.com\/ana\)/);
  assert.match(page, /is%3Apr%20created%3A2026-11-27\.\.2026-12-24/);
  assert.match(page, /Stars: gone/);
  assert.doesNotMatch(page, /undefined|NaN|null/);
  assert.equal(page.match(/^\| 2026-/gm).length, 28);
});

/** A small stand-in for GitHub's API that records what it was asked to write. */
async function fakeGitHub(t, { ref = null, commit = null, tree = [], issuesOn = true, before = () => null } = {}) {
  const writes = [];
  let calls = 0;
  const at = (ms) => new Date(ms).toISOString();
  const page = (nodes, hasNextPage = false, endCursor = null) => ({ nodes, pageInfo: { hasNextPage, endCursor } });
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    const send = (status, json, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(json)); };
    const override = before({ call: ++calls, method: req.method, url: req.url, body });
    if (override) return send(...override);
    if (req.url === "/graphql") {
      const { query, variables } = body;
      if (query.includes("pullRequests(")) {
        return send(200, { data: { repository: { items: variables.after
          ? page([{ createdAt: at(win.middle) }, { createdAt: at(win.from - 1) }, { createdAt: at(win.from - 400 * DAY_MS) }], true, "never")
          : page([{ createdAt: at(win.to - 1) }], true, "two") } } });
      }
      if (query.includes("issues(")) return send(200, { data: { repository: { items: page([]) } } });
      if (query.includes("history(")) {
        const by = (name, login) => ({ name, email: `${name}@x`, user: login ? { login } : null });
        const lost = { committedDate: "1980-01-01T00:00:00Z", authors: { nodes: [by("Old", "old")] } };
        if (!variables.after) return send(200, { data: { repository: { defaultBranchRef: { target: { history: page([lost], true, "two") } } } } });
        return send(200, { data: { repository: { defaultBranchRef: { target: { history: page([
          { committedDate: at(win.middle), authors: { nodes: [by("Ana", "ana"), by("renovate[bot]")] } },
          { committedDate: at(win.middle + DAY_MS), authors: { nodes: [by("Bo"), by("x", "dependabot[bot]")] } },
        ]) } } } } });
      }
      return send(200, { data: { repository: { nameWithOwner: "me/proj", createdAt: at(win.to - 5 * DAY_MS), hasIssuesEnabled: issuesOn, hasPullRequestsEnabled: true, defaultBranchRef: { name: "main" } } } });
    }
    if (req.url.endsWith("/stargazers/history")) return send(200, [{ week: (win.to - 5 * DAY_MS) / 1000, total: 15, days: [1, 2, 3, 4, 5, 0, 0] }]);
    if (req.method === "GET" && req.url.includes("/git/ref/")) return ref ? send(200, { object: { sha: ref } }) : send(404, {});
    if (req.method === "GET" && req.url.includes("/git/commits/")) return send(200, { tree: { sha: "t" }, ...commit });
    if (req.method === "GET" && req.url.includes("/git/trees/")) return send(200, { tree });
    writes.push({ method: req.method, url: req.url, body });
    return send(200, { sha: `sha${writes.length}` });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, writes };
}

/** Runs the real action in its own process, with the clock set to NOW so the tests never go out of date. */
async function runAction(gh, env = {}) {
  const child = spawn(process.execPath, ["--import", `data:text/javascript,Date.now=()=>${NOW}`, "src/action.mjs"], {
    env: { ...process.env, GITHUB_API_URL: gh.url, GITHUB_GRAPHQL_URL: `${gh.url}/graphql`, GITHUB_REPOSITORY: "me/proj", INPUT_TOKEN: "x", INPUT_BRANCH: "", GITHUB_STEP_SUMMARY: "", ...env },
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  return { code: await new Promise((r) => child.on("close", r)), out };
}

test("fetches every page, stops at the window, and ignores bots", async (t) => {
  const gh = await fakeGitHub(t);
  process.env.GITHUB_API_URL = gh.url;
  process.env.GITHUB_GRAPHQL_URL = `${gh.url}/graphql`;
  t.after(() => { delete process.env.GITHUB_API_URL; delete process.env.GITHUB_GRAPHQL_URL; });
  const { data } = await build("me/proj", "x", NOW);
  assert.deepEqual(data.metrics.map((m) => m.total), [15, 2, 2, 0]);
  await assert.rejects(build("not a repo", "x"), /Expected owner\/name/);
});

test("temporary server errors and short rate limits are retried", async (t) => {
  const replies = [[502, {}], [429, {}, { "retry-after": "0" }]];
  const gh = await fakeGitHub(t, { before: () => replies.shift() });
  assert.equal((await request(`${gh.url}/repos/a/b/stargazers/history`, { wait: 1 })).length, 1);
});

test("a long rate limit gives up at once and is marked temporary", async (t) => {
  const reset = String(Math.floor(Date.now() / 1000) + 1800);
  const gh = await fakeGitHub(t, { before: () => [403, {}, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset }] });
  await assert.rejects(request(`${gh.url}/x`), (e) => e.limited && !e.gone && /rate limit/.test(e.message));
});

test("losing the star data for good drops only that tile", async (t) => {
  const gh = await fakeGitHub(t, { before: ({ url }) => (url.endsWith("/history") ? [404, { message: "Not Found" }] : null) });
  const { code, out } = await runAction(gh);
  assert.equal(code, 0, out);
  assert.match(out, /::warning::Stars left off the card/);
  const files = Object.fromEntries(gh.writes[0].body.tree.map((f) => [f.path, f.content]));
  assert.doesNotMatch(files["card-light.svg"], />Stars</);
  assert.match(files["card-light.svg"], />Contributors</);
});

test("temporary trouble publishes nothing, so the last good card stays", async (t) => {
  const limited = { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] };
  const gh = await fakeGitHub(t, { before: ({ body }) => (body?.query?.includes("issues(") ? [200, limited] : null) });
  const { code, out } = await runAction(gh);
  assert.equal(code, 1);
  assert.match(out, /::error::.*rate limit/);
  assert.equal(gh.writes.length, 0);
});

test("odd answers about stars keep the last good card instead of dropping the tile", async (t) => {
  for (const answer of [[401, { message: "Bad credentials" }], [200, []]]) {
    const gh = await fakeGitHub(t, { before: ({ url }) => (url.endsWith("/history") ? answer : null) });
    const { code, out } = await runAction(gh);
    assert.equal(code, 1, out);
    assert.equal(gh.writes.length, 0);
  }
});

test("a field GitHub removed drops one tile, and a switched-off feature shows no zero", async (t) => {
  const removed = { errors: [{ message: "Field 'pullRequests' doesn't exist", extensions: { code: "undefinedField" } }] };
  const gh = await fakeGitHub(t, { issuesOn: false, before: ({ body }) => (body?.query?.includes("pullRequests(") ? [200, removed] : null) });
  const { code, out } = await runAction(gh);
  assert.equal(code, 0, out);
  assert.match(out, /::warning::Pull requests opened left off/);
  const light = gh.writes[0].body.tree[0].content;
  assert.doesNotMatch(light, />(Pull requests|Issues) opened</);
  assert.match(light, />Stars</);
});

test("a malformed token is refused without being repeated", () => {
  assert.equal(cleanToken(" abc\n"), "abc");
  assert.throws(() => cleanToken("ghp_SECRET\nghp_OTHER"), (e) => !/SECRET|OTHER/.test(e.message));
  assert.throws(() => cleanToken(""), /No token/);
});

test("the action publishes both cards and the proof page", async (t) => {
  const gh = await fakeGitHub(t);
  const { code, out } = await runAction(gh);
  assert.equal(code, 0, out);
  assert.deepEqual(gh.writes[0].body.tree.map((f) => f.path), ["card-light.svg", "card-dark.svg", "README.md"]);
});

const args = (gh) => ({ repo: "me/proj", branch: "still-counting", files: { "a.svg": "<svg/>" }, token: "x", message: "m", api: gh.url });

test("first publish creates the branch with one parentless commit", async (t) => {
  const gh = await fakeGitHub(t);
  await publish(args(gh));
  assert.deepEqual(gh.writes.map((w) => `${w.method} ${w.url.split("/git/")[1]}`), ["POST trees", "POST commits", "POST refs"]);
  assert.deepEqual(gh.writes[1].body.parents, []);
});

test("later publishes replace our own branch", async (t) => {
  const gh = await fakeGitHub(t, { ref: "old", commit: { message: "still-counting: x", parents: [] } });
  await publish(args(gh));
  assert.equal(gh.writes[2].method, "PATCH");
});

test("never overwrites a branch someone else made", async (t) => {
  const gh = await fakeGitHub(t, { ref: "old", commit: { message: "my work", parents: [{}] } });
  await assert.rejects(publish(args(gh)), /was not created by still-counting/);
  assert.equal(gh.writes.length, 0);
  await assert.rejects(publish({ ...args(gh), branch: "../main" }), /cannot be used/);
  await assert.rejects(publish({ ...args(gh), branch: "main", defaultBranch: "main" }), /main branch/);
  const lookalike = await fakeGitHub(t, { ref: "old", commit: { message: "still-counting: start project", parents: [] }, tree: [{ path: "index.js" }] });
  await assert.rejects(publish(args(lookalike)), /was not created by still-counting/);
  assert.equal(lookalike.writes.length, 0);
});

test("blocked writes name the setting to change", async (t) => {
  const blocked = (status, message) => fakeGitHub(t, { before: ({ method }) => (method === "POST" ? [status, { message }] : null) });
  await assert.rejects(publish(args(await blocked(403, "Resource not accessible by integration"))), /contents: write/);
  await assert.rejects(publish(args(await blocked(422, "Repository rule violations found"))), /Settings > Rules/);
});

test("the snippet uses an address that also works in a private repo", () => {
  const html = snippet("a/b", "still-counting");
  for (const mode of ["light", "dark"]) assert.ok(html.includes(`"https://github.com/a/b/raw/still-counting/card-${mode}.svg"`));
  assert.ok(html.includes('href="https://github.com/a/b/tree/still-counting"'));
});

test("the project keeps its promises: no dependencies, only GitHub contacted", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.equal(pkg.dependencies ?? pkg.devDependencies, undefined);
  const hosts = ["github", "stats", "card", "proof", "publish", "build", "action"].flatMap((f) =>
    [...readFileSync(`src/${f}.mjs`, "utf8").matchAll(/https?:\/\/([\w.]+)/g)].map((m) => m[1]));
  assert.deepEqual([...new Set(hosts)].sort(), ["api.github.com", "github.com", "www.w3.org"]);
});
