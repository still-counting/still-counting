import { fetchActivity } from "./github.mjs";
import { summarize, windowFor } from "./stats.mjs";
import { renderCard } from "./card.mjs";
import { renderProof } from "./proof.mjs";

export async function build(repo, token, now = Date.now()) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "")) throw new Error(`Expected owner/name, got "${repo ?? ""}".`);
  const [owner, name] = repo.split("/");
  const win = windowFor(now);
  const data = summarize(await fetchActivity(owner, name, win, token), win);
  return {
    data,
    files: {
      "card-light.svg": renderCard(data, "light"),
      "card-dark.svg": renderCard(data, "dark"),
      "README.md": renderProof(data),
    },
  };
}

export const snippet = (repo, branch) => {
  const url = (mode) => `https://raw.githubusercontent.com/${repo}/${branch}/card-${mode}.svg`;
  return `<a href="https://github.com/${repo}/tree/${branch}">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="${url("dark")}">
    <img alt="${repo} activity over the last 28 days. Select to check the numbers." src="${url("light")}">
  </picture>
</a>`;
};
