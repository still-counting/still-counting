// Reads the four daily series from the GitHub API. No dependencies, and no other host is contacted.
import { DAY_MS } from "./stats.mjs";

const REST = () => process.env.GITHUB_API_URL || "https://api.github.com";
const GRAPHQL = () => process.env.GITHUB_GRAPHQL_URL || "https://api.github.com/graphql";
const API_VERSION = "2026-03-10";
const MAX_PAGES = 150; // 15,000 items in 56 days
const MAX_WAIT_MS = 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `gone` means trying again will not help, so the card may go on without this data.
 *  Anything else fails the run, and the last good card stays. When unsure, it is not gone. */
class GitHubError extends Error {
  constructor(message, { status, limited = false, gone = false } = {}) {
    super(message);
    this.status = status;
    this.limited = limited;
    this.gone = gone;
  }
}

/** Checked up front, because fetch() would repeat a malformed token in its error message. */
export function cleanToken(token) {
  const clean = (token ?? "").trim();
  if (!clean) throw new Error("No token was given.");
  if (!/^[\x21-\x7e]+$/.test(clean)) throw new Error("The token contains spaces, line breaks or other characters that do not belong in it.");
  return clean;
}

/** How long GitHub asks us to wait, or null when the response is not about rate limits. */
function rateLimitWait(res, text) {
  const after = res.headers.get("retry-after");
  if (after !== null && (res.status === 403 || res.status === 429)) return Number(after) * 1000 || 0;
  if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
    return Math.max(0, Number(res.headers.get("x-ratelimit-reset")) * 1000 - Date.now());
  }
  if (res.status === 429 || (res.status === 403 && /rate limit/i.test(text))) return MAX_WAIT_MS;
  return null;
}

export async function request(url, { token, method = "GET", body, retries = 3, wait = 1000 } = {}) {
  const what = `${method} ${new URL(url).pathname}`;
  for (let attempt = 0; ; attempt++) {
    let res, text;
    try {
      res = await fetch(url, {
        method,
        headers: {
          accept: "application/vnd.github+json",
          "user-agent": "still-counting",
          "x-github-api-version": API_VERSION,
          ...(token && { authorization: `Bearer ${token}` }),
          ...(body && { "content-type": "application/json" }),
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      text = await res.text();
      // 202 means GitHub is still preparing the answer.
      if (res.ok && res.status !== 202) return text ? JSON.parse(text) : null;
    } catch (err) {
      if (attempt >= retries) throw new GitHubError(`${what} failed: ${err.message}`);
      await sleep(wait * 2 ** attempt);
      continue;
    }
    const limited = rateLimitWait(res, text);
    const retry = limited !== null || res.status >= 500 || res.status === 202;
    const delay = limited ?? wait * 2 ** attempt;
    if (retry && attempt < retries && delay <= MAX_WAIT_MS) {
      await sleep(delay);
      continue;
    }
    const reason = limited !== null ? "GitHub's rate limit was reached" : `GitHub answered ${res.status}: ${text.slice(0, 200)}`;
    throw new GitHubError(`${what}: ${reason}`, {
      status: res.status,
      limited: limited !== null,
      gone: limited === null && [403, 404, 410].includes(res.status),
    });
  }
}

const GONE = new Set(["NOT_FOUND", "FORBIDDEN", "INSUFFICIENT_SCOPES", "undefinedField"]);

async function graphql(query, variables, token) {
  const json = await request(GRAPHQL(), { token, method: "POST", body: { query, variables } });
  if (json.errors?.length) {
    throw new GitHubError(json.errors.map((e) => e.message).join("; "), {
      gone: json.errors.every((e) => GONE.has(e.type ?? e.extensions?.code)),
    });
  }
  return json.data;
}

/** Follows a connection's pages until `done(page)` says we have gone back far enough. */
async function collect(fetchPage, done) {
  const nodes = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const conn = await fetchPage(after);
    if (!conn) return nodes;
    nodes.push(...conn.nodes);
    if (!conn.pageInfo.hasNextPage || done(conn.nodes)) return nodes;
    after = conn.pageInfo.endCursor;
  }
  // A partial count would look like a real one, so refuse instead.
  throw new GitHubError(`more than ${(MAX_PAGES * 100).toLocaleString("en-US")} items in 56 days`, { gone: true });
}

const created = (field) => `query($o:String!,$n:String!,$after:String){repository(owner:$o,name:$n){
  items:${field}(first:100,after:$after,orderBy:{field:CREATED_AT,direction:DESC}){
    pageInfo{hasNextPage endCursor} nodes{createdAt}}}}`;

const COMMITS = `query($o:String!,$n:String!,$after:String){
  repository(owner:$o,name:$n){defaultBranchRef{target{... on Commit{
    history(first:100,after:$after){
      pageInfo{hasNextPage endCursor}
      nodes{committedDate authors(first:100){nodes{name email user{login}}}}}}}}}}`;

// Coding agents sign commits as co-authors through ordinary accounts, so "[bot]" alone misses them.
const AGENT_LOGINS = new Set(["claude", "codex", "copilot", "cursoragent"]);
const AGENT_EMAILS = new Set(["noreply@anthropic.com", "cursoragent@cursor.com", "codex@openai.com", "noreply@openai.com", "noreply@google.com"]);

// Anyone can put any name on a commit, so an account is judged by its login alone.
// Otherwise a co-author line naming "x[bot]" with someone's email would take them off the card.
const isMachine = ({ name, email, user }) => (user
  ? /(\[|[-_])bot\]?$/i.test(user.login) || AGENT_LOGINS.has(user.login.toLowerCase())
  : /\[bot\]$/i.test(name ?? "") || AGENT_EMAILS.has(email?.toLowerCase()));

/** The people behind a commit. The first author always counts. Co-authors need a GitHub account:
 *  without one they are usually the same person on another machine.
 *  `login` is null for people without an account; `who` may then be an email, so never publish it. */
export const peopleIn = (authors) => authors
  .filter((a, i) => !isMachine(a) && (i === 0 || a.user))
  .map((a) => ({ who: a.user?.login ?? (a.email || a.name || "unknown").toLowerCase(), login: a.user?.login ?? null }));

/** Checks the star history before trusting it: this endpoint is new and GitHub has changed star data before.
 *  A gap would look like days without stars, so every week since `from` (or the repo's start) must be there. */
export function readStarWeeks(weeks, { from, to }, createdAt) {
  const valid = Array.isArray(weeks) && weeks.every((w) =>
    Number.isInteger(w?.week) && (w.week * 1000) % DAY_MS === 0
    && Array.isArray(w.days) && w.days.length === 7 && w.days.every((n) => Number.isInteger(n) && n >= 0));
  if (!valid) throw new GitHubError("the star history came back in a format this version does not know", { gone: true });
  const start = (w) => w.week * 1000;
  const whole = weeks.length > 0
    && start(weeks[0]) + 7 * DAY_MS >= to
    && start(weeks.at(-1)) <= Math.max(from, createdAt)
    && weeks.every((w, i) => (i === 0 || start(weeks[i - 1]) - start(w) === 7 * DAY_MS)
      && w.total === w.days.reduce((a, b) => a + b, 0));
  if (!whole) throw new GitHubError("GitHub's star history is incomplete right now");
  return weeks.flatMap((w) => w.days.map((count, i) => ({ time: w.week * 1000 + i * DAY_MS, count })));
}

/** Each series is null when it cannot be read; `problems` says why. Anything that may pass throws instead. */
export async function fetchActivity(owner, name, win, rawToken) {
  const token = cleanToken(rawToken);
  const { from } = win;
  const vars = { o: owner, n: name };

  const { repository } = await graphql(
    "query($o:String!,$n:String!){repository(owner:$o,name:$n){nameWithOwner createdAt hasIssuesEnabled hasPullRequestsEnabled defaultBranchRef{name}}}", vars, token);

  const createdDates = (field) => async () => {
    const query = created(field);
    const nodes = await collect(
      async (after) => (await graphql(query, { ...vars, after }, token)).repository.items,
      (page) => Date.parse(page.at(-1).createdAt) < from);
    return nodes.map((node) => Date.parse(node.createdAt));
  };

  const sources = {
    stars: async () => readStarWeeks(
      await request(`${REST()}/repos/${owner}/${name}/stargazers/history`, { token }), win, Date.parse(repository.createdAt)),
    // A feature that is switched off has no number. Zero would be wrong.
    ...(repository.hasPullRequestsEnabled && { pulls: createdDates("pullRequests") }),
    ...(repository.hasIssuesEnabled && { issues: createdDates("issues") }),
    commits: async () => {
      // GitHub's own "since" filter stops at the first commit with an old date, so one wrong clock
      // hides everyone behind it. Read on until two pages in a row hold nothing from the window.
      let oldPages = 0;
      const nodes = await collect(
        async (after) => (await graphql(COMMITS, { ...vars, after }, token)).repository.defaultBranchRef?.target?.history,
        (page) => (oldPages = page.some((c) => Date.parse(c.committedDate) >= from) ? 0 : oldPages + 1) === 2);
      return nodes.map((c) => ({
        time: Date.parse(c.committedDate),
        people: peopleIn(c.authors.nodes),
        machines: c.authors.nodes.filter((a) => isMachine(a) && a.user).map((a) => a.user.login),
      }));
    },
  };

  const problems = {};
  const entries = await Promise.all(Object.entries(sources).map(async ([key, read]) => {
    try {
      return [key, await read()];
    } catch (err) {
      if (!err.gone) throw err;
      problems[key] = err.message;
      return [key, null];
    }
  }));
  if (Object.keys(problems).length === entries.length) throw new Error(`Nothing could be read. ${Object.values(problems)[0]}`);
  return { repo: repository.nameWithOwner, defaultBranch: repository.defaultBranchRef?.name ?? null, ...Object.fromEntries(entries), problems };
}
