// Facts, words and links for Clipeazy. Change them here, then run node seo/build.mjs
const fill = (t, c, l = "") => t.replace(/\{c\}/g, c.name).replace(/\{l\}/g, l);
export const B = {
 "name": "Clipeazy",
 "site": "https://www.clipeazy.com",
 "out": "dist",
 "mode": "file",
 "theme": "#0E0E10",
 "og": "/og-image.png?v=2",
 "icons": "<link rel=\"icon\" href=\"/favicon.ico\" sizes=\"48x48\">\n<link rel=\"icon\" type=\"image/svg+xml\" href=\"/favicon.svg\">",
 "fonts": "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600&display=swap",
 "logo": "<img src=\"/brand/clipeazy-logo-dark.svg\" alt=\"Clipeazy\">",
 "nav": [],
 "cta": [
  "Open the studio",
  "/"
 ],
 "cta2": null,
 "trust": "Videos, images, voices, music and editing in one studio.",
 "end": [
  "Make your first clip now.",
  "Describe a scene in one sentence and see what comes back."
 ],
 "foot": "Clipeazy. One easy AI studio.",
 "footLinks": [
  [
   "Privacy",
   "/privacy.html"
  ],
  [
   "Terms",
   "/terms.html"
  ]
 ],
 "whatHeads": [
  "How it works",
  "Start here",
  "What to know"
 ],
 "useHead": "Ideas for {city}",
 "descEnd": "Open the Clipeazy studio.",
 "ldType": "WebApplication",
 "ldCat": "MultimediaApplication",
 "time": "The studio is open at any hour, so you can create when it suits you.",
 "sectors": {
  "port": "Make clear explainer clips about routes, packing and services without filming at the port.",
  "tour": "Turn photos of rooms, dishes and views into short upright clips for travellers.",
  "health": "Make simple, careful patient information clips with captions, checked by your doctors.",
  "edu": "Create course trailers, lesson clips and voiceovers for students.",
  "it": "Explain software and services with motion graphics and a presenter avatar.",
  "gov": "Make public notices easier to follow with short, captioned videos.",
  "agri": "Show produce from field to shop using a few photos and a voiceover.",
  "ind": "Show how a product works with animation when a machine cannot be filmed.",
  "retail": "Make offer posters and product clips for shops in {city} in one sitting.",
  "fin": "Explain a product in thirty seconds with plain words and clean graphics.",
  "con": "Turn plans and photos into short property videos with titles and music.",
  "energy": "Produce safety and training clips without stopping work on site.",
  "craft": "Bring jewellery, fabric and handmade work to life from a single good photo.",
  "media": "Test ideas, titles and scenes before spending money on a full shoot."
 },
 cityH1: (c) => fill("AI video studio in {c}", c),
 cityLead: (c) => fill("Make videos, posters, voiceovers and reels for your work in {c}, in one studio.", c),
 cityLine: (c) => fill("Each has something worth showing, and most of it can be made without a film crew.", c),
 lang: (c, l) => fill("Write your prompt in English for the best result. Titles and voiceovers can be in {l}, depending on the model.", c, l),
 local: (s, c) => [fill("Can I use Clipeazy in {c}?", c), ({})[c.slug] || fill("Yes. The studio runs in your browser, so you can use it from {c} without installing anything.", c)],
};
