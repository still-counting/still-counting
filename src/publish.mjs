// Puts the files on their own branch as a single commit with no parent. The branch is replaced on
// every run, so daily updates never add to the project's history or touch its default branch.
import { cleanToken, request } from "./github.mjs";

function explain(err, branch) {
  if (err.limited) return err;
  if (err.status === 403 && /not accessible/i.test(err.message)) {
    return new Error('The workflow may not write to this repo. Add "permissions: contents: write" to the workflow file. If it is already there, an organization setting is limiting it.');
  }
  if ((err.status === 422 || err.status === 409 || err.status === 403) && /rule|protected|signed|signature/i.test(err.message)) {
    return new Error(`A branch rule blocked the "${branch}" branch. In Settings > Rules, exclude "${branch}" from rules that cover all branches. GitHub said: ${err.message}`);
  }
  return err;
}

export async function publish({ repo, branch, defaultBranch, files, token: rawToken, message, api = process.env.GITHUB_API_URL || "https://api.github.com" }) {
  if (!/^[A-Za-z0-9][\w-]*(\/[\w-]+)*$/.test(branch)) throw new Error(`"${branch}" cannot be used as a branch name here. Use letters, numbers, "-", "_" and "/".`);
  if (branch === defaultBranch) throw new Error(`"${branch}" is this repo's main branch. Choose another name with the "branch" input.`);
  const token = cleanToken(rawToken);
  const base = `${api}/repos/${repo}/git`;
  const call = (path, body, method = "POST") => request(`${base}/${path}`, { token, method, body });

  let current = null;
  try {
    current = await request(`${base}/ref/heads/${branch}`, { token });
  } catch (err) {
    if (err.status !== 404) throw err;
  }

  if (current) {
    const commit = await request(`${base}/commits/${current.object.sha}`, { token });
    const { tree } = await request(`${base}/trees/${commit.tree.sha}`, { token });
    // Only ever replace a branch this tool made. Anything else could be someone's work.
    if (!commit.message.startsWith("still-counting:") || commit.parents.length > 0 || tree.some((f) => !(f.path in files))) {
      throw new Error(`Branch "${branch}" exists and was not created by still-counting. Choose another name with the "branch" input.`);
    }
  }

  try {
    const tree = await call("trees", {
      tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content })),
    });
    const commit = await call("commits", { message: `still-counting: ${message}`, tree: tree.sha, parents: [] });
    if (current) await call(`refs/heads/${branch}`, { sha: commit.sha, force: true }, "PATCH");
    else await call("refs", { ref: `refs/heads/${branch}`, sha: commit.sha });
    return commit.sha;
  } catch (err) {
    throw explain(err, branch);
  }
}
