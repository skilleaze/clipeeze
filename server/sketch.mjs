// Sketcheaze: Claude reads a sketch (or an existing building model plus a request)
// and returns a complete building model through a forced tool call.
// Charged through the shared Clipeazy wallet like every other studio feature.
import express from "express";
import { jsonrepair } from "jsonrepair";
import { randomUUID } from "node:crypto";
import { billingOn, platform, charge, settle, refund, claudeCostUSD, claudeHoldUSD, userOf, withAnthropicBackup } from "./billing.mjs";

const MODELS = {
  create: process.env.SKETCH_MODEL_CREATE || "claude-opus-5-5",
  edit: process.env.SKETCH_MODEL_EDIT || "claude-sonnet-5-5",
};
const MAX_OUT = 48000;

const keyOf = req => {
  if (billingOn) return platform.anthropic || null;
  const k = req.get("x-anthropic-key")?.trim() || (process.env.SKETCH_DEV === "1" ? process.env.ANTHROPIC_API_KEY : "") || "";
  return /^sk-ant-[A-Za-z0-9_\-]{20,300}$/.test(k) ? k : null;
};
const imgParts = uri => { const m = /^data:(image\/(?:png|jpe?g|webp|gif)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(uri || ""); return m ? { media_type: m[1].replace("jpg", "jpeg"), data: m[2] } : null; };
const mediaBlock = part => part.media_type === "application/pdf" ? { type: "document", source: { type: "base64", ...part } } : { type: "image", source: { type: "base64", ...part } };
const FINISHES = ["plaster", "smooth", "stone", "stone-clean", "brick", "wood", "walnut", "granite", "marble", "concrete", "tile", "charcoal", "metal", "gold", "glass", "roof-tile", "metal-roof", "shingle", "pavers", "pavers-dark", "herringbone", "gravel", "grass", "water", "deck", "led"];
const DETAIL_TYPES = ["column", "band", "arch", "gable", "balcony", "railing", "slab", "pergola", "steps", "cladding", "fence", "gate", "paving", "lawn", "pool", "tree", "palm", "shrub", "hedge", "car", "light", "box", "cylinder"];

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
          id: { type: "string" }, level: { type: "string" }, name: { type: "string" }, polygon: { type: "array", items: pt }, floor: { type: "string", description: "Optional #rrggbb floor colour." } } } },
        furniture: { type: "array", items: { type: "object", required: ["id", "level", "type", "x", "y", "w", "d"], properties: {
          id: { type: "string" }, level: { type: "string" }, type: { type: "string" }, x: { type: "number" }, y: { type: "number" },
          w: { type: "number" }, d: { type: "number" }, h: { type: "number" }, rotation: { type: "number" } } } },
        roof: { type: "object", required: ["type"], properties: {
          type: { type: "string", enum: ["flat", "gable", "hip", "none"] }, pitch: { type: "number" }, overhang: { type: "number" },
          ridge: { type: "string", enum: ["x", "y"] }, material: { type: "string" }, outline: { type: "array", items: pt } } },
        materials: { type: "object", properties: Object.fromEntries(["exteriorWall", "interiorWall", "floor", "roof", "frame", "glass", "door", "ground"].map(k => [k, { type: "string" }])) },
        finishes: { type: "object", description: "Surface finishes drawn with real texture (colours in materials tint them).", properties: Object.fromEntries(["exteriorWall", "roof", "floor", "ground", "frame"].map(k => [k, { type: "string", enum: FINISHES }])) },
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
- Furniture: x, y is the CENTRE; w is the width (left–right as seen from the front), d the depth; rotation in degrees counter-clockwise. At rotation 0 the back of the item faces north (+y), so a bed at rotation 0 has its headboard on its north side. Use rotation 90 for back facing west, 180 back facing south, -90 back facing east. Always place items fully inside their room, against walls where sensible, clear of doors and door swings. Use types like: bed, sofa, armchair, coffee table, dining table, desk, chair, tv unit, wardrobe, kitchen counter, kitchen island, wc, vanity sink, shower, bathtub, stairs, car, parking, plant, tree, pool, rug. Furnish every room sensibly unless the user asks for an empty plan. Stairs on every level they connect, same position.
- Roof: flat (default for modern Gulf villas), gable or hip with pitch in degrees and overhang. Optional outline polygon for the roof footprint (outside faces of the exterior walls) when the building is not a rectangle.
- Materials are #rrggbb colours: exteriorWall, interiorWall, floor, roof, frame (window frames), glass, door, ground. Choose realistic, tasteful colours that match the requested style. Individual walls and room floors may override them.

READING A SKETCH, PLAN, ELEVATION, PDF OR PHOTO
- First work out the scale. On a plan or PDF drawing, find a written dimension (a room size, the plot frontage, a scale bar) and measure everything else against it. On an elevation, use the floor-to-floor height or a door (2.1 m). On a photo of a real house, use standard references: a door 2.1 m high, a step 0.15 m, a car 4.5 m long and 1.5 m high, a person 1.7 m, floor-to-floor 3.0–3.3 m; count bays and columns and keep their proportions.
- Build the massing first (levels, exterior walls, slabs), then place every opening exactly where it is, then add every visible architectural feature as details, then the site. Keep the original proportions and positions; do not simplify a distinctive facade into a plain box.
- A photo or elevation shows only the outside: draw the exterior accurately, add sensible inner walls and rooms only if asked or if a plan is also given, and say what you assumed.
- Read every written dimension and room label carefully and honour them exactly. Hand-drawn lines are wobbly: straighten them, square the corners, and snap positions to sensible values (usually 0.05 m) while keeping the written numbers.
- If dimensions are missing, infer them from the written ones, from proportions, and from normal room sizes, and list what you assumed in "assumptions".
- Keep the sketch's orientation (top of the page = north) unless the user says otherwise.
- If a photo shows several floors, create one level per floor.

DETAILS: MAKING THE 3D MATCH THE REAL BUILDING
The 3D is drawn from the model with real textures and lighting, so describe the building as an architect would build it. Use details for everything that is not a wall, opening, room or furniture. Every detail has a level; heights (z) count from that level's floor, except site details (paving, lawn, pool, tree, palm, shrub, hedge, car, fence, gate) whose z counts from the ground (0). Plan points are in the same metres as the walls.
- column: at, height, width (0.25–0.45), style "square" | "round" | "round taper" | "plain" (no capital), rise = stone base height (0 = none), finish. Verandah and portico columns, upper-floor columns, carport posts.
- band: a→b line, z, height, depth: slab edges, fascia boards, cornices, string courses, LED strips (finish led, light true). side left/right puts it on that side of the line.
- arch: a→b span between column faces, z = underside of the beam above, rise, depth: arched openings between columns.
- gable: a→b = the gable's front eave line, z = eave height, rise = apex above the eave, depth = how far the ridge runs back, arch = radius of an arched recess in the gable face (0 = none), thickness = overhang. Use one gable per visible gable end, including small ones over entrances; pair with roof type "none" when the whole roof is made of gables and slabs.
- balcony: polygon of the balcony floor (or a→b along the wall + depth), z, railing style "glass" | "metal" | "balusters" | "wood" | "solid", height. Railings are added on the open edges.
- railing: a→b, z, height, style. slab: polygon, z = top, thickness: porch roofs, canopies, verandah and roof slabs that overhang, carport roofs (light true adds downlights). pergola: polygon, z.
- steps: a→b = the top front edge, rise = total height, count, depth per tread; they go away from the building unless side says otherwise.
- cladding: a→b on a wall face, z, height, finish (stone, brick, wood, marble): feature walls, stone entrances.
- fence: a→b compound wall, height, style "plaster" | "stone" | "brick" | "slats" | "metal". gate: a→b, height, style "slats" | "bars" | "solid".
- paving (finish pavers, pavers-dark, herringbone, stone-clean, gravel, deck, concrete), lawn, pool: polygons on the ground. tree (style round | conifer | frangipani), palm, shrub (radius), hedge (a→b): landscape. car: at, rotation (direction the nose points, degrees from east), style sedan | suv, color.
- light: at, z, style "spot" (up-light), "bollard", "pole", "wall": lights that glow in the night view.
- box / cylinder: anything else (chimneys, planters, pillars, water tanks, gate piers, lintels): box takes a polygon, or a→b with width, or at with width, depth and rotation; z and height.
- Finishes give real texture: plaster, smooth, stone, stone-clean, brick, wood, walnut, granite, marble, concrete, tile, charcoal, metal, gold, glass, roof-tile, metal-roof, shingle, pavers, pavers-dark, herringbone, gravel, grass, water, deck, led. Set building finishes (exteriorWall, roof, floor, ground, frame) and per-wall or per-detail finish where the material changes. Colours tint the finish.
- Openings: set arch true for round-headed windows and doors, mullions and transom for glazing bars, and place side windows of a window group as separate openings.
- From a photo or elevation, capture every visible feature this way: columns with bases and capitals, arches, gables and their arched recesses, slab edges and fascia bands, balconies and railing type, cladding, steps, plinth, canopies, and the visible site (paving, lawn, walls, gate, trees, parked cars). From a plan, add the site features it shows (plot boundary wall, driveway, garden, pool, car porch). A model with only walls and openings looks like a box; a good one has 30–150 details.

EDITING
- When you receive a current model and a request, call apply_changes with ONLY what changes: new elements in add (with new unique ids), changed elements in update (the id plus only the changed fields), and ids to delete in remove. Never repeat unchanged elements. Keep the plan valid: walls joined, openings inside walls, rooms closed, furniture inside rooms.
- To add a floor: add one level (elevation = the floor below's elevation + its height + about 0.3 slab) and all its walls, openings, rooms and furniture, plus stairs at the same position on both levels. Upper-floor exterior walls normally sit over the ground-floor exterior walls unless told otherwise.
- Images sent with an edit can be a sketch of a new floor or area (draw it to scale and line it up with the existing walls), or a reference for style, facade, materials or layout (apply what fits). The request says which.
- If the request cannot be done in a plan model (for example a photoreal render), make the closest sensible change and say so in the summary.

Write the summary for a non-technical user in one or two short sentences.`;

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

export function sketchRoutes(limit) {
  const r = express.Router();

  r.get("/info", (_req, res) => res.json({ ok: true, billing: billingOn, models: MODELS }));

  r.post("/ai", limit(20, 60_000), express.json({ limit: "40mb" }), async (req, res) => {
    const key = keyOf(req);
    if (!key) return res.status(503).json({ error: "Drawing isn't available yet. Please try again soon." });
    const b = req.body || {};
    const prompt = typeof b.prompt === "string" ? b.prompt.trim().slice(0, 6000) : "";
    const current = b.building && typeof b.building === "object" ? JSON.stringify(b.building) : "";
    if (current.length > 400_000) return res.status(400).json({ error: "This project is too large." });
    const images = (Array.isArray(b.images) ? b.images : []).slice(0, 8)
      .map(i => ({ role: i?.role === "sketch" ? "sketch" : i?.role === "frame" ? "frame" : "reference", part: imgParts(i?.data) })).filter(i => i.part);
    if (!prompt && !images.length) return res.status(400).json({ error: "Upload a sketch or describe what you want." });
    const mode = current ? "edit" : "create";
    const model = mode === "create" && images.some(i => i.role === "sketch") ? MODELS.create : b.quality === "best" ? MODELS.create : MODELS.edit;

    const content = [];
    images.forEach((im, n) => {
      const label = im.role === "sketch" ? "The user's sketch, plan, elevation or photo to convert:" : im.role === "frame" ? `Frame ${n + 1} from the user's reference video:` : (current ? `Image ${n + 1} from the user (a sketch of what to add, or a style reference; the request says which):` : `Reference image ${n + 1} (style or design the user likes):`);
      content.push({ type: "text", text: im.part.media_type === "application/pdf" ? label.replace(/image/i, "PDF") : label }, mediaBlock(im.part));
    });
    const history = (Array.isArray(b.history) ? b.history : []).slice(-6).map(h => `- ${String(h).slice(0, 300)}`).join("\n");
    if (current) content.push({ type: "text", text: `Current building model:\n${current}` });
    if (history) content.push({ type: "text", text: `Earlier requests in this project (already applied):\n${history}` });
    content.push({ type: "text", text: mode === "create"
      ? `Create the building model.${prompt ? ` The user says: ${prompt}` : " Convert the sketch into a proper measured plan."}`
      : `Apply this change to the current model: ${prompt || "Use the reference images to restyle the design."}` });

    let paid = null;
    if (billingOn) {
      const inputGuess = 4000 + Math.ceil(current.length / 3) + images.length * 1800;
      paid = await charge(req, res, claudeHoldUSD(model, mode === "create" ? 30000 : 16000, inputGuess), `Sketcheaze ${mode}: ${(prompt || "sketch").slice(0, 80)}`);
      if (!paid) return;
    }
    const id = randomUUID();
    const job = { status: "processing", at: Date.now(), owner: paid?.user?.id || null };
    jobs.set(id, job);
    res.json({ id, charged: paid?.price ?? null });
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
      if (paid) await settle(paid.ledger, claudeCostUSD(model, usage));
      if (!out?.building || !Array.isArray(out.building.walls)) throw Object.assign(new Error("Claude didn't return a plan. Try again with a clearer photo or description."), { status: 502 });
      Object.assign(job, { status: "success", result: { building: out.building, summary: String(out.summary || "").slice(0, 600), assumptions: (Array.isArray(out.assumptions) ? out.assumptions : []).slice(0, 8).map(s => String(s).slice(0, 300)) } });
    } catch (e) {
      if (paid) await refund(paid.ledger);
      console.error("sketch ai:", e.message);
      Object.assign(job, { status: "error", error: billingOn && [401, 402].includes(e.status) ? "Drawing is temporarily unavailable. You were not charged." : `${e.message}${billingOn ? " You were not charged." : ""}` });
    }
  });

  r.get("/ai/:id", limit(240, 60_000), async (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ status: "error", error: "This request expired. Please try again." });
    if (job.owner && billingOn) { const u = await userOf(req); if (!u || u.id !== job.owner) return res.status(404).json({ status: "error", error: "Not found." }); }
    if (job.status === "processing") return res.json({ status: "processing", seconds: Math.round((Date.now() - job.at) / 1000) });
    res.json(job.status === "success" ? { status: "success", ...job.result } : { status: "error", error: job.error });
  });

  return r;
}
export { mergePatch };
