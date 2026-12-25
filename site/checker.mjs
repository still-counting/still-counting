import { windowFor, summarize, DAY_MS, DAYS } from "./src/stats.mjs";
import { readStarWeeks } from "./src/github.mjs";
import { renderCard, change } from "./src/card.mjs";
import { Stage } from "./stage.mjs";
import { icon } from "./icons.mjs";

// Set to the published repo (owner/name) when there is a release. Until then no setup is offered.
const RELEASED = null;
const HOME = "https://github.com/still-counting/still-counting";
const MAX_PAGES = 10; // GitHub lists at most 1,000 items this way
const EXAMPLES = ["withastro/astro", "sveltejs/svelte", "gofiber/fiber", "denoland/deno"];
const WORDS = {
  pulls: { tab: "Pull requests", one: "pull request", many: "pull requests", verb: "opened", path: "pulls", type: "pr", icon: "git-pull-request" },
  issues: { tab: "Issues", one: "issue", many: "issues", verb: "opened", path: "issues", type: "issue", icon: "issue-opened" },
  stars: { tab: "Stars", one: "star", many: "stars", verb: "given", icon: "star" },
};

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const num = (n) => n.toLocaleString("en-US");
const day = (ms) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

class Problem extends Error {
  constructor(message, suggestions = []) {
    super(message);
    this.suggestions = suggestions;
  }
}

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

const stage = new Stage($("stage"));
let shown = null; // the repo on the page: { data, items }
let metric = "pulls";

/** One place to read a repo from, whether it was counted by the daily example run or just now. */
async function example(repo) {
  const res = await fetch(`examples/${repo.replace("/", "--")}.json`);
  if (!res.ok) throw new Problem("This example could not be loaded. Reload the page and try again.");
  return res.json();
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
      (item.pull_request ? pulls : issues).push([time, item.number, item.title]);
    }
    if (!list || list.length < 100) return { pulls, issues };
  }
  return null;
}

function stars(weeks, win, createdAt) {
  try {
    return readStarWeeks(weeks, win, createdAt);
  } catch {
    return null; // the page goes on without stars
  }
}

async function live(info, progress) {
  const repo = info.full_name;
  const win = windowFor();
  const [weeks, opened] = await Promise.all([api(`repos/${repo}/stargazers/history`), openedSince(repo, win.from, progress)]);
  const times = (list) => list?.map(([time]) => time) ?? null;
  const data = summarize({
    repo, defaultBranch: null, commits: null, problems: {},
    stars: stars(weeks, win, Date.parse(info.created_at)), pulls: times(opened?.pulls), issues: times(opened?.issues),
  }, win);
  if (!data.metrics.length) throw new Problem("This repo is too busy to count here. The Action can read far more, because it runs signed in.");
  return { data, items: opened ?? {}, note: opened
    ? "This preview leaves out contributors, which the real card also counts."
    : "Pull requests and issues are left out, because there are too many to read here. The Action can read far more, because it runs signed in." };
}

const current = () => shown.data.metrics.find((m) => m.key === metric);

function chooseMetric(key, apart = stage.apart) {
  metric = key;
  const m = current();
  const from = shown.data.from;
  shown.byDay = Array.from({ length: DAYS }, () => []);
  for (const item of shown.items[key] ?? []) shown.byDay[Math.floor((item[0] - from) / DAY_MS)]?.push(item);
  for (const list of shown.byDay) list.sort((a, b) => a[0] - b[0]);
  const averages = [0, 1, 2, 3].map((w) => m.previousDaily.slice(w * 7, w * 7 + 7).reduce((a, b) => a + b, 0) / 7);
  stage.show({ daily: m.daily, averages }, { apart });
  labelToggle();
  readout();
}

function labelToggle() {
  $("days").classList.toggle("together", !stage.apart);
  $("toggle").textContent = stage.apart ? "Put it together" : "Take it apart";
}

/** Says what is selected, and links to the same count on GitHub. */
function readout() {
  const m = current(), word = WORDS[metric], { repo, from } = shown.data;
  const picked = stage.selection;
  const [a, b] = picked ?? [0, DAYS - 1];
  const count = m.daily.slice(a, b + 1).reduce((x, y) => x + y, 0);
  const [first, last] = [from + a * DAY_MS, from + b * DAY_MS];
  const what = `${num(count)} ${count === 1 ? word.one : word.many} ${word.verb}`;
  const when = a === b ? `on ${day(first)}` : picked ? `from ${day(first)} to ${day(last)}` : "in 28 days";
  $("count").textContent = `${what} ${when}`;
  // Repeated next to the marks, because the full answer can be below the edge of the screen.
  $("dates").textContent = picked ? `${num(count)} ${count === 1 ? word.one : word.many} ${when}` : `${day(from)} to ${day(shown.data.to)}`;
  $("versus").replaceChildren(...(picked ? [`${b - a + 1} of 28 days`] : [el("i"), `${change(m)}. The orange line is the daily average 28 days earlier.`]));
  if (stage.unit > 1) $("versus").append(` Each mark is ${stage.unit} ${word.many}, rounded.`);
  const query = `is:${word.type} created:${iso(first)}..${iso(last)}`;
  $("verify").replaceChildren(word.type
    ? el("a", { href: `https://github.com/${repo}/${word.path}?q=${encodeURIComponent(query)}`, target: "_blank", rel: "noopener" }, icon("link-external"), "Check this count on GitHub")
    : el("a", { href: `https://github.com/${repo}/stargazers`, target: "_blank", rel: "noopener" }, icon("link-external"), "See who starred it on GitHub"));

  const items = picked && word.type ? shown.byDay.slice(a, b + 1).flat() : [];
  $("hint").hidden = items.length > 0;
  $("list").hidden = !items.length;
  $("list").replaceChildren(...items.slice(0, 6).map(([, number, title]) => el("li", {},
    el("a", { href: link(number), target: "_blank", rel: "noopener" }, icon(word.icon), el("span", { textContent: `#${number}` }), title))));
  if (items.length > 6) $("list").append(el("li", {}, el("span", { textContent: `and ${num(items.length - 6)} more` })));

  $("stage").setAttribute("aria-valuenow", a + 1);
  $("stage").setAttribute("aria-valuetext", $("count").textContent);
}
const link = (number) => `https://github.com/${shown.data.repo}/${metric === "pulls" ? "pull" : "issues"}/${number}`;
const itemOf = (mark) => (mark && stage.unit === 1 ? shown.byDay[mark.day][mark.i] : null);

function layoutDays() {
  if (!shown) return;
  const { left } = stage.columns();
  $("days").replaceChildren(...[0, 7, 14, 21].map((d) => {
    const label = el("span", { textContent: day(shown.data.from + d * DAY_MS) });
    label.style.left = `${left(d)}px`;
    return label;
  }));
}
stage.onlayout = layoutDays;

function drawCard() {
  for (const theme of ["light", "dark"]) {
    const img = $(`card-${theme}`);
    if (img.src) URL.revokeObjectURL(img.src);
    img.src = URL.createObjectURL(new Blob([renderCard(shown.data, theme)], { type: "image/svg+xml" }));
    img.height = 98 + Math.ceil(shown.data.metrics.length / 2) * 82;
  }
  $("card-light").alt = `Card for ${shown.data.repo}. ${shown.data.metrics.map((m) => `${m.label}: ${num(m.total)}, ${change(m)}`).join(". ")}`;
  $("preview-note").textContent = shown.note ?? "";
  $("preview").hidden = false;
}

let later;
function present(source) {
  shown = source;
  const { data } = source;
  $("title").textContent = data.repo;
  const keys = Object.keys(WORDS).filter((k) => data.metrics.some((m) => m.key === k));
  $("metrics").replaceChildren($("metrics").firstElementChild, ...keys.map((key) => {
    const input = el("input", { type: "radio", name: "metric", value: key, onchange: () => { clearTimeout(later); chooseMetric(key, true); } });
    const total = data.metrics.find((m) => m.key === key).total;
    return el("label", {}, input, el("span", {}, icon(WORDS[key].icon), `${WORDS[key].tab} `, el("b", { textContent: num(total) })));
  }));
  // Start with the first kind that has something to show.
  const first = keys.find((k) => data.metrics.find((m) => m.key === k).total > 0) ?? keys[0];
  $("metrics").querySelector(`[value=${first}]`).checked = true;
  layoutDays();
  clearTimeout(later);
  chooseMetric(first, stage.calm.matches);
  // The number stands long enough to be read, then comes apart.
  if (!stage.calm.matches) later = setTimeout(() => { stage.go(true); labelToggle(); }, 2300);
  drawCard();
}

/** If the README has a Repobeats card, shows it next to GitHub's own count for the same 30 days. */
async function compare(repo, mine) {
  const hashes = findRepobeats(await api(`repos/${repo}/readme`, "application/vnd.github.raw+json"));
  if (!hashes.length) return;
  const since = iso(Date.now() - 30 * DAY_MS);
  const query = (type) => `repo:${repo} is:${type} created:>=${since}`;
  const [pulls, issues] = await Promise.all(["pr", "issue"].map((type) => api(`search/issues?per_page=1&q=${encodeURIComponent(query(type))}`)));
  if (mine !== run) return;
  $("cards").replaceChildren(...hashes.map((hash) =>
    el("img", { src: `https://repobeats.axiom.co/api/embed/${hash}.svg`, alt: `Current Repobeats card in the README of ${repo}`, width: 814, height: 318 })));
  const row = (label, count, path, type) => el("tr", {},
    el("th", { scope: "row", textContent: label }),
    el("td", { className: "count", textContent: num(count) }),
    el("td", {}, el("a", { href: `https://github.com/${repo}/${path}?q=${encodeURIComponent(query(type).replace(/^\S+ /, ""))}`, textContent: "Check on GitHub" })));
  $("counts").replaceChildren(
    row("Pull requests opened", pulls.total_count, "pulls", "pr"),
    row("Issues opened", issues.total_count, "issues", "issue"));
  $("compare").hidden = false;
}

/** The same owner's repos whose names differ only in small ways, such as missing hyphens. */
async function similar(wanted) {
  const plain = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const [owner, name] = wanted.split("/");
  const repos = await api(`users/${owner}/repos?per_page=100&sort=pushed`) ?? [];
  const near = (repo) => { const a = plain(repo.name), b = plain(name); return a === b || (b.length > 3 && (a.includes(b) || (a.length > 3 && b.includes(a)))); };
  return repos.filter(near).sort((a, b) => (plain(b.name) === plain(name)) - (plain(a.name) === plain(name))).slice(0, 2).map((repo) => repo.full_name);
}

let run = 0;
async function check(text) {
  const mine = ++run;
  const say = (message, problem = false, suggestions = []) => {
    if (mine !== run) return;
    $("status").replaceChildren(...(problem ? [icon("alert")] : []), ...(message ? [el("span", {}, message, ...suggestions.flatMap((repo, i) => [i ? " or " : " ", el("button", { type: "button", textContent: repo, onclick: () => { $("repo").value = repo; check(repo); } })]), suggestions.length ? "?" : "")] : []));
    $("repo").setAttribute("aria-invalid", problem);
  };
  const wanted = parseRepo(text);
  if (!wanted) return say("Enter a repo as owner/name, for example nodejs/node.", true);
  const sample = EXAMPLES.find((r) => r.toLowerCase() === wanted.toLowerCase());
  $("go").disabled = true;
  try {
    let source, info;
    if (sample) {
      say("");
      source = await example(sample);
    } else {
      say("Asking GitHub…");
      info = await api(`repos/${wanted}`);
      if (!info) {
        const near = await similar(wanted);
        throw near.length ? new Problem(`There is no public repo called ${wanted}. Did you mean`, near)
          : new Problem(`There is no public repo called ${wanted}. Check the spelling. Private repos cannot be counted here.`);
      }
      clearTimeout(later);
      stage.drain();
      source = await live(info, (page) => say(page > 1 ? `Reading more activity, page ${page}…` : "Reading pull requests and issues…"));
    }
    if (mine !== run) return;
    $("compare").hidden = true;
    for (const b of $("examples").querySelectorAll("button")) b.setAttribute("aria-pressed", b.textContent === source.data.repo.split("/")[1]);
    if (info || asked || !first) history.replaceState(null, "", `?repo=${source.data.repo}`);
    present(source);
    say("");
    if (info) await compare(info.full_name, mine);
  } catch (err) {
    if (mine !== run) return;
    if (!(err instanceof Problem)) console.error(err);
    say(err instanceof Problem ? err.message : "Something went wrong on this page. Reload it and try again.", true, err.suggestions);
    // Put back what was there, so the page is never left empty.
    if (shown && stage.marks.every((m) => m.leaving)) chooseMetric(metric, true);
  } finally {
    if (mine === run) $("go").disabled = false;
  }
}

$("form").addEventListener("submit", (event) => { event.preventDefault(); check($("repo").value); });
$("examples").append(...EXAMPLES.map((repo) => el("button", { type: "button", textContent: repo.split("/")[1], title: repo, onclick: () => { $("repo").value = ""; check(repo); } })));
$("toggle").addEventListener("click", () => {
  clearTimeout(later);
  stage.selection = stage.hover = null;
  $("tip").hidden = true;
  stage.go(!stage.apart);
  labelToggle();
  readout();
});
$("cut").addEventListener("input", (event) => $("wipe").style.setProperty("--cut", `${event.target.value}%`));
$("setup").append(RELEASED
  ? el("a", { href: `https://github.com/${RELEASED}#set-it-up`, textContent: "Add this card to your repo" })
  : el("p", {}, "Version 1.0.0 isn't out yet. ", el("a", { href: HOME }, icon("eye"), "Watch the repo"), " to hear when it is."));

$("github").prepend(icon("mark-github"));

// Pointing, dragging and keys on the marks.
const canvas = $("stage");
let drag = null;
const at = (event) => { const box = canvas.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };
const select = (a, b) => {
  stage.selection = a === null ? null : [Math.min(a, b), Math.max(a, b)];
  readout();
  stage.draw();
};
function point(event) {
  const [x, y] = at(event);
  const mark = stage.markAt(x, y);
  stage.hover = mark ? { mark, day: mark.day } : stage.apart ? { day: stage.dayAt(x) } : null;
  canvas.classList.toggle("on-mark", Boolean(itemOf(mark)));
  const tip = $("tip");
  const item = itemOf(mark), word = WORDS[metric];
  const d = stage.hover?.day;
  tip.hidden = !stage.hover;
  if (stage.hover) {
    const when = day(shown.data.from + d * DAY_MS), count = current().daily[d];
    tip.replaceChildren(icon(word.icon), item ? item[2] : `${num(count)} ${count === 1 ? word.one : word.many}`, el("small", { textContent: item ? `#${item[1]}, ${when}` : when }));
    const pad = parseFloat(getComputedStyle(canvas.parentElement).paddingLeft);
    const left = Math.min(Math.max(0, x - tip.offsetWidth / 2), stage.w - tip.offsetWidth) + pad;
    const above = (mark?.y ?? y) - tip.offsetHeight - 12;
    tip.style.transform = `translate(${left}px, ${above > -60 ? above : (mark ? mark.y + mark.h : y) + 14}px)`;
  }
  if (!stage.frame) stage.draw();
}
canvas.addEventListener("pointerdown", (event) => {
  if (!shown || event.button) return;
  const [x, y] = at(event);
  drag = { from: stage.dayAt(x), moved: false, mark: stage.markAt(x, y) };
  if (event.pointerType !== "touch") canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", (event) => {
  if (!shown || stage.marks[0]?.leaving) return;
  if (drag && stage.apart) {
    const to = stage.dayAt(at(event)[0]);
    if (to !== drag.from) drag.moved = true;
    if (drag.moved) {
      $("tip").hidden = true;
      stage.hover = null;
      return select(drag.from, to);
    }
  }
  if (event.pointerType !== "touch") point(event);
});
canvas.addEventListener("pointerup", (event) => {
  if (!drag) return;
  const { from, moved, mark } = drag;
  drag = null;
  if (moved) return;
  const item = itemOf(mark);
  if (item && event.pointerType !== "touch") window.open(link(item[1]), "_blank", "noopener");
  else if (stage.apart) stage.selection?.[0] === from && stage.selection[1] === from ? select(null) : select(from, from);
});
canvas.addEventListener("pointercancel", () => { drag = null; });
canvas.addEventListener("pointerleave", () => {
  if (drag) return;
  stage.hover = null;
  $("tip").hidden = true;
  if (!stage.frame) stage.draw();
});
let anchor = 0, cursor = null;
canvas.addEventListener("keydown", (event) => {
  if (!shown) return;
  const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
  if (event.key === "Escape") { cursor = null; return select(null); }
  if (!step && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  if (!stage.apart) { clearTimeout(later); stage.go(true); labelToggle(); }
  if (!stage.selection) cursor = null;
  const to = event.key === "Home" ? 0 : event.key === "End" ? DAYS - 1 : cursor === null ? (step > 0 ? 0 : DAYS - 1) : Math.min(DAYS - 1, Math.max(0, cursor + step));
  if (!event.shiftKey || cursor === null) anchor = to;
  cursor = to;
  select(anchor, cursor);
});

let first = true;
const asked = new URLSearchParams(location.search).get("repo");
if (asked) $("repo").value = asked;
await check(asked ?? EXAMPLES[0]);
if (!shown) await check(EXAMPLES[0]);
first = false;
