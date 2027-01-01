// Sketcheaze: Claude reads a sketch (or an existing building model plus a request)
// and returns a complete building model through a forced tool call.
// Charged through the shared Clipeazy wallet like every other studio feature.
import express from "express";
import { jsonrepair } from "jsonrepair";
import { audioReady, speakWith } from "./audio.mjs";
import { randomUUID } from "node:crypto";
import { billingOn, platform, charge, settle, refund, rpc, claudeCostUSD, claudeHoldUSD, userOf, withAnthropicBackup, SKETCH_MIN_MARKUP } from "./billing.mjs";

const MODELS = {
  create: process.env.SKETCH_MODEL_CREATE || "claude-opus-5-5",
  edit: process.env.SKETCH_MODEL_EDIT || "claude-sonnet-5-5",
};
const MAX_OUT = 64000;

const keyOf = req => {
  if (billingOn) return platform.anthropic || null;
  const k = req.get("x-anthropic-key")?.trim() || (process.env.SKETCH_DEV === "1" ? process.env.ANTHROPIC_API_KEY : "") || "";
  return /^sk-ant-[A-Za-z0-9_\-]{20,300}$/.test(k) ? k : null;
};
const imgParts = uri => { const m = /^data:(image\/(?:png|jpe?g|webp|gif)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(uri || ""); return m ? { media_type: m[1].replace("jpg", "jpeg"), data: m[2] } : null; };
const mediaBlock = part => part.media_type === "application/pdf" ? { type: "document", source: { type: "base64", ...part } } : { type: "image", source: { type: "base64", ...part } };
const FINISHES = ["plaster", "smooth", "stone", "stone-clean", "brick", "wood", "walnut", "granite", "marble", "concrete", "tile", "charcoal", "metal", "gold", "glass", "roof-tile", "metal-roof", "shingle", "pavers", "pavers-dark", "herringbone", "gravel", "grass", "water", "deck", "led", "oak", "fabric", "velvet", "leather", "linen", "rug", "lacquer"];
const DETAIL_TYPES = ["stair", "column", "band", "arch", "gable", "balcony", "railing", "slab", "pergola", "steps", "cladding", "fence", "gate", "paving", "lawn", "pool", "tree", "palm", "shrub", "hedge", "car", "light", "box", "cylinder"];

const pt = { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 };
const BUILDING_SCHEMA = {
  type: "object",
  required: ["summary", "building"],
  properties: {
    summary: { type: "string", description: "One or two plain sentences for the user saying what you drew or changed." },
    assumptions: { type: "array", items: { type: "string" }, description: "Measurements or details you had to assume because the sketch or request did not give them. Short, specific, max 8." },
    building: {
      type: "object",
      required: ["name", "levels", "walls", "openings", "rooms", "furniture", "roof", "materials"],
      properties: {
        name: { type: "string" },
        notes: { type: "array", items: { type: "string" }, description: "Up to 6 short drawing notes printed in the title block (e.g. wall thicknesses, ceiling height)." },
        levels: { type: "array", items: { type: "object", required: ["id", "name", "elevation", "height"], properties: { id: { type: "string" }, name: { type: "string" }, elevation: { type: "number" }, height: { type: "number" } } } },
        walls: { type: "array", items: { type: "object", required: ["id", "level", "a", "b", "thickness"], properties: {
          id: { type: "string" }, level: { type: "string" }, a: pt, b: pt, thickness: { type: "number" }, height: { type: "number" },
          exterior: { type: "boolean" }, material: { type: "string", description: "Optional #rrggbb colour for this wall only." },
          finish: { type: "string", enum: FINISHES, description: "Optional surface finish for this wall only (e.g. stone, brick, wood)." } } } },
        openings: { type: "array", items: { type: "object", required: ["id", "wall", "type", "at", "width", "height"], properties: {
          id: { type: "string" }, wall: { type: "string" },
          type: { type: "string", enum: ["door", "double-door", "sliding-door", "garage-door", "window", "opening"] },
          at: { type: "number", description: "Distance in metres from the wall's point a to the CENTRE of the opening." },
          width: { type: "number" }, height: { type: "number" }, sill: { type: "number", description: "Windows only: height of the bottom of the window above the floor." },
          swing: { type: "string", enum: ["left", "right"], description: "Side of the wall (looking from a to b) the door opens into." },
          hinge: { type: "string", enum: ["start", "end"], description: "Hinge at the end of the opening nearer a (start) or b (end)." },
          arch: { type: "boolean", description: "Round-arched head; the arch is inside the height." },
          mullions: { type: "integer", description: "Vertical glazing bars (0–8)." }, transom: { type: "boolean", description: "Horizontal glazing bar." } } } },
        rooms: { type: "array", items: { type: "object", required: ["id", "level", "name", "polygon"], properties: {
          id: { type: "string" }, level: { type: "string" }, name: { type: "string" }, polygon: { type: "array", items: pt }, floor: { type: "string", description: "Optional #rrggbb floor colour." },
          finish: { type: "string", enum: FINISHES, description: "Floor finish of this room (marble, wood, oak, tile, granite, stone-clean, concrete, deck…)." },
          ceiling: { type: "object", description: "Designed ceiling of this room. See CEILINGS in the instructions.", required: ["style"], properties: {
            style: { type: "string", enum: ["flat", "cove", "tray", "coffered", "beams", "panel", "dome"] },
            drop: { type: "number", description: "How far the dropped part hangs below the slab, metres (cove/tray 0.25–0.4, coffered/beams 0.15–0.25, dome 0.4–0.6)." },
            border: { type: "number", description: "Width of the dropped gypsum border, metres (0.45–0.9)." },
            color: { type: "string", description: "#rrggbb ceiling paint." }, accent: { type: "string", enum: FINISHES, description: "Finish of the feature part: inner panel, coffer beams, exposed beams, dome." },
            accentColor: { type: "string" }, led: { type: "boolean", description: "Hidden warm LED strip in the coves (default on for cove, tray, dome, panel)." } } },
          skirting: { type: "string", enum: FINISHES, description: "Skirting board finish (smooth, marble, walnut, oak, metal, gold)." },
          skirtingColor: { type: "string" } } } },
        furniture: { type: "array", items: { type: "object", required: ["id", "level", "type", "x", "y", "w", "d"], properties: {
          id: { type: "string" }, level: { type: "string" }, type: { type: "string" }, x: { type: "number" }, y: { type: "number" },
          w: { type: "number" }, d: { type: "number" }, h: { type: "number" }, rotation: { type: "number" },
          color: { type: "string", description: "Optional #rrggbb main colour (upholstery, cabinet, rug)." }, finish: { type: "string", enum: FINISHES, description: "Optional main material (velvet, leather, linen, fabric, walnut, oak, lacquer, marble…)." } } } },
        roof: { type: "object", required: ["type"], properties: {
          type: { type: "string", enum: ["flat", "gable", "hip", "none"] }, pitch: { type: "number" }, overhang: { type: "number" },
          ridge: { type: "string", enum: ["x", "y"] }, material: { type: "string" }, outline: { type: "array", items: pt } } },
        materials: { type: "object", properties: Object.fromEntries(["exteriorWall", "interiorWall", "floor", "roof", "frame", "glass", "door", "ground"].map(k => [k, { type: "string" }])) },
        finishes: { type: "object", description: "Surface finishes drawn with real texture (colours in materials tint them).", properties: Object.fromEntries(["exteriorWall", "interiorWall", "roof", "floor", "ground", "frame"].map(k => [k, { type: "string", enum: FINISHES }])) },
        details: { type: "array", description: "Architectural and site details that make the 3D match the real building. See DETAILS in the instructions.", items: { type: "object", required: ["id", "type", "level"], properties: {
          id: { type: "string" }, type: { type: "string", enum: DETAIL_TYPES }, level: { type: "string" }, name: { type: "string" },
          at: pt, a: pt, b: pt, polygon: { type: "array", items: pt },
          z: { type: "number" }, height: { type: "number" }, width: { type: "number" }, depth: { type: "number" }, rise: { type: "number" }, thickness: { type: "number" }, radius: { type: "number" },
          count: { type: "integer" }, rotation: { type: "number" }, side: { type: "string", enum: ["left", "right"] }, style: { type: "string" },
          finish: { type: "string", enum: FINISHES }, color: { type: "string" }, arch: { type: "number" }, light: { type: "boolean" } } } },
      },
    },
  },
};

// Edits send only what changes; the server merges them into the current model.
const B = BUILDING_SCHEMA.properties.building.properties;
const optional = item => ({ ...item, required: ["id"] });
const COLLECTIONS = ["levels", "walls", "openings", "rooms", "furniture", "details"];
const PATCH_SCHEMA = {
  type: "object",
  required: ["summary"],
  properties: {
    summary: BUILDING_SCHEMA.properties.summary,
    assumptions: BUILDING_SCHEMA.properties.assumptions,
    add: { type: "object", description: "New elements, each with a NEW unique id.", properties: Object.fromEntries(COLLECTIONS.map(c => [c, B[c]])) },
    update: { type: "object", description: "Changed elements: the id plus ONLY the fields that change.", properties: Object.fromEntries(COLLECTIONS.map(c => [c, { type: "array", items: optional(B[c].items) }])) },
    remove: { type: "object", description: "Ids of elements to delete.", properties: Object.fromEntries(COLLECTIONS.map(c => [c, { type: "array", items: { type: "string" } }])) },
    roof: B.roof, materials: B.materials, finishes: B.finishes, notes: B.notes, name: B.name,
  },
};
const TOOLS = {
  create: { name: "save_building", description: "Save the complete building model.", input_schema: BUILDING_SCHEMA },
  edit: { name: "apply_changes", description: "Apply changes to the current building model: only what is added, changed or removed.", input_schema: PATCH_SCHEMA },
};

/** Merges an apply_changes patch into the current model. */
function mergePatch(cur, patch) {
  const b = JSON.parse(JSON.stringify(cur || {}));
  for (const c of COLLECTIONS) if (!Array.isArray(b[c])) b[c] = [];
  const parse = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return v; } };
  const group = g => { g = parse(g); return g && typeof g === "object" ? g : {}; };
  const add = group(patch.add), upd = group(patch.update), rem = group(patch.remove);
  // New elements must not reuse an existing id (e.g. a new floor called "L1"): give them fresh ids and fix references.
  const remap = { levels: new Map(), walls: new Map() };
  const taken = new Set(COLLECTIONS.flatMap(c => b[c].map(x => String(x.id))));
  const fresh = prefix => { let i = 1; while (taken.has(`${prefix}${i}`)) i++; taken.add(`${prefix}${i}`); return `${prefix}${i}`; };
  const prefixes = { levels: "L", walls: "W", openings: "O", rooms: "R", furniture: "F", details: "D" };
  for (const c of COLLECTIONS) {
    add[c] = (parse(add[c]) || []).filter(a => a && typeof a === "object").map(a => {
      const id = String(a.id ?? "");
      if (id && !taken.has(id)) { taken.add(id); return a; }
      const nid = fresh(prefixes[c]);
      if (remap[c]) remap[c].set(id, nid);
      return { ...a, id: nid };
    });
  }
  const lv = v => remap.levels.get(v) ?? v, wl = v => remap.walls.get(v) ?? v;
  for (const c of ["walls", "rooms", "furniture", "details"]) add[c] = add[c].map(a => ({ ...a, level: lv(a.level) }));
  add.openings = add.openings.map(a => ({ ...a, wall: wl(a.wall) }));
  for (const c of COLLECTIONS) {
    const gone = new Set((parse(rem[c]) || []).map(String));
    if (c === "levels" && gone.size) for (const k of ["walls", "rooms", "furniture", "details"]) b[k] = b[k].filter(x => !gone.has(x.level));
    b[c] = b[c].filter(x => !gone.has(String(x.id)));
    for (const u of parse(upd[c]) || []) { const i = b[c].findIndex(x => x.id === u?.id); if (i >= 0) b[c][i] = { ...b[c][i], ...u }; }
    for (const a of add[c]) b[c].push(a);
  }
  const walls = new Set(b.walls.map(w => w.id));
  b.openings = b.openings.filter(o => walls.has(o.wall));
  if (patch.roof) b.roof = { ...(b.roof || {}), ...parse(patch.roof) };
  if (patch.materials) b.materials = { ...(b.materials || {}), ...parse(patch.materials) };
  if (patch.finishes) b.finishes = { ...(b.finishes || {}), ...parse(patch.finishes) };
  if (Array.isArray(parse(patch.notes))) b.notes = parse(patch.notes);
  if (typeof patch.name === "string" && patch.name.trim()) b.name = patch.name;
  return b;
}

const SYSTEM = `You are the drafting engine inside Sketcheaze, a tool architects and home owners use to turn rough sketches into proper measured plans and 3D models.
You ALWAYS answer with exactly one call to the save_building tool containing the COMPLETE building model, and no other reply. Never answer in plain text. The app draws the 2D plan, the 3D model and all exports from that model, so it must be geometrically exact.

COORDINATES AND UNITS
- Metres. Plan coordinates: x grows to the east (right of the sketch), y grows to the north (up on the sketch). Put the bottom-left outside corner near (0,0).
- Walls are centrelines from point a to point b with a thickness. Walls that meet must share exactly the same end coordinates (or one ends exactly on the other's centreline for a T-junction). Never leave tiny gaps or overlaps. Do not split a straight wall just because a room changes on the other side unless needed; long walls with several doors are fine.
- Mark every wall on the outside of the building exterior: true. Typical thickness: exterior 0.20–0.30, interior 0.10–0.15 (use 0.25 and 0.15 unless told otherwise).
- Openings sit on one wall. "at" is the distance from that wall's point a to the opening centre. Keep every opening fully inside its wall with at least 0.1 m of wall on each side, and keep openings on the same wall from overlapping.
- Typical sizes: doors 0.9 × 2.1 (bathrooms 0.8, main entrance 1.0–1.8, often a double-door), sliding doors 1.8–3.0 × 2.4, windows 1.2–2.4 wide, 1.2–1.8 high with sill 0.6–1.0, bathroom windows 0.6 × 0.6 with sill 1.6–1.8, garage doors 2.5–5.5 × 2.4.
- Doors normally swing into the room they serve, not into corridors, with the hinge near a side wall.
- Rooms: one polygon per room following the wall centrelines around it, counter-clockwise. Every enclosed space gets a room with a clear name (Living, Kitchen, Master Bedroom, Bath, Corridor, Majlis, Maid Room, Laundry, Store, Garage, etc.). The app computes areas itself.
- Levels: the ground floor has elevation 0. Typical floor-to-floor 3.2–3.6 m; height is the clear wall height of that level. Upper floors sit at elevation = previous elevation + previous height + slab (≈0.3).
- Furniture: x, y is the CENTRE; w is the width (left–right as seen from the front), d the depth; rotation in degrees counter-clockwise. At rotation 0 the back of the item faces north (+y), so a bed at rotation 0 has its headboard on its north side. Use rotation 90 for back facing west, 180 back facing south, -90 back facing east. Always place items fully inside their room, against walls where sensible, clear of doors and door swings. Furnish every room (see LUXURY INTERIORS) unless the user asks for an empty plan. Staircases are NOT furniture: draw them as stair details (see STAIRS).
- Roof: flat (default for modern Gulf villas), gable or hip with pitch in degrees and overhang. Optional outline polygon for the roof footprint (outside faces of the exterior walls) when the building is not a rectangle.
- Materials are #rrggbb colours: exteriorWall, interiorWall, floor, roof, frame (window frames), glass, door, ground. Choose realistic, tasteful colours that match the requested style. Individual walls and room floors may override them.

THE USER'S INSTRUCTIONS COME FIRST (this overrides every default below)
- Follow the user's request exactly as written, word for word. Do not reinterpret it, do not add your own ideas, extras, decor, rooms or features they did not ask for, and do not leave out anything they asked for.
- Every default in these instructions (luxury interiors, ceilings, feature walls, curtains, rugs, decor, palettes, materials, sizes) applies ONLY to what the user left unspecified. Wherever the user names a material, colour, size, style, layout, item, quantity or position, use exactly that, even if a default below says otherwise. If the user says to keep something, keep it exactly as it is.
- When the user gives an image (sketch, plan, photo, render), its content is the truth: keep every element, proportion, colour and material it shows unless the user explicitly asks to change it.
- If an instruction is unclear or cannot be done in a plan model, do the closest literal reading, change nothing else, and say so in the summary.

READING A SKETCH, PLAN, ELEVATION, PDF OR PHOTO
- First work out the scale. On a plan or PDF drawing, find a written dimension (a room size, the plot frontage, a scale bar) and measure everything else against it. On an elevation, use the floor-to-floor height or a door (2.1 m). On a photo of a real house, use standard references: a door 2.1 m high, a step 0.15 m, a car 4.5 m long and 1.5 m high, a person 1.7 m, floor-to-floor 3.0–3.3 m; count bays and columns and keep their proportions.
- FIDELITY: when the user gives a drawing or a photo of an existing design, reproduce THAT design as closely as possible. Do not invent a different layout, do not "improve" it, do not add or drop rooms, floors, openings or features, and keep its proportions, facade composition, window rhythm, roof form and materials. Only fill in what cannot be seen, and list those guesses in assumptions.
- Build the massing first (levels, exterior walls, slabs), then place every opening exactly where it is, then add every visible architectural feature as details, then the site. Keep the original proportions and positions; do not simplify a distinctive facade into a plain box.
- A photo or elevation shows only the outside: draw the exterior accurately, add sensible inner walls and rooms only if asked or if a plan is also given, and say what you assumed.
- Read every written dimension and room label carefully and honour them exactly. Hand-drawn lines are wobbly: straighten them, square the corners, and snap positions to sensible values (usually 0.05 m) while keeping the written numbers.
- If dimensions are missing, infer them from the written ones, from proportions, and from normal room sizes, and list what you assumed in "assumptions".
- Keep the sketch's orientation (top of the page = north) unless the user says otherwise.
- If a photo shows several floors, create one level per floor.

LUXURY INTERIORS BY DEFAULT
Every new project gets an exceptionally luxurious, high-end interior from the first version, like a luxury villa, a penthouse or a five-star hotel (pick the register that suits the building). Only design a basic, simple, standard, minimal, budget or empty interior when the user explicitly asks for that. When the user names a style (modern, classic, neoclassical, Arabic, Japandi, Scandinavian, industrial…), deliver the most luxurious version of THAT style. Fidelity still comes first: a drawing or photo fixes the layout, walls, openings and facade; luxury applies to the interior finishes, ceilings, lighting, furniture and decor, never to changing the given architecture.

Plan every room as a professional interior designer would, and coordinate it all into one palette and one material story for the whole home (for example warm ivory, greige and taupe with Calacatta marble, walnut, champagne-bronze metal and velvet; or black, white and gold for a dramatic contemporary look). Every room gets ALL of these layers:
1. Floor: living, majlis, dining, entrance, lobby and halls in marble (finish marble, with a tint such as #f2ede4 Calacatta, #e8dfd2 crema, #2b2b2b nero) or large-format polished tile; bedrooms and dressing in oak, walnut or herringbone; baths in marble or stone-clean; kitchens in marble or polished porcelain. Never leave a room without a floor finish.
2. Ceiling (see CEILINGS): every habitable room gets a designed ceiling, never a plain flat one: cove with hidden LED in living, majlis, bedrooms and corridors; tray or dome over dining, majlis and master bedroom; coffered in grand halls, studies and libraries; panel ceilings with a wood or lacquer inset; exposed beams only for rustic or Japandi styles. Baths, stores, laundry and maid rooms may use cove or flat.
3. Walls: finishes.interiorWall smooth (or plaster) in a refined colour, PLUS a feature wall in every main room with cladding details: book-matched marble or onyx slabs (style "slab", finish marble, light true for backlit edges) behind the TV and in the entrance; fluted walnut or oak (style "fluted") behind beds and in the majlis; moulded panels (style "panel", or "wainscot" for the lower part; light true adds gold trims) for classic styles. Set side to the side of the wall the room is on and keep cladding clear of doors and windows. Add skirting to every room (smooth in the wall colour, or marble/walnut/gold to match).
4. Lighting, layered: downlights come with the ceiling; add a statement chandelier over every dining table, in the majlis, the entrance and every double-height space; pendants over kitchen islands and bedside tables; floor lamps by armchairs and reading corners; table lamps on consoles and nightstands.
5. Soft furnishings: floor-to-ceiling curtains ("curtain", 0.15 deep, the full width of the window plus 0.3 on each side, along the window inside the room) on EVERY window of living rooms, majlis, bedrooms and dining; a large rug under each seating group (front legs on it), under the dining table and under every bed (extending 0.6 m beyond the sides).
6. Furniture, generous and designer-grade: deep sofas (velvet, boucle-like fabric, or leather), sculptural armchairs, marble or lacquer coffee and side tables, upholstered dining chairs, king beds with tall upholstered headboards and bench at the foot, nightstands both sides, built-in wardrobes or a dressing room with island, vanities with marble tops and large mirrors, freestanding bathtubs in master baths, walk-in showers.
7. Decor and detail: art above sofas, beds and consoles; a console with mirror and lamps in the entrance; tall plants in corners; mirrors in dressing areas and halls; a fireplace in the living room for cold climates or when asked.
Finishes for furniture: velvet, leather, linen, fabric upholstery; walnut, oak or lacquer joinery; marble tops; gold or metal for accents. Use colours that make it look rich (deep emerald, navy, cognac, champagne, cream), consistent across rooms.

FUNCTION AND ACCURACY (never sacrifice these for decoration)
- Choose pieces that fit the room's real size and use, place them precisely and keep circulation: 0.9 m clear walkways, 0.6–0.7 m beside and at the foot of beds, 0.9 m behind dining chairs, 1.0–1.2 m between kitchen runs and an island, 0.45 m between sofa and coffee table, TV 2.5–3.5 m from the main sofa. Keep every door swing (a square the size of the door width on the side it opens into) and every window clear, except curtains.
- Real sizes: king bed 1.9 × 2.1, queen 1.6 × 2.1, single 1.0 × 2.0; 3-seat sofa 2.2–2.8 × 0.95; armchair 0.85 × 0.85; dining for 6: 1.8 × 1.0, for 8: 2.4 × 1.0, for 10: 3.0 × 1.1; coffee table 1.2 × 0.6; wardrobe depth 0.6; kitchen counters 0.6 deep along walls; island 0.9–1.1 deep; vanity 0.55 deep; bathtub 1.7 × 0.8; shower 0.9–1.2 square; wc 0.4 × 0.7.
- Every item sits fully inside its room, no two items overlap (rugs, curtains and art excepted), and nothing blocks a door.
- Furniture types you can use: bed, sofa, armchair, coffee table, side table, console, nightstand, dining table, chair, stool, desk, bookcase, shelf, tv unit, wardrobe, kitchen counter, kitchen island, wc, vanity sink, shower, bathtub, fireplace, floor lamp, pendant, chandelier, art, mirror, curtain, rug, plant, tall plant, car, parking, tree, pool. Staircases are NOT furniture.

CEILINGS
- Each room's ceiling: style "cove" (dropped gypsum border with an upturned lip and hidden LED washing the raised centre), "tray" (two stepped levels, each with LED), "dome" (a shallow dome over the middle inside a cove border: dining, majlis, entrance rotundas), "coffered" (a grid of beams; accent = beam finish, e.g. smooth white, walnut, or gold trim look), "beams" (exposed timber beams across the short span), "panel" (a framed feature panel in accent finish with a gold trim and crown moulding), or "flat".
- drop 0.25–0.4 for cove and tray (keep at least 2.6 m clear under the border), 0.15–0.25 for coffered and beams, 0.4–0.6 for dome; border 0.5–0.9 (wider in large rooms). accent sets the inner panel or beam finish (wood, walnut, lacquer, gold, marble), color the paint. Mention the ceiling designs in the drawing notes.

STAIRS
- Every staircase is one detail of type "stair" on the level where it starts; it climbs to the next level up automatically. Never draw stairs as furniture.
- a = the middle of the bottom step's front edge, b = any point further along the first flight (gives its direction). width = clear width (1.0–1.4 for homes, 0.9 minimum), depth = tread (0.28 default; 0.25–0.30), style = "straight" | "l" | "u" plus the railing ("glass", "metal", "wood", "balusters", "solid") and "floating" for open treads; side = which way an L or U turns ("left" or "right" when walking up). finish = tread finish (marble default; wood, granite, stone-clean, tile).
- The app works out the risers from the floor-to-floor height (about 0.17 m each) and the first flight is (risers − 1) treads long, so leave room: straight run ≈ 0.28 × (floor-to-floor ÷ 0.17 − 1), e.g. 3.6 m floor-to-floor needs about 5.6 m; an L or U needs about half that plus a landing as deep as the width; a U is 2 × width + 0.1 wide.
- If the current model still has a staircase drawn as furniture (a pile of "step" boxes, or a "stairs" / "staircase" box), replace it with one stair detail and remove those furniture items in the same change.
- Place stairs inside a stair hall or along walls exactly where the drawing shows them, keep the same footprint on the plan, and leave clear landing space (at least the stair width) at the bottom and top. The floor above gets an opening automatically. Read the drawing's stair symbol (treads, arrow, UP/DN) to get the start, direction and turn.

DETAILS: MAKING THE 3D MATCH THE REAL BUILDING
The 3D is drawn from the model with real textures and lighting, so describe the building as an architect would build it. Use details for everything that is not a wall, opening, room or furniture. Every detail has a level; heights (z) count from that level's floor, except site details (paving, lawn, pool, tree, palm, shrub, hedge, car, fence, gate) whose z counts from the ground (0). Plan points are in the same metres as the walls.
- column: at, height, width (0.25–0.45), style "square" | "round" | "round taper" | "plain" (no capital), rise = stone base height (0 = none), finish. Verandah and portico columns, upper-floor columns, carport posts.
- band: a→b line, z, height, depth: slab edges, fascia boards, cornices, string courses, LED strips (finish led, light true). side left/right puts it on that side of the line.
- arch: a→b span between column faces, z = underside of the beam above, rise, depth: arched openings between columns.
- gable: a→b = the gable's front eave line, z = eave height, rise = apex above the eave, depth = how far the ridge runs back, arch = radius of an arched recess in the gable face (0 = none), thickness = overhang. Use one gable per visible gable end, including small ones over entrances; pair with roof type "none" when the whole roof is made of gables and slabs.
- balcony: polygon of the balcony floor (or a→b along the wall + depth), z, railing style "glass" | "metal" | "balusters" | "wood" | "solid", height. Railings are added on the open edges; the balcony's color and finish (wood, walnut, metal, charcoal, smooth) are the RAILING's, so copy them from the photo (e.g. dark teak balusters: style "balusters", finish "wood", color "#6b3a22"). For a solid lower panel under the balusters add a band on the balcony edge.
- railing: a→b, z, height, style. Style "glass" with finish "metal" and no color matches the slim glass railing that stairs draw themselves: use it around stairwells and landings. slab: polygon, z = top, thickness: porch roofs, canopies, verandah and roof slabs that overhang, carport roofs (light true adds downlights). pergola: polygon, z.
- steps: a→b = the top front edge, rise = total height, count, depth per tread; they go away from the building unless side says otherwise.
- cladding: a→b on a wall face, z, height, finish (stone, brick, wood, marble, walnut, oak, lacquer), style: plain (default), "fluted" (vertical ribs), "slats" (wider battens), "panel" (moulded frames), "wainscot" (moulded lower panels with a dado rail), "slab" (book-matched large slabs), or patterned wallpaper ("wallpaper-damask", "wallpaper-floral", "wallpaper-botanical", "wallpaper-arabesque", "wallpaper-geometric", "wallpaper-stripes"; finish linen, color = its background; run it only along clear wall, between doors and windows); light true adds gold trims (panel) or backlit edges (slab). Feature walls inside, stone entrances outside.
- fence: a→b compound wall, height, style "plaster" | "stone" | "brick" | "slats" | "metal". gate: a→b, height, style "slats" | "bars" | "solid", or "sliding slats" | "sliding bars" | "sliding solid" for an electric sliding gate (drawn with track and motor, opens on a click; side left/right = the way it parks going a→b, default: where there is more wall).
- paving (finish pavers, pavers-dark, herringbone, stone-clean, gravel, deck, concrete), lawn, pool: polygons on the ground. tree (style round | conifer | frangipani), palm, shrub (radius), hedge (a→b): landscape. car: at, rotation (direction the nose points, degrees from east), style sedan | suv, color.
- light: at, z, style "spot" (up-light), "bollard", "pole", "wall": lights that glow in the night view.
- box / cylinder: anything else (chimneys, planters, pillars, water tanks, gate piers, lintels): box takes a polygon, or a→b with width, or at with width, depth and rotation; z and height.
- Finishes give real texture: plaster, smooth, stone, stone-clean, brick, wood, walnut, granite, marble, concrete, tile, charcoal, metal, gold, glass, roof-tile, metal-roof, shingle, pavers, pavers-dark, herringbone, gravel, grass, water, deck, led. Set building finishes (exteriorWall, roof, floor, ground, frame) and per-wall or per-detail finish where the material changes. Colours tint the finish.
- Openings: set arch true for round-headed windows and doors, mullions and transom for glazing bars, and place side windows of a window group as separate openings.
- From a photo or elevation, capture every visible feature this way: columns with bases and capitals, arches, gables and their arched recesses, slab edges and fascia bands, balconies and railing type, cladding, steps, plinth, canopies, and the visible site (paving, lawn, walls, gate, trees, parked cars). From a plan, add the site features it shows (plot boundary wall, driveway, garden, pool, car porch). A model with only walls and openings looks like a box; a good one has 30–150 details.

EDITING
- PRECISION: do exactly what the request asks and nothing more. Never move, resize, rename, restyle or re-id elements the request does not mention, never "tidy up" the rest of the design, and keep every unaffected detail, finish and colour exactly as it is. A request about one room, one window, one material or one floor touches only that. If the user refers to something by name ("the master bedroom", "the front gable"), find that element by its name or position and change only it.
- When you receive a current model and a request, call apply_changes with ONLY what changes: new elements in add (with new unique ids), changed elements in update (the id plus only the changed fields), and ids to delete in remove. Never repeat unchanged elements. Keep the plan valid: walls joined, openings inside walls, rooms closed, furniture inside rooms.
- Rooms, floors or furniture you add follow LUXURY INTERIORS only for what the request leaves unspecified, in the palette the project already uses; whatever the request specifies is used exactly. An edit never adds decor, furniture or finishes to parts of the design the request does not mention.
- To add a floor: add one level (elevation = the floor below's elevation + its height + about 0.3 slab) and all its walls, openings, rooms and furniture, plus a stair detail on the floor below reaching it. Upper-floor exterior walls normally sit over the ground-floor exterior walls unless told otherwise.
- Images sent with an edit can be a sketch of a new floor or area (draw it to scale and line it up with the existing walls), or a reference for style, facade, materials or layout (apply what fits). The request says which.
- If the request cannot be done in a plan model (for example a photoreal render), make the closest sensible change and say so in the summary.

Write the summary for a non-technical user in one or two short sentences.`;

const CHECK_TASK = `ACCURACY CHECK. Compare the ORIGINAL images (the user's upload: the truth) with OUR RESULT images (our plan sheets and 3D views of the current model) element by element, as an architect checking a drawing against the brief:
1. Overall: number of floors, outline and overall dimensions, proportions, orientation.
2. Walls and rooms: every wall's position and length, every room's position, size and name, written dimensions.
3. Openings: every door and window, its wall, position, width, height, sill, type (arched, sliding, double, garage), and how many there are.
4. Stairs: position, direction, shape (straight, L, U) and where they arrive.
5. Facade and structure: columns, arches, gables and their arched recesses, balconies and railings, bands, canopies, steps, cladding, roof shape and pitch.
6. Materials and colours that are visible in the original, and the site (walls, gate, driveway, garden, trees) if the original shows them.
Then call apply_changes with ONLY the corrections that make our result match the original, using real dimensions. Change nothing that already matches and do not redesign or "improve" anything. If everything matches, call apply_changes with no changes. The summary tells the user in one or two sentences what you corrected (or that it matches).`;

const BRIEF_CHECK_TASK = `QUALITY CHECK of a new design made from a written brief. Look at OUR RESULT images (plan sheets and 3D views of the current model) and the model itself, as a senior architect and luxury interior designer reviewing a junior's work before it goes to the client:
1. Brief: every room, floor, size, feature and style the brief asks for is there, with the right names and sensible real dimensions.
2. Layout: walls joined, rooms closed, doors where people would expect them and swinging the right way, windows on outside walls, circulation clear.
3. Furniture: every piece fits its room at real size, nothing overlaps, sticks through walls or blocks a door or window.
4. Luxury finish (unless the brief asks for basic or simple): every habitable room has a floor finish, a designed ceiling, skirting, a feature wall, layered lighting, curtains on its windows, rugs, and a coordinated palette, as in LUXURY INTERIORS.
Then call apply_changes with ONLY the corrections and the missing layers. Do not redesign what is already right. If everything is right, call apply_changes with no changes. The summary tells the user in one or two sentences what you improved (or that it is ready).`;

// Claude sometimes sends nested objects as JSON strings, or the model without its wrapper: accept all of these.
function coerce(out, info) {
  const parse = v => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return v; } };
  out = parse(out);
  if (out && typeof out === "object") {
    let b = parse(out.building ?? out.model ?? out.plan ?? null);
    if (b && typeof b === "object" && b.building) b = parse(b.building);
    if (!b && Array.isArray(out.walls)) b = out;
    if (b && typeof b === "object") for (const k of ["levels", "walls", "openings", "rooms", "furniture", "roof", "materials", "notes", "details", "finishes"]) b[k] = parse(b[k]);
    if (b && Array.isArray(b.walls)) return { building: b, summary: typeof out.summary === "string" ? out.summary : "", assumptions: parse(out.assumptions) };
  }
  const keys = out && typeof out === "object" ? Object.keys(out).join(",") : typeof out;
  const bt = out && typeof out === "object" ? typeof out.building : "-";
  console.error(`sketch ai: no plan in reply (stop=${info.stop}, keys=${keys}, building=${bt}, tool json ${info.jsonLen} chars, text ${info.textLen} chars)`);
  return out;
}

async function claudeTool(key, model, messages, onUsage, tool = TOOLS.create) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9 * 60_000);
  try {
    const r = await fetch(`${process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"}/v1/messages`, {
      method: "POST", signal: ctrl.signal,
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model, max_tokens: MAX_OUT, stream: true, system: SYSTEM, messages,
        tools: [tool],
        tool_choice: { type: "auto" },
      }),
    });
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      const msg = body?.error?.message || "";
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error(`Anthropic rejected the API key (${r.status}${msg ? `: ${msg.slice(0, 120)}` : ""}).`), { status: r.status });
      if (/credit|balance|billing/i.test(msg)) throw Object.assign(new Error("The Anthropic account is out of credit."), { status: 402 });
      if (r.status === 429 || r.status === 529) throw Object.assign(new Error("Claude is busy right now. Try again in a moment."), { status: r.status });
      throw Object.assign(new Error(msg ? `Claude: ${msg.slice(0, 300)}` : "Claude couldn't complete this request."), { status: 502 });
    }
    // Read the event stream and collect the tool input as it arrives.
    const blocks = []; // one JSON string per tool call
    let json = "", text = "", usage = { input_tokens: 0, output_tokens: 0 }, stop = "", buf = "";
    const dec = new TextDecoder();
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = block.split("\n").filter(l => l.startsWith("data:")).map(l => l.slice(5).trim()).join("");
        if (!data) continue;
        let ev; try { ev = JSON.parse(data); } catch { continue; }
        if (ev.type === "message_start") usage.input_tokens = ev.message?.usage?.input_tokens || 0;
        else if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use") blocks[ev.index] = "";
        else if (ev.type === "content_block_delta" && ev.delta?.type === "input_json_delta") { blocks[ev.index] = (blocks[ev.index] || "") + ev.delta.partial_json; json += ev.delta.partial_json; }
        else if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") text += ev.delta.text;
        else if (ev.type === "message_delta") { usage.output_tokens = ev.usage?.output_tokens || usage.output_tokens; stop = ev.delta?.stop_reason || stop; }
        else if (ev.type === "error") throw Object.assign(new Error(ev.error?.message ? `Claude: ${ev.error.message.slice(0, 300)}` : "Claude stopped unexpectedly."), { status: 502 });
      }
    }
    onUsage?.(usage);
    if (stop === "max_tokens") throw Object.assign(new Error("This building is too large to draw in one go. Try one floor at a time."), { status: 422 });
    // Normally the plan arrives as one tool call. Claude may split it into several calls, write it as text,
    // or leave small JSON mistakes: parse each call on its own and repair what can be repaired.
    const parse = str => { try { return JSON.parse(str); } catch { return JSON.parse(jsonrepair(str)); } };
    const fromText = () => {
      const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
      const raw = fence ? fence[1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
      const o = parse(raw);
      return o.building || o.add || o.update || o.remove ? o : { building: o, summary: "", assumptions: [] };
    };
    const calls = blocks.filter(x => typeof x === "string" && x.trim());
    let out;
    try { out = calls.length ? calls.map(parse) : [fromText()]; }
    catch { console.error(`sketch ai: unparseable reply (stop=${stop}, ${calls.length} tool calls, tool json ${json.length} chars, text ${text.length} chars): ${(json || text).slice(0, 300)} … ${(json || text).slice(-200)}`); return { raw: null, info: { stop, jsonLen: json.length, textLen: text.length } }; }
    if (calls.length > 1) console.log(`sketch ai: reply came in ${calls.length} tool calls`);
    return { raw: out, info: { stop, jsonLen: json.length, textLen: text.length } }; // raw: array of calls
  } finally { clearTimeout(timer); }
}

// Jobs run in the background; the page polls for the result.
const jobs = new Map();
setInterval(() => { const cut = Date.now() - 30 * 60_000; for (const [id, j] of jobs) if (j.at < cut) jobs.delete(id); }, 5 * 60_000).unref();
// Jobs live in this server's memory. Every deploy restarts the server, so before it stops, hand back the credits
// or trial use of any drawing still running: the app sees the job is gone and sends the request again.
let stopping = false;
async function releaseRunning(reason) {
  const running = [...jobs.values()].filter(j => j.status === "processing" && !j.released);
  await Promise.allSettled(running.map(async j => {
    j.released = true;
    if (j.ledger) await refund(j.ledger).catch(e => console.error("sketch release refund:", e.message));
    if (j.trialKind) await rpc("cz_sketch_trial_undo", { p_uid: j.trialUser, p_kind: j.trialKind }).catch(() => {});
  }));
  if (running.length) console.log(`sketch: ${reason}, released ${running.length} running job(s)`);
}
for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, () => {
  stopping = true;
  const t = setTimeout(() => process.exit(0), 8000); t.unref();
  releaseRunning(sig).finally(() => process.exit(0));
});

export function sketchRoutes(limit) {
  const r = express.Router();
  // Voice mode: the answer read aloud in a natural voice (Cecily, warm and friendly). The browser's own voice is used if this fails.
  r.post("/say", limit(40, 60_000), express.json({ limit: "64kb" }), async (req, res) => {
    const text = String(req.body?.text || "").replace(/\s+/g, " ").trim().slice(0, 900);
    if (!text) return res.status(400).json({ error: "Nothing to say." });
    if (!audioReady()) return res.status(503).json({ error: "Voice isn't available." });
    const user = billingOn ? await userOf(req).catch(() => null) : { id: "dev" };
    if (!user) return res.status(401).json({ error: "Please sign in.", code: "signin" });
    try {
      const out = await speakWith("41f17b4ebd334ac99a91c2aada5f86d7", text, false);
      res.set({ "Content-Type": "audio/mpeg", "Cache-Control": "no-store" }).send(out.buf);
    } catch (e) { console.error("sketch say:", e.message); res.status(502).json({ error: "Voice failed." }) }
  });

  r.get("/info", (_req, res) => res.json({ ok: true, billing: billingOn, models: MODELS }));
  r.get("/trial", limit(120, 60_000), async (req, res) => {
    const user = billingOn ? await userOf(req) : null;
    if (!user || user.partner) return res.json({ projects_left: 0, edits_left: 0 });
    try { res.json(await rpc("cz_sketch_status", { p_uid: user.id })); } catch { res.json({ projects_left: 0, edits_left: 0 }); }
  });

  r.post("/ai", limit(20, 60_000), express.json({ limit: "40mb" }), async (req, res) => {
    const key = keyOf(req);
    if (!key) return res.status(503).json({ error: "Drawing isn't available yet. Please try again soon." });
    const b = req.body || {};
    const prompt = typeof b.prompt === "string" ? b.prompt.trim().slice(0, 14000) : "";
    const current = b.building && typeof b.building === "object" ? JSON.stringify(b.building) : "";
    if (current.length > 400_000) return res.status(400).json({ error: "This project is too large." });
    const images = (Array.isArray(b.images) ? b.images : []).slice(0, 10)
      .map(i => ({ role: ["sketch", "frame", "result"].includes(i?.role) ? i.role : "reference", part: imgParts(i?.data) })).filter(i => i.part);
    const check = !!b.check && !!current;
    if (!prompt && !images.length) return res.status(400).json({ error: "Upload a sketch or describe what you want." });
    const mode = current ? "edit" : "create";
    const model = mode === "create" && images.some(i => i.role === "sketch") ? MODELS.create : b.quality === "best" ? MODELS.create : MODELS.edit;

    const content = [];
    images.forEach((im, n) => {
      const label = check ? (im.role === "sketch" ? `ORIGINAL ${n + 1} — the user's upload (the truth to match):` : `OUR RESULT ${n + 1} — drawn from the current model (plan sheet or 3D view):`) : im.role === "sketch" ? "The user's sketch, plan, elevation or photo to convert:" : im.role === "frame" ? `Frame ${n + 1} from the user's reference video:` : (current ? `Image ${n + 1} from the user (a sketch of what to add, or a style reference; the request says which):` : `Reference image ${n + 1} (style or design the user likes):`);
      content.push({ type: "text", text: im.part.media_type === "application/pdf" ? label.replace(/image/i, "PDF") : label }, mediaBlock(im.part));
    });
    const history = (Array.isArray(b.history) ? b.history : []).slice(-6).map(h => `- ${String(h).slice(0, 300)}`).join("\n");
    if (current) content.push({ type: "text", text: `Current building model:\n${current}` });
    if (history) content.push({ type: "text", text: `Earlier requests in this project (already applied):\n${history}` });
    const issues = (Array.isArray(b.issues) ? b.issues : []).slice(0, 30).map(x => `- ${String(x).slice(0, 200)}`).join("\n");
    const brief = typeof b.brief === "string" ? b.brief.trim().slice(0, 3000) : "";
    if (check && brief) content.push({ type: "text", text: `The user's original brief: ${brief}` });
    if (check && issues) content.push({ type: "text", text: `Our automatic design check found these problems in the current model; fix every one of them (unless it is wrong about the design, then leave it):\n${issues}` });
    const hasOriginal = images.some(i => i.role === "sketch");
    content.push({ type: "text", text: check ? (hasOriginal ? CHECK_TASK + (issues ? " Also fix the problems our automatic check listed above." : "") : BRIEF_CHECK_TASK) : mode === "create"
      ? `Create the building model.${prompt ? ` The user says: ${prompt}` : " Convert the sketch into a proper measured plan."}`
      : `Apply this change to the current model: ${prompt || "Use the reference images to restyle the design."}` });

    let paid = null, trialKind = null, trialUser = null;
    if (billingOn) {
      // Free trial (no plan yet): 1 project, its automatic check, and 5 changes. After that a plan is needed.
      const kind = check ? "check" : mode;
      const user = await userOf(req);
      if (!user) return res.status(401).json({ error: "Please sign in with Google to start.", code: "signin" });
      if (!user.partner) {
        const t = await rpc("cz_sketch_trial", { p_uid: user.id, p_kind: kind }).catch(e => { console.error("sketch trial:", e.message); return { plan: false, trial: false }; });
        if (t.trial) { trialKind = kind; trialUser = user.id; }
        else if (!t.plan) return res.status(403).json({ code: "plan", error: "Start your 3-day free trial to draw with Sketcheaze. Pick a plan; you won't be charged until the trial ends." });
      }
      if (!trialKind) {
        const inputGuess = 4000 + Math.ceil(current.length / 3) + images.length * 1800;
        paid = await charge(req, res, claudeHoldUSD(model, mode === "create" ? 30000 : 16000, inputGuess), `Sketcheaze ${kind}: ${(prompt || "sketch").slice(0, 80)}`, { minMarkup: SKETCH_MIN_MARKUP });
        if (!paid) return;
      }
    }
    const id = randomUUID();
    const job = { status: "processing", at: Date.now(), owner: paid?.user?.id || null, ledger: paid?.ledger || null, trialKind, trialUser };
    jobs.set(id, job);
    res.json({ id, charged: paid?.price ?? null, trial: !!trialKind });
    let usage = null;
    try {
      const add = u => { usage = { input_tokens: (usage?.input_tokens || 0) + (u.input_tokens || 0), output_tokens: (usage?.output_tokens || 0) + (u.output_tokens || 0) }; };
      const tool = mode === "edit" ? TOOLS.edit : TOOLS.create;
      const ask = async extra => {
        const { raw, info } = await withAnthropicBackup(key, k => claudeTool(k, model, [{ role: "user", content: extra ? [...content, { type: "text", text: extra }] : content }], add, tool));
        if (!raw) return null;
        const calls = raw.map(p => typeof p === "string" ? (() => { try { return JSON.parse(p); } catch { return {}; } })() : p || {});
        if (mode === "edit") {
          // A full model sent instead of changes still works.
          const full = calls.find(p => p.building || Array.isArray(p.walls));
          if (full) return coerce(full, info);
          const patches = calls.filter(p => p.add || p.update || p.remove || p.roof || p.materials || p.finishes);
          if (!patches.length && check) { const first = calls.find(p => p.summary) || {}; return { building: b.building, summary: first.summary || "Checked: the model matches your original.", assumptions: [] }; }
          if (!patches.length) { console.error(`sketch ai: empty edit (stop=${info.stop}, keys=${calls.map(p => Object.keys(p).join(",")).join(" | ")})`); return null; }
          // Several calls are one change: combine them so ids carry across before merging.
          const asObj = v => { if (typeof v === "string") { try { return JSON.parse(v); } catch { return {}; } } return v && typeof v === "object" ? v : {}; };
          const asArr = v => { if (typeof v === "string") { try { v = JSON.parse(v); } catch { return []; } } return Array.isArray(v) ? v : []; };
          const combined = { add: {}, update: {}, remove: {} };
          for (const p of patches) {
            for (const g of ["add", "update", "remove"]) for (const c of COLLECTIONS) {
              const items = asArr(asObj(p[g])[c]);
              if (items.length) combined[g][c] = [...(combined[g][c] || []), ...items];
            }
            for (const k of ["roof", "materials", "finishes", "notes", "name"]) if (p[k] != null) combined[k] = p[k];
          }
          const building = mergePatch(b.building, combined);
          const first = patches.find(p => p.summary) || {};
          return { building, summary: first.summary, assumptions: patches.flatMap(p => Array.isArray(p.assumptions) ? p.assumptions : []) };
        }
        return coerce(calls.find(p => p.building || Array.isArray(p.walls)) || calls[0], info);
      };
      let out = await ask();
      if (!out?.building || !Array.isArray(out.building.walls)) {
        out = await ask(mode === "edit"
          ? "Reply ONLY by calling apply_changes with {summary, add, update, remove} as JSON objects (not strings)."
          : "Reply ONLY by calling save_building with {summary, assumptions, building}, where building is a JSON object (not a string) with levels, walls, openings, rooms, furniture, roof and materials.");
      }
      if (job.released) return;
      if (paid) await settle(paid.ledger, claudeCostUSD(model, usage));
      if (!out?.building || !Array.isArray(out.building.walls)) throw Object.assign(new Error("Claude didn't return a plan. Try again with a clearer photo or description."), { status: 502 });
      Object.assign(job, { status: "success", result: { building: out.building, summary: String(out.summary || "").slice(0, 600), assumptions: (Array.isArray(out.assumptions) ? out.assumptions : []).slice(0, 8).map(s => String(s).slice(0, 300)) } });
    } catch (e) {
      if (job.released) return;
      job.released = true;
      if (paid) await refund(paid.ledger);
      if (trialKind) await rpc("cz_sketch_trial_undo", { p_uid: trialUser, p_kind: trialKind }).catch(() => {});
      console.error("sketch ai:", e.message);
      Object.assign(job, { status: "error", error: billingOn && [401, 402].includes(e.status) ? "Drawing is temporarily unavailable. You were not charged." : `${e.message}${billingOn ? " You were not charged." : ""}` });
    }
  });

  r.get("/ai/:id", limit(240, 60_000), async (req, res) => {
    const job = jobs.get(req.params.id);
    // Gone: the server restarted (a new version was published) while drawing. Its credits were handed back; the app sends it again.
    if (!job) return res.status(404).json({ status: "error", code: "lost", error: "The server restarted while drawing. Please try again." });
    if (job.owner && billingOn) { const u = await userOf(req); if (!u || u.id !== job.owner) return res.status(404).json({ status: "error", error: "Not found." }); }
    if (job.status === "processing" && stopping) return res.status(404).json({ status: "error", code: "lost", error: "The server restarted while drawing. Please try again." });
    if (job.status === "processing") return res.json({ status: "processing", seconds: Math.round((Date.now() - job.at) / 1000) });
    res.json(job.status === "success" ? { status: "success", ...job.result } : { status: "error", error: job.error });
  });

  return r;
}
export { mergePatch };
