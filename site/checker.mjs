import { windowFor, summarize, DAY_MS } from "./src/stats.mjs";
import { readStarWeeks } from "./src/github.mjs";
import { renderCard } from "./src/card.mjs";

// Set to the published repo (owner/name) when there is a release. Until then no setup is offered.
const RELEASED = null;
const MAX_PAGES = 10; // GitHub lists at most 1,000 items this way

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const num = (n) => n.toLocaleString("en-US");
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

class Problem extends Error {}

async function api(path, accept = "application/vnd.github+json") {
  let res;
  try {
    res = await fetch(`https://api.github.com/${path}`, { headers: { accept } });
  } catch {
    throw new Problem("GitHub could not be reached. Check your connection and try again.");
  }
  if (res.ok) return accept.includes("raw") ? res.text() : res.json();
  if (res.status === 404) return null;
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
    const minutes = Math.max(1, Math.ceil((reset - Date.now()) / 60_000));
    throw new Problem(`GitHub limits how much this page can ask for. Try again in ${reset ? `${minutes} minute${minutes === 1 ? "" : "s"}` : "a few minutes"}.`);
  }
  throw new Problem(`GitHub answered with an error (${res.status}). Try again in a few minutes.`);
}

export function parseRepo(text) {
  const match = text.trim().match(/^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i);
  return match ? `${match[1]}/${match[2]}` : null;
}

export const findRepobeats = (readme) =>
  [...new Set([...(readme ?? "").matchAll(/repobeats\.axiom\.co\/api\/embed\/([0-9a-f]{40})/gi)].map((m) => m[1]))].slice(0, 2);

async function compare(repo) {
  const since = iso(Date.now() - 30 * DAY_MS);
  const query = (type) => `repo:${repo} is:${type} created:>=${since}`;
  const [readme, pulls, issues] = await Promise.all([
    api(`repos/${repo}/readme`, "application/vnd.github.raw+json"),
    ...["pr", "issue"].map((type) => api(`search/issues?per_page=1&q=${encodeURIComponent(query(type))}`)),
  ]);
  const hashes = findRepobeats(readme);
  $("compare-title").textContent = hashes.length ? `The Repobeats card in ${repo}` : repo;
  $("cards").replaceChildren(...hashes.map((hash) =>
    el("img", { src: `https://repobeats.axiom.co/api/embed/${hash}.svg`, alt: `Current Repobeats card in the README of ${repo}`, width: 814, height: 318 })));
  const row = (label, count, path, type) => el("tr", {},
    el("th", { scope: "row", textContent: label }),
    el("td", { className: "count", textContent: num(count) }),
    el("td", {}, el("a", { href: `https://github.com/${repo}/${path}?q=${encodeURIComponent(query(type).replace(/^\S+ /, ""))}`, textContent: "Check on GitHub" })));
  $("counts").replaceChildren(
    row("Pull requests opened", pulls.total_count, "pulls", "pr"),
    row("Issues opened", issues.total_count, "issues", "issue"));
  $("compare-note").textContent = hashes.length
    ? "Compare “Pull Requests Opened” on the card with the count here. A difference of a few can come from when the card was last updated."
    : "The README has no Repobeats card, so there is nothing to compare. These are GitHub's numbers.";
  $("compare").hidden = false;
}

/** Pull requests and issues come from one list, newest first. Null when there are too many to read here. */
async function openedSince(repo, from, progress) {
  const pulls = [], issues = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    progress(page);
    const list = await api(`repos/${repo}/issues?state=all&sort=created&direction=desc&per_page=100&page=${page}`);
    for (const item of list ?? []) {
      const time = Date.parse(item.created_at);
      if (time < from) return { pulls, issues };
      (item.pull_request ? pulls : issues).push(time);
    }
    if (!list || list.length < 100) return { pulls, issues };
  }
  return null;
}

function stars(weeks, win, createdAt) {
  try {
    return readStarWeeks(weeks, win, createdAt);
  } catch {
    return null; // the preview goes on without stars
  }
}

async function preview({ full_name: repo, created_at: createdAt }, progress) {
  const win = windowFor();
  const [weeks, opened] = await Promise.all([api(`repos/${repo}/stargazers/history`), openedSince(repo, win.from, progress)]);
  $("setup").replaceChildren();
  if (!opened) {
    $("preview-card").replaceChildren();
    $("preview-note").textContent = "This repo is too busy to preview here. The Action can read far more, because it runs signed in.";
  } else {
    const data = summarize({ repo, defaultBranch: null, stars: stars(weeks, win, Date.parse(createdAt)), ...opened, commits: null, problems: {} }, win);
    const src = (theme) => URL.createObjectURL(new Blob([renderCard(data, theme)], { type: "image/svg+xml" }));
    $("preview-card").replaceChildren(
      el("source", { media: "(prefers-color-scheme: dark)", srcset: src("dark") }),
      el("img", { src: src("light"), alt: data.metrics.map((m) => `${m.label}: ${num(m.total)}`).join(", "), width: 700 }));
    $("preview-note").textContent = "These are the last 28 complete days, so the numbers differ from the 30-day count. The real card also shows contributors.";
  }
  $("setup").append(RELEASED
    ? el("p", {}, el("a", { href: `https://github.com/${RELEASED}#set-it-up`, textContent: "Add this card to your repo" }))
    : el("p", { textContent: "still-counting is not released yet." }));
  $("preview").hidden = false;
}

let run = 0;
async function check(text) {
  const mine = ++run;
  const say = (message, problem = false) => {
    if (mine !== run) return;
    $("status").textContent = message;
    $("status").classList.toggle("problem", problem);
  };
  const wanted = parseRepo(text);
  if (!wanted) return say("Enter a repo as owner/name, for example nodejs/node.", true);
  $("compare").hidden = $("preview").hidden = true;
  $("go").disabled = true;
  say("Asking GitHub…");
  try {
    const info = await api(`repos/${wanted}`);
    if (!info) throw new Problem(`GitHub has no public repo called ${wanted}. Check the spelling. Private repos cannot be checked here.`);
    const repo = info.full_name;
    history.replaceState(null, "", `?repo=${repo}`);
    await compare(repo);
    await preview(info, (page) => say(page > 1 ? `Reading more activity (page ${page})…` : "Drawing the preview…"));
    say("");
  } catch (err) {
    if (!(err instanceof Problem)) console.error(err);
    say(err instanceof Problem ? err.message : "Something went wrong on this page. Reload it and try again.", true);
  } finally {
    $("go").disabled = false;
  }
}

$("form").addEventListener("submit", (event) => { event.preventDefault(); check($("repo").value); });
const asked = new URLSearchParams(location.search).get("repo");
if (asked) { $("repo").value = asked; check(asked); }
