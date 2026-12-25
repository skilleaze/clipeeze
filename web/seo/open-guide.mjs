// Opens one waiting guide. List: node SEODIR/open-guide.mjs     Open: node SEODIR/open-guide.mjs best-free-cv-maker
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const W = path.join(path.dirname(fileURLToPath(import.meta.url)), "guides-later"), C = JSON.parse(fs.readFileSync(path.join(W, "guides.json"), "utf8")), S = path.resolve(W, C.pages), slug = process.argv[2];
const waiting = (x) => C.cards[x] && fs.existsSync(path.join(W, x + ".page"));
if (!slug) { console.log(Object.keys(C.cards).filter(waiting).map((x) => x + (C.closed.includes(x) ? "   (wait: that company's website is not open)" : "")).join("\n")); process.exit(); }
if (!waiting(slug)) throw new Error("Not waiting: " + slug);
if (C.closed.includes(slug) && process.argv[3] !== "--site-is-open") throw new Error("That company's website is not open yet. When it is, add --site-is-open");
const file = (x) => path.join(S, C.folder ? x + "/index.html" : x + ".html");
const put = (f, end, add) => { const t = fs.readFileSync(f, "utf8"), i = t.lastIndexOf(end); if (i < 0) throw new Error("Cannot find the place in " + f); fs.writeFileSync(f, t.slice(0, i) + add + t.slice(i)); };
const day = new Date().toISOString().slice(0, 10), to = file("guides/" + slug);
put(file("guides"), "</div></div></section></main>", C.cards[slug]);
put(path.join(S, "sitemap-guides.xml"), "</urlset>", `<url><loc>${C.site}/guides/${slug}${C.slash}</loc><lastmod>${day}</lastmod></url>\n`);
fs.mkdirSync(path.dirname(to), { recursive: true });
fs.writeFileSync(to, fs.readFileSync(path.join(W, slug + ".page"), "utf8").replace(/"datePublished": "[^"]+"/, `"datePublished": "${day}"`)); fs.rmSync(path.join(W, slug + ".page"));
console.log("Opened /guides/" + slug + ". Now build if this site has a build, and check it.");
