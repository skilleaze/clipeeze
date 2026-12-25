// Facts, words and links for Sketcheaze. Change them here, then run node seo/build.mjs
const fill = (t, c, l = "") => t.replace(/\{c\}/g, c.name).replace(/\{l\}/g, l);
export const B = {
 "name": "Sketcheaze",
 "site": "https://sketcheaze.com",
 "out": "dist",
 "mode": "file",
 "theme": "#0B1B4A",
 "og": "/og-image.png?v=2",
 "icons": "<link rel=\"icon\" type=\"image/svg+xml\" href=\"/favicon.svg\">",
 "fonts": "https://fonts.googleapis.com/css2?family=Manrope:wght@600;700;800&family=Inter:wght@400;500;600&display=swap",
 "logo": "<img src=\"/brand/sketcheaze-logo-dark-text.svg\" alt=\"Sketcheaze\">",
 "nav": [],
 "cta": [
  "Start your 3 day trial",
  "/"
 ],
 "cta2": null,
 "trust": "Pick a plan and add a card to start. Cancel before day 4 and you pay nothing.",
 "end": [
  "Show your next client the building, not the drawing.",
  "Upload a sketch, a PDF or a photo and see it in 3D."
 ],
 "foot": "Sketcheaze. From sketch to 3D.",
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
  "What it does",
  "Start with what you have"
 ],
 "useHead": "What people in {city} can plan",
 "descEnd": "Try Sketcheaze for 3 days.",
 "ldType": "WebApplication",
 "ldCat": "DesignApplication",
 "time": "You can work on your model at any time and share it before the next meeting.",
 "sectors": {
  "port": "Plan warehouses, counters and offices to size, then walk through them before fitting out.",
  "tour": "Show owners the lobby, rooms or restaurant in 3D before furniture is ordered.",
  "health": "Test clinic layouts, waiting areas and room sizes early with doctors.",
  "edu": "Use it to teach plans and space, or to show a new classroom block.",
  "it": "Plan desks, meeting rooms and quiet areas and compare layouts quickly.",
  "gov": "Explain a public building proposal with a walk through that anyone can follow.",
  "agri": "Sketch farm houses, stores and homestays on open land around {city}.",
  "ind": "Lay out machines, walkways and stores to scale before moving anything.",
  "retail": "Show a shop owner the counter, shelves and front before work starts.",
  "fin": "Present branch layouts and private meeting rooms clearly to decision makers.",
  "con": "Turn client sketches into plans and views on the same day to win the job.",
  "energy": "Plan site offices, stores and staff areas with clear dimensions.",
  "craft": "Design showrooms and display areas around the pieces you sell.",
  "media": "Plan studios, sets and event halls and see the camera view early."
 },
 cityH1: (c) => fill("Sketch to 3D design in {c}", c),
 cityLead: (c) => fill("For architects, interior designers and home owners in {c}: plans, 3D models and renders from a simple sketch.", c),
 cityLine: (c) => fill("All of them need spaces that are easier to agree on when everyone can see them first.", c),
 lang: (c, l) => fill("The tool is in English. You can write room names in {l} on your drawing.", c, l),
 local: (s, c) => [fill("Can I use it for projects in {c}?", c), ({})[c.slug] || fill("Yes. It runs in the browser, so you can use it for any project in {c}. Local approval drawings still need a licensed professional.", c)],
};
