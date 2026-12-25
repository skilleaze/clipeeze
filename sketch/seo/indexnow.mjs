// Tells Bing (and other IndexNow engines) which addresses changed. Google does not use IndexNow.
// Usage: node seo/indexnow.mjs https://sketcheaze.com/a https://sketcheaze.com/b   (or --all for every sitemap address)
import fs from "node:fs";
const KEY = fs.readdirSync(new URL("../public", import.meta.url)).find(f => /^[0-9a-f]{32}\.txt$/.test(f))?.slice(0, 32);
if (!KEY) { console.error("No IndexNow key file in public/"); process.exit(1); }
let urls = process.argv.slice(2).filter(u => u.startsWith("https://sketcheaze.com"));
if (process.argv.includes("--all")) {
  const maps = ["sitemap-pages.xml", "sitemap-guides.xml", "sitemap-cities.xml"];
  for (const m of maps) { const r = await fetch(`https://sketcheaze.com/${m}`); if (r.ok) urls.push(...[...(await r.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(x => x[1])); }
}
urls = [...new Set(urls)].slice(0, 10000);
if (!urls.length) { console.log("Nothing to send."); process.exit(0); }
const r = await fetch("https://api.indexnow.org/indexnow", { method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: "sketcheaze.com", key: KEY, keyLocation: `https://sketcheaze.com/${KEY}.txt`, urlList: urls }) });
console.log(`IndexNow: sent ${urls.length} addresses, status ${r.status}`);
if (r.status >= 300) { console.log(await r.text()); process.exit(1); }
