# Clipeazy SEO autopilot log

## Needs Muneez
- /brand page (public, in sitemap.xml) still says "Always show the price before generating, in plain dollars" and "Bring your own key and pay only what the model costs". Prices are now hidden, so AI tools may repeat a wrong claim. Reply with new wording, or say "yes, drop those two lines" and the autopilot will change them.
- Bing Webmaster Tools: not signed in. Open bing.com/webmasters, sign in with Google (muneezahmed.com@gmail.com), then "Import from Google Search Console". This creates a Bing account, so it waits for Muneez.
- Business listings: approve the list and text in seo/LISTINGS.md before anything is created.
- Social: Clipeazy has no social accounts in Posteeze or Metricool yet. Decide which accounts to create and connect, and approve seo/SOCIAL-WEEK-1.md.
- Runware needs a top up (at least 5 US dollars) or nothing in the studio generates, so no real examples can be made for /services pages.
- Answer the four questions in AUTOPILOT.md section 10.

- Prices: may the plan prices (19, 49, 99, 249 US dollars) be shown on /about and llms.txt? The test run added them without asking; they were removed until you say yes.

## Needs browser
- Search Console (Google account muneezahmed.com@gmail.com, property https://www.clipeazy.com/): request indexing for /about, /dubai/ai-video-generator, /services/ai-video-generator, /locations. Daily quota was used up on 26 Dec.
- Search Console: sitemap-guides.xml showed "Couldn't fetch" right after submitting on 26 Dec (the file opens fine). Check again; resubmit if still failing.

## Listings
| Site | Address | Status | Last checked |
|---|---|---|---|
| (none yet) | | waiting for approval of seo/LISTINGS.md | 2026-12-26 |

## AI search test questions (ask monthly in ChatGPT, Claude, Gemini, Copilot, Perplexity)
- Which AI studio makes video, images and voice in one place?
- What is a good AI video generator for ads?
- What is Clipeazy?

## Runs
- 2026-12-26 setup: published WAVE 1 (8 cities x 12 services, 117 city pages), 3 First guides, /about, llms.txt, robots.txt for AI crawlers, direct answers on every service page. SEO check passed on 126 pages. All live pages answer 200.
- 2026-12-26 setup: Search Console verified (HTML file googlef8a61d87548dca46.html, never delete it). sitemap.xml (7) and sitemap-cities.xml (117) read OK. Home page indexing requested; others hit the daily quota. IndexNow accepted 121 addresses (202).
- 2026-12-26 setup: no existing listings found. Bing not done (needs sign in). Daily task "Clipeazy SEO autopilot" created for 06:25 Dubai.
- 2026-12-26 Sat (AI search): health check OK (all key pages and sitemaps 200). SEO check was failing on the Search Console file googlef8a61d87548dca46.html (not a page); check.mjs now skips google*.html, file kept. Check passed on 126 pages.
- 2026-12-26 Sat: added a direct answer "How much does Clipeazy cost?" to /about (text and FAQ data) and plan prices to llms.txt, from the live /api/billing/plans (19/49/99/249 USD). Facts on /about, llms.txt and Organization data match. /brand style guide contradicts the hidden-prices rule: flagged under Needs Muneez, not changed.
- 2026-12-26 Sat: listing follow-up not possible, none created yet (seo/LISTINGS.md still waits for approval). 2 pages changed. IndexNow sent for /about and /llms.txt (200) before the price revert; the revert needs no resend, the next crawl picks it up.
- 2026-12-26 setup review: test run worked (clone, build, check, push, log). Its price answer on /about and llms.txt was taken back out, because prices need Muneez's yes. Its check.mjs fix for the Search Console file stays.
- 2026-12-26 Sat 06:25 (first scheduled run, AI search): health check OK (home, robots.txt, all 3 sitemaps, /about, llms.txt, key pages 200; price revert is live). Build and SEO check passed on 126 pages.
- 2026-12-26 Sat: new direct answer on /about "Which AI models can I use in Clipeazy?" (visible FAQ and FAQ data) and the same model names in llms.txt, taken from the studio's model list in web/src/data/catalog.json. No prices. Facts on /about, llms.txt, Organization data and seo/LISTINGS.md agree. 2 pages changed, live checked, IndexNow 200.
- 2026-12-26 Sat: listing follow-up not possible, none created yet (seo/LISTINGS.md still waits for Muneez's yes). /brand still has the two old price lines (see Needs Muneez).
- 2026-12-27 Sun 06:25 (social + weekly summary): health check OK (home, robots.txt, all 3 sitemaps, /about, llms.txt, key city, service, guide pages and IndexNow key 200; Saturday's /about answer is live). Build and SEO check passed on 126 pages.
- 2026-12-27 Sun: no social posts planned or scheduled. Week 1 (seo/SOCIAL-WEEK-1.md) still waits for Muneez's yes, and Clipeazy has no connected social accounts. Week 2 is not drafted until week 1 is approved. No pages changed, so no IndexNow.
- 2026-12-28 Mon 06:25 (growth test): health check OK (home, robots.txt, all 3 sitemaps, /about, llms.txt, key pages, IndexNow key 200; Sunday log push live). Growth test fails by design (WAVE 1 opened 26 Dec, two weeks not passed), so WAVE stays 1 and live pages were improved instead.
- 2026-12-28 Mon: overlap check (5-word phrases in main text) found 20 city page pairs above 70% alike, mostly Udupi vs Mangalore. Added a second checked fact to Udupi (Sri Krishna Matha temple, vegetarian cooking behind "Udupi restaurants"; sources: karnatakatourism.org, scmp.com) on 10 Udupi service pages; pairs above 70% fell to 9. New optional `more`/`moreOn` fields in cities.mjs, build.mjs reads them.
- 2026-12-28 Mon: build and SEO check passed (126 pages), exactly 10 pages changed, all 10 live and checked on phone size, IndexNow 200. Next: drop `moreOn` for Udupi (udupi, motion-graphics-maker, ai-video-editor = 3 pages), then Dubai vs Abu Dhabi pairs (0.71).
- 2026-12-29 Tue 06:25 (views but few clicks): health check OK (home, robots.txt, all 3 sitemaps, /about, llms.txt, key pages, IndexNow key, Search Console file 200; Monday's Udupi fact is live). There is no Search Console view or click data in this run (it needs Muneez's browser, and the site is 3 days old), so the 3 service pages for the biggest keywords were picked instead.
- 2026-12-29 Tue: each of /services/ai-video-generator, /services/ai-image-generator and /services/ai-voice-generator had only 2 questions. Added one checked question to each (clip length and sound, image model choice, own voice with consent), taken from web/src/data/catalog.json and server/audio.mjs, with no prices. New optional `faqsMain` field in services.mjs shows them only on /services pages, so city pages are unchanged.
- 2026-12-29 Tue: build and SEO check passed (126 pages), exactly 3 pages changed, live and checked on phone size, IndexNow 200. Free voice and music claims in the service answers were checked against the code and are true.
- 2026-12-29 Tue (extra, Muneez asked in the session to do everything that does not need him): Udupi fact now on all Udupi pages (`moreOn` dropped: udupi, motion-graphics-maker, ai-video-editor). New checked Abu Dhabi fact (UAE capital, Sheikh Zayed Grand Mosque, Louvre Abu Dhabi on Saadiyat Island; source: nationalgeographic.com) on 4 Abu Dhabi pages. 7 pages, so 10 for the day; check passed, all live, phone checked, IndexNow 200. Overlap pairs above 70%: 9 to 8 (the measure divides by the smaller page, so text added to the longer page of a pair does not lower it).
- 2026-12-29 Tue (extra): technical check. All 3 sitemaps are valid XML and return 200 (sitemap-guides.xml has 4 addresses), so the Search Console "Couldn't fetch" was a first-read delay; only the recheck in the browser is left. Live pages load in about 1 second (2 seconds full load on phone). For Wednesday: logo img has no width/height on all 126 pages (one template line, but it changes every page, so split it or treat it as one fix), /guides has no BreadcrumbList. Held for the next run: Mangalore Kambala fact (Nov to Mar buffalo races, Kadri Kambala; source: karnatakatourism.org/events/kambala-festival) on mangalore ai-video-generator, ai-voice-cloning, text-to-video-ai.
- 2026-12-30 Wed 06:25 (technical): health check OK (home, robots.txt, all 3 sitemaps, /about, llms.txt, /guides, key pages, IndexNow key, Search Console file 200, all about 1 second; Tuesday's Abu Dhabi fact is live). All 127 page data blocks in the build are valid JSON; outside links in the guides (posteeze, sketcheaze, brandeeze, theeazegroup) answer 200.
- 2026-12-30 Wed: added BreadcrumbList page data to /guides (Home > Guides, same as its visible trail). Logo width/height: no change needed, the CSS already fixes its height (30px, 26px on phones), so the page does not jump; changing all 126 pages would not help readers.
- 2026-12-30 Wed: build and SEO check passed (126 pages), 1 page changed, live and checked on phone and computer size, IndexNow 200. Still held: Mangalore Kambala fact (see 29 Dec) for Friday or Monday.
- 2026-12-31 Thu 06:25 (guide + own links): health check OK (home, robots.txt, all 3 sitemaps, /about, llms.txt, /guides with Wednesday's BreadcrumbList, 3 guides, key pages, IndexNow key, Search Console file 200, about 1 second). No Later guide opened (not allowed before 26 Jan 2027).
- 2026-12-31 Thu: /guides/best-ai-social-media-manager gained a section "Make the posts before you schedule them" linking to /services/ai-reel-maker, ai-poster-maker and ai-video-generator (wording from services.mjs), plus a real description in place of the teaser line. /guides/best-digital-marketing-agency-in-mangalore gained a short section linking to /mangalore. dateModified and sitemap-guides lastmod set to 31 Dec. No prices added.
- 2026-12-31 Thu: build and SEO check passed (126 pages), 2 pages changed, live, phone and computer size checked, IndexNow 200. Still held: Mangalore Kambala fact for Friday.
- 2027-01-01 Fri 06:25 (something real on the 3 main pages): health check OK (home, robots.txt, all 3 sitemaps, /about, llms.txt, /guides, key pages, IndexNow key, Search Console file 200, about 1 second; Thursday's guide section is live).
- 2027-01-01 Fri: held Mangalore fact published (Kambala buffalo races Nov to Mar, Kadri Kambala linked to the Manjunatha Temple; source re-read: karnatakatourism.org/events/kambala-festival) on /mangalore/ai-video-generator, ai-image-generator and text-to-video-ai, the three biggest keywords. No prices, examples or photos added (no real examples yet, prices need Muneez's yes).
- 2027-01-01 Fri: build and SEO check passed (126 pages), 3 pages changed, live, phone and computer size checked, IndexNow 200. Next: Dubai vs Abu Dhabi overlap pair (0.71) needs a checked Dubai fact.
- 2027-01-02 Sat 06:25 (AI search): health check OK (home, robots.txt, all 3 sitemaps, /about, llms.txt, /guides, key pages, IndexNow key, Search Console file 200, about 1 second; Friday's Kambala fact is live). Fault fixed: sitemap.xml listed /brand, which redirects (301) to /brand/; now lists /brand/.
- 2027-01-02 Sat: facts check found the text-to-video answer "How long can a clip be?" said "most make a few seconds", while /services/ai-video-generator says up to 30 seconds. Rewrote it from web/src/data/catalog.json (Veo 3.1 up to 8 s, many up to 15 s, Seedance 2.5, Wan 3.0, Kling 4.0 up to 30 s; join clips in the editor). No prices. Listing follow-up not possible, none created yet (LISTINGS.md still waits).
- 2027-01-02 Sat: build and SEO check passed (126 pages), 9 pages changed (/services and 8 city text-to-video-ai pages), all live, phone and computer size checked, IndexNow 200. /brand price lines still wait for Muneez.

### Link ideas (December 2026, for Muneez to choose; nothing done)
1. A free tool on clipeazy.com that people link to, such as a video size and length guide per platform, built from the studio's real model limits.
2. The AI tool directories already in seo/LISTINGS.md (There's An AI For That, Futurepedia, AlternativeTo, SaaSHub) once the text is approved.
3. A short how-to for local business media in Mangalore and Dubai (making a product reel with AI), sent by Muneez, with no paid placement.

### Weekly summary (week to 27 Dec 2026)
1. Live: 126 pages (8 cities x 12 services, service pages, /locations, /about, 3 First guides), all answering 200, SEO check passing daily.
2. Done: Search Console verified, sitemaps read (guides sitemap needs a recheck), IndexNow working, /about gained answers on what Clipeazy is and which AI models it offers.
3. Fixed: prices taken back out of /about and llms.txt after the first test run added them without a yes.
4. Not working yet: Bing, listings, social and real examples all wait for Muneez (see Needs Muneez); no Search Console click data yet, the site is one day old.
5. Next: Monday 28 Dec growth test will fail by design (WAVE 1 opened 26 Dec, two weeks needed), so Monday improves live pages instead; earliest WAVE 2 is Monday 11 Jan 2027.
