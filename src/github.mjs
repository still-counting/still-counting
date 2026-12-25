// Reads the four daily series from the GitHub API. No dependencies, and no other host is contacted.
import { DAY_MS } from "./stats.mjs";

const REST = () => process.env.GITHUB_API_URL || "https://api.github.com";
const GRAPHQL = () => process.env.GITHUB_GRAPHQL_URL || "https://api.github.com/graphql";
const API_VERSION = "2026-03-10";
const MAX_PAGES = 150; // 15,000 items in 56 days
const MAX_WAIT_MS = 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `temporary` means trying again tomorrow should work, so the run fails and the last good card stays. */
class GitHubError extends Error {
  constructor(message, { status, temporary = false } = {}) {
    super(message);
    this.status = status;
    this.temporary = temporary;
  }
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
      if (res.ok) return text ? JSON.parse(text) : null;
    } catch (err) {
      if (attempt >= retries) throw new GitHubError(`${what} failed: ${err.message}`, { temporary: true });
      await sleep(wait * 2 ** attempt);
      continue;
    }
    const limited = rateLimitWait(res, text);
    const temporary = limited !== null || res.status >= 500;
    const delay = limited ?? wait * 2 ** attempt;
    if (temporary && attempt < retries && delay <= MAX_WAIT_MS) {
      await sleep(delay);
      continue;
    }
    const reason = limited !== null ? "GitHub's rate limit was reached" : `GitHub answered ${res.status}: ${text.slice(0, 200)}`;
    throw new GitHubError(`${what}: ${reason}`, { status: res.status, temporary });
  }
}

const PERMANENT = new Set(["NOT_FOUND", "FORBIDDEN", "INSUFFICIENT_SCOPES"]);

async function graphql(query, variables, token) {
  const json = await request(GRAPHQL(), { token, method: "POST", body: { query, variables } });
  if (json.errors?.length) {
    throw new GitHubError(json.errors.map((e) => e.message).join("; "), {
      temporary: !json.errors.every((e) => PERMANENT.has(e.type)),
    });
  }
  return json.data;
}

/** Follows a connection's pages until `done(node)` says we have gone back far enough. */
async function collect(fetchPage, done = () => false) {
  const nodes = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const conn = await fetchPage(after);
    if (!conn) return nodes;
    for (const node of conn.nodes) {
      if (done(node)) return nodes;
      nodes.push(node);
    }
    if (!conn.pageInfo.hasNextPage) return nodes;
    after = conn.pageInfo.endCursor;
  }
  // A partial count would look like a real one, so refuse instead.
  throw new GitHubError(`more than ${(MAX_PAGES * 100).toLocaleString("en-US")} items in 56 days`);
}

const created = (field) => `query($o:String!,$n:String!,$after:String){repository(owner:$o,name:$n){
  items:${field}(first:100,after:$after,orderBy:{field:CREATED_AT,direction:DESC}){
    pageInfo{hasNextPage endCursor} nodes{createdAt}}}}`;

const COMMITS = `query($o:String!,$n:String!,$after:String,$since:GitTimestamp!,$until:GitTimestamp!){
  repository(owner:$o,name:$n){defaultBranchRef{target{... on Commit{
    history(first:100,after:$after,since:$since,until:$until){
      pageInfo{hasNextPage endCursor}
      nodes{committedDate authors(first:50){nodes{name email user{login}}}}}}}}}}`;

// Coding agents sign commits as co-authors through ordinary accounts, so "[bot]" alone misses them.
const AGENT_LOGINS = new Set(["claude", "codex", "copilot", "cursoragent"]);
const AGENT_EMAILS = new Set(["noreply@anthropic.com", "cursoragent@cursor.com", "codex@openai.com", "noreply@openai.com", "noreply@google.com"]);

const isMachine = ({ name, email, user }) =>
  /(\[|[-_])bot\]?$/i.test(user?.login ?? "") || /\[bot\]$/i.test(name ?? "")
  || AGENT_LOGINS.has(user?.login?.toLowerCase()) || AGENT_EMAILS.has(email?.toLowerCase());

/** The people behind a commit. The first author always counts. Co-authors need a GitHub account:
 *  without one they are usually the same person on another machine.
 *  `login` is null for people without an account; `who` may then be an email, so never publish it. */
export const peopleIn = (authors) => authors
  .filter((a, i) => !isMachine(a) && (i === 0 || a.user))
  .map((a) => ({ who: a.user?.login ?? (a.email || a.name || "unknown").toLowerCase(), login: a.user?.login ?? null }));

/** Checks the star history before trusting it: this endpoint is new and GitHub has changed star data before. */
export function readStarWeeks(weeks) {
  const valid = Array.isArray(weeks) && weeks.every((w) =>
    Number.isInteger(w?.week) && (w.week * 1000) % DAY_MS === 0
    && Array.isArray(w.days) && w.days.length === 7 && w.days.every((n) => Number.isInteger(n) && n >= 0));
  if (!valid) throw new GitHubError("the star history came back in a format this version does not know");
  return weeks.flatMap((w) => w.days.map((count, i) => ({ time: w.week * 1000 + i * DAY_MS, count })));
}

/** Each series is null when it cannot be read; `problems` says why. Temporary trouble throws instead. */
export async function fetchActivity(owner, name, { from, to }, token) {
  const vars = { o: owner, n: name };
  const since = new Date(from).toISOString();
  const until = new Date(to - 1000).toISOString();

  const { repository } = await graphql(
    "query($o:String!,$n:String!){repository(owner:$o,name:$n){nameWithOwner defaultBranchRef{name}}}", vars, token);

  const createdDates = (field) => async () => {
    const query = created(field);
    const nodes = await collect(
      async (after) => (await graphql(query, { ...vars, after }, token)).repository.items,
      (node) => Date.parse(node.createdAt) < from);
    return nodes.map((node) => Date.parse(node.createdAt));
  };

  const sources = {
    stars: async () => readStarWeeks(await request(`${REST()}/repos/${owner}/${name}/stargazers/history`, { token })),
    pulls: createdDates("pullRequests"),
    issues: createdDates("issues"),
    commits: async () => {
      const nodes = await collect(async (after) =>
        (await graphql(COMMITS, { ...vars, after, since, until }, token)).repository.defaultBranchRef?.target?.history);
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
      if (err.temporary || !(err instanceof GitHubError)) throw err;
      problems[key] = err.message;
      return [key, null];
    }
  }));
  if (Object.keys(problems).length === entries.length) throw new Error(`Nothing could be read. ${Object.values(problems)[0]}`);
  return { repo: repository.nameWithOwner, defaultBranch: repository.defaultBranchRef?.name ?? null, ...Object.fromEntries(entries), problems };
}
