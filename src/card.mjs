// Draws the card. An SVG shown in a README cannot load fonts or run scripts, so this uses neither.
import { DAYS } from "./stats.mjs";
import { ICONS } from "./icons.mjs";

export const THEMES = {
  light: { surface: "#ffffff", border: "#d1d9e0", ink: "#1f2328", muted: "#59636e", bar: "#007a99", rest: "#dfe5ea", before: "#a4501f" },
  dark: { surface: "#0d1117", border: "#3d444d", ink: "#f0f6fc", muted: "#9198a1", bar: "#0c9fbd", rest: "#2a313a", before: "#dd8448" },
};

const W = 700, PAD = 24;
const COL = [PAD, 366], ROW = [66, 148];
const CHART = { x: 132, y: 16, h: 44, // starts below the label, so a long label never runs into it
  bar: 4, gap: 2, weekGap: 6 };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => n.toLocaleString("en-US");
const day = (ms) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const r1 = (n) => Math.round(n * 10) / 10;

export function change({ total, previousTotal }) {
  if (total === previousTotal) return total === 0 ? "none before" : "same as before";
  return `${total > previousTotal ? "up" : "down"} from ${num(previousTotal)}`;
}

function chart({ daily, previousDaily }, x, y, t) {
  const weeks = DAYS / 7;
  const weekWidth = 7 * CHART.bar + 6 * CHART.gap;
  const averages = Array.from({ length: weeks }, (_, w) =>
    previousDaily.slice(w * 7, w * 7 + 7).reduce((a, b) => a + b, 0) / 7);
  // The scale never tops out below 4, so one lone star does not look like a surge.
  const max = Math.max(4, ...daily, ...averages);
  const base = y + CHART.h;
  let out = "";
  for (let w = 0; w < weeks; w++) {
    const wx = x + w * (weekWidth + CHART.weekGap);
    for (let d = 0; d < 7; d++) {
      const value = daily[w * 7 + d];
      const bx = wx + d * (CHART.bar + CHART.gap);
      // A zero day keeps a faint stub, so an empty day never looks like missing data.
      const h = value === 0 ? 1.5 : Math.max(3, r1((value / max) * CHART.h));
      out += `<rect x="${bx}" y="${r1(base - h)}" width="${CHART.bar}" height="${h}" rx="${value ? 1 : 0}" fill="${value ? t.bar : t.rest}"/>`;
    }
    if (averages[w] === 0) continue;
    const ay = r1(base - (averages[w] / max) * CHART.h);
    out += `<path d="M${wx} ${ay}h${weekWidth}" stroke="${t.surface}" stroke-width="4"/>`
      + `<path d="M${wx} ${ay}h${weekWidth}" stroke="${t.before}" stroke-width="1.5"/>`;
  }
  return out;
}

export function renderCard(data, theme = "light") {
  const t = THEMES[theme];
  const name = data.repo.length > 52 ? `${data.repo.slice(0, 51)}…` : data.repo;
  const range = `${day(data.from)} – ${day(data.to)}`;
  const summary = data.metrics.map((m) => `${m.label}: ${num(m.total)}, ${change(m)}`).join(". ");

  const cells = data.metrics.map((m, i) => {
    const x = COL[i % 2], y = ROW[i >> 1];
    return `<path transform="translate(${x} ${y - 2}) scale(.875)" d="${ICONS[m.key]}" fill="${t.muted}"/>`
      + `<text x="${x + 20}" y="${y + 10}" class="label">${esc(m.label)}</text>`
      + `<text x="${x}" y="${y + 42}" class="value">${num(m.total)}</text>`
      + `<text x="${x}" y="${y + 60}" class="small">${change(m)}</text>`
      + chart(m, x + CHART.x, y + CHART.y, t);
  }).join("\n");

  const H = 98 + Math.ceil(data.metrics.length / 2) * 82;
  const ky = H - 21;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t d">
<title id="t">${esc(data.repo)}, last 28 days (${range})</title>
<desc id="d">${esc(summary)}. Compared with the 28 days before.</desc>
<style>
text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif;fill:${t.ink}}
.repo{font-size:15px;font-weight:600}.label{font-size:13px}.value{font-size:29px;font-weight:600}
.small{font-size:12px;fill:${t.muted}}
</style>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="6" fill="${t.surface}" stroke="${t.border}"/>
<text x="${PAD}" y="36" class="repo">${esc(name)}</text>
<text x="${W - PAD}" y="36" class="small" text-anchor="end">Last 28 days, ${range}</text>
${cells}
<rect x="${PAD}" y="${ky - 10}" width="4" height="10" rx="1" fill="${t.bar}"/>
<text x="${PAD + 10}" y="${ky}" class="small">Each day</text>
<path d="M${PAD + 74} ${ky - 4}h18" stroke="${t.before}" stroke-width="1.5"/>
<text x="${PAD + 98}" y="${ky}" class="small">Daily average, 28 days earlier</text>
</svg>
`;
}
