// Local preview: node src/cli.mjs owner/name [output folder]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "./build.mjs";

const [repo, out = "preview"] = process.argv.slice(2);
let token = process.env.GITHUB_TOKEN;
if (!token) {
  try { token = execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim(); } catch { /* reported below */ }
}
try {
  if (!token) throw new Error("Set GITHUB_TOKEN, or sign in with: gh auth login");
  const { data, files } = await build(repo, token);
  mkdirSync(out, { recursive: true });
  for (const [file, svg] of Object.entries(files)) writeFileSync(join(out, file), svg);
  for (const m of data.metrics) console.log(`${m.label.padEnd(22)}${String(m.total).padStart(7)}  (before: ${m.previousTotal})`);
  for (const m of data.missing) console.log(`${m.label} left off: ${m.reason}`);
  console.log(`Saved to ${out}`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
