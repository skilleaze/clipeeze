// City and service pages. Address: /city/keyword. The keyword is the page name, title and heading.
// Run: node seo/build.mjs     Data: brand.mjs, services.mjs, cities.mjs. Nothing else needs editing.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as BRAND from "./brand.mjs";
import { SERVICES } from "./services.mjs";
import * as PLACES from "./cities.mjs";
const { CITIES, COUNTRY, SECTOR, LIVE_BATCH } = PLACES;

const B = BRAND.B, CONTACT = BRAND.CONTACT, READY = !(B.home || B.needContact) || !!CONTACT; // new sites stay hidden from Google until a contact email is added
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "..");
const OUT = path.join(ROOT, process.argv[2] || B.out), SITE = B.site, FOLDER = B.mode === "folder";
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const hash = (s) => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const pick = (seed, a) => a[hash(seed) % a.length];
const U = (p) => (FOLDER ? p + "/" : p);
const list = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
const trim = (s, n) => { if (s.length <= n) return s; const c = s.slice(0, n + 1), i = c.lastIndexOf(". "); return i > 55 ? c.slice(0, i + 1) : c.slice(0, c.lastIndexOf(" ")).replace(/[,;:]$/, "") + "."; };
// Cities open in waves of 8, home cities first. WAVE is set in cities.mjs.
const FIRST = PLACES.FIRST || [], rank = (c) => { const i = FIRST.indexOf(c.slug); return i < 0 ? FIRST.length : i; };
const live = CITIES.filter((c) => c.batch <= LIVE_BATCH && (!B.countries || B.countries.includes(c.country))).map((c, i) => [c, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]).slice(0, 8 * (PLACES.WAVE || 99));
const by = Object.fromEntries(SERVICES.map((s) => [s.slug, s]));

/* checks before anything is written */
if (new Set(CITIES.map((c) => c.slug)).size !== CITIES.length) throw new Error("Two cities share an address");
if (new Set(SERVICES.map((s) => s.slug)).size !== SERVICES.length) throw new Error("Two services share an address");
for (const c of live) {
  if (!c.note || !c.sectors || c.sectors.length < 3) throw new Error("Write a note and at least 3 sectors for this city first: " + c.slug);
  for (const s of c.sectors) if (!B.sectors[s]) throw new Error("Unknown sector " + s + " in " + c.slug);
  if (!COUNTRY[c.country]) throw new Error("Add " + c.country + " to COUNTRY first");
}

const inCity = (s, c) => `${s.name} ${s.prep || "in"} ${c.name}`;
const links = (xs, cls = "") => `<ul class="cp-links ${cls}">${xs.map(([n, u]) => `<li><a href="${U(u)}">${esc(n)}</a></li>`).join("")}</ul>`;
const faqs = (f) => `<section class="cp-sec"><div class="cp-w cp-narrow"><h2>Questions people ask</h2>${f.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}</div></section>`;
const faqLd = (f) => ({ "@type": "FAQPage", mainEntity: f.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) });
const cards = (xs) => `<div class="cp-cards">${xs.map(([a, b, u]) => `<div class="cp-card"><h3>${u ? `<a href="${esc(u)}">${esc(a)}</a>` : esc(a)}</h3><p>${esc(b)}</p></div>`).join("")}</div>`;
const nearby = (c, n) => [...live.filter((x) => x !== c && x.near && x.near === c.near), ...live.filter((x) => x !== c && x.country === c.country && x.near !== c.near), ...live.filter((x) => x.country !== c.country)].slice(0, n);

function page({ url, title, desc, h1, lead, eyebrow, trail, body, ld, open, answer }) {
  const abs = SITE + (url === "/" ? "/" : U(url));
  const graph = [{ "@type": "WebPage", "@id": abs + "#webpage", url: abs, name: title, description: desc, inLanguage: "en", publisher: { "@type": "Organization", "@id": SITE + "/#organization", name: B.name, url: SITE + "/" } },
    { "@type": "BreadcrumbList", itemListElement: trail.map(([n, u], i) => ({ "@type": "ListItem", position: i + 1, name: n, item: SITE + (u === "/" ? "/" : U(u)) })) }, ...(ld || [])];
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${abs}">
<meta name="robots" content="${READY || open ? "index, follow, max-image-preview:large" : "noindex"}">
<meta name="theme-color" content="${B.theme}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(B.name)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${abs}">
${B.og ? `<meta property="og:image" content="${SITE}${B.og}">\n<meta name="twitter:card" content="summary_large_image">` : ""}
${B.icons}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${esc(B.fonts)}">
<link rel="stylesheet" href="/city-pages.css">
<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c")}</script>
</head>
<body>
<header class="cp-head"><div class="cp-w"><a class="cp-logo" href="/" aria-label="${esc(B.name)} home">${B.logo}</a><nav aria-label="Main">${B.nav.map(([n, u]) => `<a href="${u}">${esc(n)}</a>`).join("")}<a href="${U("/locations")}">Locations</a></nav><a class="cp-btn cp-small" href="${esc(B.cta[1])}">${esc(B.cta[0])}</a></div></header>
<main>
<section class="cp-hero"><div class="cp-w"><p class="cp-crumbs">${trail.map(([n, u], i) => (i === trail.length - 1 ? esc(n) : `<a href="${u === "/" ? "/" : U(u)}">${esc(n)}</a>`)).join(" / ")}</p><p class="cp-eye">${esc(eyebrow)}</p><h1>${esc(h1)}</h1><p class="cp-lead">${esc(lead)}</p><div class="cp-acts"><a class="cp-btn" href="${esc(B.cta[1])}">${esc(B.cta[0])}</a>${B.cta2 ? `<a class="cp-btn cp-ghost" href="${esc(B.cta2[1])}">${esc(B.cta2[0])}</a>` : ""}</div>${B.trust ? `<p class="cp-trust">${esc(B.trust)}</p>` : ""}</div></section>${answer ? `\n<section class="cp-sec cp-answer-sec"><div class="cp-w"><p class="cp-answer">${esc(answer)}</p></div></section>` : ""}
${body}
<section class="cp-cta"><div class="cp-w"><h2>${esc(B.end[0])}</h2><p>${esc(B.end[1])}</p><a class="cp-btn" href="${esc(B.cta[1])}">${esc(B.cta[0])}</a></div></section>
</main>
<footer class="cp-foot"><div class="cp-w"><p>${esc(B.foot)}</p>${B.note ? `<p class="cp-note">${esc(B.note)}</p>` : ""}<p><a href="/">Home</a> ${B.home || B.needContact ? `<a href="${U("/guides")}">Guides</a> ` : ""}<a href="${U("/locations")}">Locations</a>${B.footLinks.map(([n, u]) => ` <a href="${u}">${esc(n)}</a>`).join("")}</p></div></footer>
</body>
</html>
`;
}
const localQ = (s, c) => { const k = COUNTRY[c.country]; return [B.local(s, c), [`Which languages can I use in ${c.name}?`, B.lang(c, list(c.lang))], [`What about working days in ${c.country === "UAE" ? "the UAE" : c.country}?`, `${k.week} ${B.time}`]]; };
const localText = (c, seed, sv) => { const s = c.sectors.map((x) => SECTOR[x]), more = c.more && (!c.moreOn || (sv && c.moreOn.includes(sv.slug))) ? " " + c.more : ""; return `<p>${esc(c.note + more)}</p><p>${esc(pick(seed, [`Much of the work in ${c.name} comes from ${list(s)}.`, ...(/known for/.test(c.note) ? [] : [`${c.name} is known for ${list(s)}.`]), `${list(s).replace(/^./, (x) => x.toUpperCase())} shape the working day in ${c.name}.`]))} ${esc(B.cityLine(c))}</p>`; };
const uses = (c) => c.sectors.map((x) => [SECTOR[x].replace(/^./, (y) => y.toUpperCase()), B.sectors[x].replace(/\{city\}/g, c.name)]);

function servicePage(s, c) {
  const url = `/${c.slug}/${s.slug}`, h1 = inCity(s, c), f = [...s.faqs, ...localQ(s, c)], i = SERVICES.indexOf(s);
  const rel = [1, 2, 3, 4].map((n) => SERVICES[(i + n) % SERVICES.length]).filter((r) => r !== s);
  return page({ url, title: `${h1} | ${B.name}`, desc: trim(`${h1}. ${s.lead} ${B.descEnd}`, 158), h1, lead: s.lead, answer: s.answer, eyebrow: `${c.name}, ${c.country}`, trail: [["Home", "/"], [c.name, "/" + c.slug], [s.name, url]],
    body: `<section class="cp-sec"><div class="cp-w cp-two"><h2>${esc(pick(url, B.whatHeads))}</h2><div><p>${esc(s.what)}</p></div></div></section>
<section class="cp-sec cp-alt"><div class="cp-w cp-two"><h2>${esc(s.name)} for ${esc(c.name)}</h2><div>${localText(c, url, s)}</div></div></section>
<section class="cp-sec"><div class="cp-w"><h2>What you get</h2>${cards(s.get)}</div></section>
<section class="cp-sec cp-alt"><div class="cp-w"><h2>${esc(B.useHead.replace("{city}", c.name))}</h2>${cards(uses(c))}</div></section>
${faqs(f)}
<section class="cp-sec cp-alt"><div class="cp-w cp-two"><div><h2>More in ${esc(c.name)}</h2>${links([...rel.map((r) => [inCity(r, c), `/${c.slug}/${r.slug}`]), [`Everything in ${c.name}`, "/" + c.slug]])}</div><div><h2>Other places</h2>${links([...nearby(c, 6).map((n) => [inCity(s, n), `/${n.slug}/${s.slug}`]), [`${s.name}, all cities`, `/services/${s.slug}`]])}</div></div></section>`,
    ld: [{ "@type": B.ldType || "Service", name: h1, ...(B.ldType ? { applicationCategory: B.ldCat, operatingSystem: "Web" } : { serviceType: s.name, areaServed: { "@type": "City", name: c.name } }), description: s.answer || s.lead, url: SITE + U(url), provider: { "@id": SITE + "/#organization" } }, faqLd(f)] });
}
function cityPage(c) {
  const url = "/" + c.slug, h1 = B.cityH1(c), f = localQ(SERVICES[0], c);
  return page({ url, title: `${h1} | ${B.name}`, desc: trim(`${h1}. ${B.cityLead(c)} ${B.descEnd}`, 158), h1, lead: B.cityLead(c), eyebrow: c.country, trail: [["Home", "/"], ["Locations", "/locations"], [c.name, url]],
    body: `<section class="cp-sec"><div class="cp-w cp-two"><h2>${esc(B.name)} in ${esc(c.name)}</h2><div>${localText(c, url)}</div></div></section>
<section class="cp-sec cp-alt"><div class="cp-w"><h2>Choose what you need</h2>${links(SERVICES.map((s) => [inCity(s, c), `/${c.slug}/${s.slug}`]), "cp-cols")}</div></section>
<section class="cp-sec"><div class="cp-w"><h2>${esc(B.useHead.replace("{city}", c.name))}</h2>${cards(uses(c))}</div></section>
${faqs(f)}
<section class="cp-sec cp-alt"><div class="cp-w"><h2>Nearby and beyond</h2>${links([...nearby(c, 8).map((n) => [B.cityH1(n), "/" + n.slug]), ["All locations", "/locations"]], "cp-cols")}</div></section>`, ld: [faqLd(f)] });
}
const groups = () => [...new Set(live.map((c) => c.country))].map((n) => [n, live.filter((c) => c.country === n)]);
// App page data on /services/ pages, added at most 10 pages a day (AUTOPILOT.md section 5). Remaining: floor-plan-to-3d, ai-architecture-software, 3d-walkthrough; when all are in, drop this list.
const HUB_APP_LD = new Set(["pdf-to-dwg", "floor-plan-maker", "sketch-to-3d", "ai-floor-plan-generator", "ai-rendering", "house-design-software", "ai-interior-design", "photo-to-3d-model", "sketchup-alternative"]);
function hub(s) {
  const url = `/services/${s.slug}`;
  return page({ url, title: `${s.name} | ${B.name}`, desc: trim(`${s.lead} ${s.what}`, 158), h1: s.name, lead: s.lead, answer: s.answer, eyebrow: B.name, trail: [["Home", "/"], ["Locations", "/locations"], [s.name, url]],
    body: `<section class="cp-sec"><div class="cp-w cp-two"><h2>${esc(pick(url, B.whatHeads))}</h2><div><p>${esc(s.what)}</p></div></div></section><section class="cp-sec cp-alt"><div class="cp-w"><h2>What you get</h2>${cards(s.get)}</div></section>${faqs([...s.faqs, ...(s.hubFaqs || [])])}<section class="cp-sec cp-alt"><div class="cp-w"><h2>Choose your city</h2>${groups().map(([n, cs]) => `<h3>${esc(n)}</h3>${links(cs.map((c) => [inCity(s, c), `/${c.slug}/${s.slug}`]), "cp-cols")}`).join("")}</div></section>`, ld: [...(B.ldType && HUB_APP_LD.has(s.slug) ? [{ "@type": B.ldType, name: s.name, applicationCategory: B.ldCat, operatingSystem: "Web", description: s.answer || s.lead, url: SITE + U(url), provider: { "@id": SITE + "/#organization" } }] : []), faqLd([...s.faqs, ...(s.hubFaqs || [])])] });
}
const locations = () => page({ url: "/locations", title: `Locations | ${B.name}`, desc: trim(`Cities and towns on the ${B.name} website. Choose yours to see everything available there. ${B.descEnd}`, 158), h1: "Locations", lead: "Choose your city to see everything available there.", eyebrow: B.name, trail: [["Home", "/"], ["Locations", "/locations"]],
  body: `<section class="cp-sec"><div class="cp-w">${groups().map(([n, cs]) => `<h2>${esc(n)}</h2>${links(cs.map((c) => [B.cityH1(c), "/" + c.slug]), "cp-cols")}`).join("")}</div></section><section class="cp-sec cp-alt"><div class="cp-w"><h2>By service</h2>${links(SERVICES.map((s) => [s.name, `/services/${s.slug}`]), "cp-cols")}</div></section>` });

const home = () => page({ url: "/", title: `${B.homeH1} | ${B.name}`, desc: trim(`${B.homeLead} ${B.trust || ""} ${B.descEnd}`, 158), h1: B.homeH1, lead: B.homeLead, eyebrow: B.name, trail: [["Home", "/"]],
  body: `<section class="cp-sec"><div class="cp-w"><h2>What we do</h2>${cards(SERVICES.map((s) => [s.name, s.lead])).replace(/<h3>(.*?)<\/h3>/g, (m, n) => `<h3><a href="${U("/services/" + SERVICES.find((s) => esc(s.name) === n).slug)}">${n}</a></h3>`)}</div></section>${faqs(SERVICES.slice(0, 4).map((s) => s.faqs[0]))}<section class="cp-sec cp-alt"><div class="cp-w"><h2>Where we work</h2>${links([...live.slice(0, 17).map((c) => [B.cityH1(c), "/" + c.slug]), ["All locations", "/locations"]], "cp-cols")}</div></section>`, ld: [] });
const contact = () => page({ url: "/contact", title: `Contact | ${B.name}`, desc: trim(`${B.end[1]} ${B.homeLead} ${B.descEnd}`, 158), h1: "Contact", lead: B.end[1], eyebrow: B.name, trail: [["Home", "/"], ["Contact", "/contact"]],
  body: `<section class="cp-sec"><div class="cp-w"><h2>${CONTACT ? "Write to us" : "Contact details are being added"}</h2><p>${CONTACT ? `<a href="mailto:${esc(CONTACT)}">${esc(CONTACT)}</a>` : "Please come back soon."}</p></div></section>`, ld: [] });

// Fixed pages with their own address, listed in sitemap.xml. Text is in brand.mjs under "pages".
const fixed = (x) => page({ url: x.url, title: x.title, desc: x.desc, h1: x.h1, lead: x.lead, eyebrow: B.name, trail: [["Home", "/"], [x.h1, x.url]], open: true,
  body: x.sections.map(([h, v], i) => `<section class="cp-sec${i % 2 ? " cp-alt" : ""}"><div class="cp-w"><h2>${esc(h)}</h2>${typeof v[0] === "string" ? v.map((t) => `<p>${esc(t)}</p>`).join("") : cards(v)}</div></section>`).join("") + (x.faqs ? faqs(x.faqs) : ""), ld: [...(x.faqs ? [faqLd(x.faqs)] : []), ...(x.ld || [])] });

/* write */
if (B.copyFrom) { // sites with no build step of their own: copy the site first, then add the pages
  const skip = new Set([".git", ".vercel", "node_modules", "seo", "api", B.out, "supabase", "README.md", "vercel.json", ".vercelignore", ".gitignore"]);
  fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
  for (const x of fs.readdirSync(ROOT)) if (!skip.has(x) && !/\.sql$/.test(x)) fs.cpSync(path.join(ROOT, x), path.join(OUT, x), { recursive: true });
}
fs.mkdirSync(OUT, { recursive: true });
if (fs.existsSync(path.join(HERE, "static"))) fs.cpSync(path.join(HERE, "static"), OUT, { recursive: true }); // guides and other fixed pages
const urls = [], mark = path.join(OUT, "city-pages.json"), mine = fs.existsSync(mark) ? new Set(JSON.parse(fs.readFileSync(mark, "utf8"))) : new Set();
for (const x of [...live.map((c) => c.slug), "services", "locations", ...(B.home ? ["contact"] : [])]) if (!mine.has("/" + x) && !(x === "services" && [...mine].some((m) => m.startsWith("/services/"))) && (fs.existsSync(path.join(OUT, x)) || fs.existsSync(path.join(OUT, x + ".html")))) throw new Error("The site already uses this address: /" + x);
const put = (url, html) => {
  const text = html.replace(/<script[\s\S]*?<\/script>/g, "");
  if (/undefined|\{city\}|\[object/.test(text)) throw new Error("Empty value on " + url);
  if (B.noDash && /[\u2013\u2014]/.test(text)) throw new Error("A long dash on " + url + ". This brand does not use them.");
  for (const w of B.neverName || []) if (text.toLowerCase().includes(w)) throw new Error(`"${w}" must not appear on this website: ` + url);
  const f = path.join(OUT, FOLDER ? url + "/index.html" : url + ".html"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, html); urls.push(url);
};
if (B.home) { put("/contact", contact()); fs.writeFileSync(path.join(OUT, "index.html"), home()); if (!CONTACT) console.log("NOT READY FOR THE PUBLIC: add CONTACT in seo/brand.mjs. Pages carry noindex until then."); }
put("/locations", locations());
for (const s of SERVICES) put(`/services/${s.slug}`, hub(s));
let n = 0;
for (const c of live) { put("/" + c.slug, cityPage(c)); for (const s of SERVICES) { put(`/${c.slug}/${s.slug}`, servicePage(s, c)); n++; } }
if (B.pages) {
  const before = urls.length; for (const x of B.pages) put(x.url, fixed(x)); const own = urls.splice(before);
  fs.writeFileSync(path.join(OUT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["/", ...own].map((u) => `<url><loc>${SITE}${u}</loc></url>`).join("\n")}\n</urlset>\n`);
}
if (!READY) console.log("City pages are hidden from Google: add CONTACT in seo/brand.mjs, and show the same email on the contact page.");
fs.copyFileSync(path.join(HERE, "city-pages.css"), path.join(OUT, "city-pages.css"));
fs.writeFileSync(mark, JSON.stringify(urls));
const day = new Date().toISOString().slice(0, 10);
fs.writeFileSync(path.join(OUT, "sitemap-cities.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${SITE}${U(u)}</loc><lastmod>${day}</lastmod></url>`).join("\n")}\n</urlset>\n`);
const rb = path.join(OUT, "robots.txt"), old = fs.existsSync(rb) ? fs.readFileSync(rb, "utf8") : "User-agent: *\nAllow: /\n";
if (!old.includes("sitemap-cities.xml")) fs.writeFileSync(rb, old.replace(/\s*$/, "\n") + (READY ? `Sitemap: ${SITE}/sitemap-cities.xml\n` : ""));
if (fs.existsSync(path.join(OUT, "sitemap-guides.xml")) && !fs.readFileSync(rb, "utf8").includes("sitemap-guides.xml")) fs.appendFileSync(rb, `Sitemap: ${SITE}/sitemap-guides.xml\n`);
if (B.pages && !fs.readFileSync(rb, "utf8").includes("/sitemap.xml")) fs.appendFileSync(rb, `Sitemap: ${SITE}/sitemap.xml\n`);
console.log(`Built ${n} service pages, ${live.length} cities, ${SERVICES.length} services, ${urls.length} pages in all.`);
