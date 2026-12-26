// Checks before every publish (seo/AUTOPILOT.md section 9), run on the built dist folder: node seo/check.mjs
import fs from "node:fs"; import path from "node:path";
const D = new URL("../dist/", import.meta.url).pathname, bad = [];
const files = []; (function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (f !== "assets" && f !== "media" && f !== "fonts" && f !== "brand") walk(p) } else if (f.endsWith(".html") && !/^google[0-9a-f]+\.html$/.test(f)) files.push(p) } })(D); // Search Console verification files are not pages
const url = f => { const r = "/" + path.relative(D, f).replace(/\.html$/, ""); return r === "/index" ? "/" : r };
const known = new Set(files.map(url));
const titles = new Map(), descs = new Map();
for (const f of files) {
  const s = fs.readFileSync(f, "utf8"), u = url(f);
  const t = (s.match(/<title>([^<]*)<\/title>/) || [])[1], d = (s.match(/name="description" content="([^"]*)"/) || [])[1], h1 = (s.match(/<h1[\s>]/g) || []).length;
  if (!t) bad.push(`${u}: no title`); else { if (titles.has(t)) bad.push(`${u}: same title as ${titles.get(t)}`); titles.set(t, u) }
  if (/^\/(terms|privacy|refunds)$/.test(u)) continue;
  if (!d) bad.push(`${u}: no description`); else { if (descs.has(d)) bad.push(`${u}: same description as ${descs.get(d)}`); descs.set(d, u) }
  if (h1 !== 1) bad.push(`${u}: ${h1} h1 tags`);
  if (!/rel="canonical"/.test(s)) bad.push(`${u}: no canonical`);
  const text = s.replace(/<script[\s\S]*?<\/script>/g, "");
  if (/\{c\}|\{city\}|\{l\}|undefined|NaN/.test(text)) bad.push(`${u}: placeholder or undefined in text`);
  for (const [, href] of text.matchAll(/href="(\/[^"#?]*)"/g)) {
    const h = href.replace(/\/+$/, "") || "/";
    if (known.has(h) || fs.existsSync(path.join(D, h)) || /\.(css|svg|png|ico|txt|xml|webmanifest)$/.test(h)) continue;
    bad.push(`${u}: broken link ${href}`);
  }
}
const uniq = [...new Set(bad)];
console.log(`${files.length} pages checked, ${uniq.length} problems`);
uniq.slice(0, 60).forEach(x => console.log(" - " + x));
process.exit(uniq.length ? 1 : 0);
