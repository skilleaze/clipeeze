// Checks every built SEO page before publishing: one title, H1, description and canonical each,
// all unique; no empty or placeholder text; every internal link points to a page that exists.
// Run after the build: node seo/check.mjs   (exit code 1 = do not publish)
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
const dist = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "dist");
const files = [];
const walk = d => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) { if (f !== "assets" && f !== "brand" && f !== "showcase") walk(p); } else if (f.endsWith(".html") && !/^google[0-9a-f]+\.html$/.test(f)) files.push(p); } }; // Search Console verification files are not pages
walk(dist);
const known = new Set(JSON.parse(readFileSync(path.join(dist, "city-pages.json"), "utf8")));
const route = f => "/" + path.relative(dist, f).replace(/\\/g, "/").replace(/\.html$/, "").replace(/^index$/, "");
const exists = href => {
  const p = href.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  if (p === "/" || p === "/pricing" || p === "/brand") return true;
  if (known.has(p)) return true;
  return existsSync(path.join(dist, p)) || existsSync(path.join(dist, p + ".html")) || existsSync(path.join(dist, p, "index.html"));
};
const seen = { title: new Map(), description: new Map(), canonical: new Map() };
const errors = [];
let pages = 0;
for (const f of files) {
  const r = route(f), h = readFileSync(f, "utf8");
  if (["/design-frame", "/brand/index"].includes(r)) continue;
  pages++;
  const one = (re, name) => { const m = [...h.matchAll(re)]; if (m.length !== 1) errors.push(`${r}: ${m.length} ${name}`); return m[0]?.[1]?.trim(); };
  const t = one(/<title>([^<]*)<\/title>/g, "titles");
  const d = one(/<meta name="description" content="([^"]*)"/g, "descriptions");
  const c = one(/<link rel="canonical" href="([^"]*)"/g, "canonicals");
  if (r !== "") one(/<h1[^>]*>([\s\S]*?)<\/h1>/g, "h1");
  for (const [k, v] of [["title", t], ["description", d], ["canonical", c]]) { if (!v) continue; if (seen[k].has(v)) errors.push(`${r}: same ${k} as ${seen[k].get(v)}`); else seen[k].set(v, r); }
  if (/\{c\}|\{city\}|\{l\}|undefined|NaN|\[object Object\]/.test(h.replace(/<script[\s\S]*?<\/script>/g, ""))) errors.push(`${r}: placeholder or undefined text`);
  for (const m of h.matchAll(/href="(\/[^"]*)"/g)) { const href = m[1]; if (/\.(css|svg|png|ico|xml|txt|json|webmanifest)(\?|$)/.test(href)) continue; if (!exists(href)) errors.push(`${r}: broken link ${href}`); }
  for (const m of h.matchAll(/<img [^>]*>/g)) if (!/alt="/.test(m[0])) errors.push(`${r}: image without alt`);
}
const uniq = [...new Set(errors)];
if (uniq.length) { console.error(`SEO check failed (${uniq.length}):\n` + uniq.slice(0, 60).join("\n")); process.exit(1); }
console.log(`SEO check passed: ${pages} pages, unique titles, descriptions and canonicals, no broken internal links.`);
