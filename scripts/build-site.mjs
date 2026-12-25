// Puts the checker page and the modules it shares with the Action into dist/.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
rmSync(`${root}/dist`, { recursive: true, force: true });
mkdirSync(`${root}/dist/src`, { recursive: true });
for (const f of ["index.html", "checker.css", "checker.mjs"]) cpSync(`${root}/site/${f}`, `${root}/dist/${f}`);
for (const f of ["stats", "card", "github"]) cpSync(`${root}/src/${f}.mjs`, `${root}/dist/src/${f}.mjs`);
