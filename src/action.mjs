import { appendFileSync } from "node:fs";
import { build, snippet } from "./build.mjs";
import { publish } from "./publish.mjs";

try {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.INPUT_TOKEN;
  const branch = process.env.INPUT_BRANCH || "still-counting";
  const { data, files } = await build(repo, token);
  for (const { label, reason } of data.missing) console.log(`::warning::${label} left off the card: ${reason.replace(/\r?\n/g, " ")}`);
  const last = new Date(data.to).toISOString().slice(0, 10);
  await publish({ repo, branch, defaultBranch: data.defaultBranch, files, token, message: `28 days to ${last}` });
  console.log(`Published the card to the "${branch}" branch.`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `### Card published\n\nPaste this into your README:\n\n\`\`\`html\n${snippet(repo, branch)}\n\`\`\`\n`);
  }
} catch (err) {
  console.log(`::error::${err.message.replace(/\r?\n/g, " ")}`);
  process.exitCode = 1;
}
