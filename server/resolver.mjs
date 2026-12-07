// Turns a simple studio choice (aspect, quality, duration, frames…) into a
// Runware task that is valid for that model's official JSON schema.
// Every candidate is validated with Ajv before it is sent, so the UI can stay
// simple while each model keeps its own sizing and duration rules.
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const ajv = new Ajv2020({ strict: false, allErrors: false, validateFormats: true });
addFormats(ajv);
const compiled = new Map();
export function validator(model) {
  if (!compiled.has(model.id)) compiled.set(model.id, ajv.compile(model.schema));
  return compiled.get(model.id);
}

export const ASPECTS = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1, "4:3": 4 / 3, "3:4": 3 / 4, "21:9": 21 / 9 };
export const VIDEO_TIERS = ["480p", "720p", "1080p", "4K"];
export const IMAGE_TIERS = ["1K", "2K", "4K"];
const DURATION_CANDIDATES = [3, 4, 5, 6, 8, 10, 12, 15, 20, 30];

function tierOf(kind, w, h) {
  if (kind === "video") {
    const s = Math.min(w, h);
    return s < 600 ? "480p" : s < 900 ? "720p" : s < 1600 ? "1080p" : "4K";
  }
  const mp = (w * h) / 1e6;
  return mp < 2 ? "1K" : mp < 6 ? "2K" : "4K";
}

/** Collect every explicit width/height pair a schema allows. */
function explicitPairs(node, out = []) {
  if (Array.isArray(node)) { node.forEach(n => explicitPairs(n, out)); return out; }
  if (!node || typeof node !== "object") return out;
  const p = node.properties;
  if (p && p.width && p.height && "const" in p.width && "const" in p.height) out.push([p.width.const, p.height.const]);
  for (const v of Object.values(node)) if (typeof v === "object") explicitPairs(v, out);
  return out;
}

function synthesizedPairs(kind) {
  const out = [];
  const shorts = kind === "video" ? [480, 720, 1080, 2160] : [1024, 1536, 2048, 2880];
  for (const r of Object.values(ASPECTS)) for (const s of shorts) for (const m of [64, 32, 16, 8]) {
    const round = v => Math.max(m, Math.round(v / m) * m);
    let w, h;
    if (kind === "video") { if (r >= 1) { h = s; w = round(s * r); } else { w = s; h = round(s / r); } }
    else { const area = s * s; w = round(Math.sqrt(area * r)); h = round(Math.sqrt(area / r)); }
    out.push([w, h]);
  }
  return out;
}

export function pairsFor(model) {
  const explicit = explicitPairs(model.schema.allOf || []);
  const all = explicit.length ? explicit : synthesizedPairs(model.kind);
  const seen = new Set();
  return all.filter(([w, h]) => { const k = `${w}x${h}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

function pairFor(model, aspect, tier) {
  const target = ASPECTS[aspect];
  if (!target) return [];
  return pairsFor(model)
    .filter(([w, h]) => Math.abs(w / h - target) / target < 0.04 && tierOf(model.kind, w, h) === tier);
}

const PLACEHOLDER_IMAGE = "https://example.com/frame.png";

function audioPatches(model, audio) {
  const p = model.schema.properties;
  const patches = [];
  if (p.settings?.properties?.audio) patches.push({ settings: { audio } });
  if (p.providerSettings?.properties?.google?.properties?.generateAudio) patches.push({ providerSettings: { google: { generateAudio: audio } } });
  if (p.providerSettings?.properties?.klingai?.properties?.sound) patches.push({ providerSettings: { klingai: { sound: audio } } });
  return patches;
}

/**
 * choice: { prompt, aspect, tier, duration, startImage, endImage, refImages[], audio, count }
 * Returns { task } or { error }.
 */
export function buildTask(model, choice, taskUUID) {
  const props = model.schema.properties;
  const base = { taskType: model.operation, taskUUID, model: model.air };
  if (choice.prompt) base.positivePrompt = choice.prompt;
  if (props.includeCost) base.includeCost = true;
  if (props.deliveryMethod) base.deliveryMethod = "async";
  if (choice.count && choice.count > 1 && props.numberResults) base.numberResults = choice.count;
  if (model.kind === "video" && choice.duration && props.duration) base.duration = choice.duration;

  const inputs = {};
  if (choice.startImage || choice.endImage) {
    const frames = [];
    if (choice.startImage) frames.push({ image: choice.startImage, frame: "first" });
    if (choice.endImage) frames.push({ image: choice.endImage, frame: "last" });
    inputs.frameImages = frames;
  }
  if (choice.refImages?.length) inputs.referenceImages = choice.refImages;
  if (Object.keys(inputs).length) base.inputs = inputs;

  const sizeVariants = [];
  for (const [w, h] of pairFor(model, choice.aspect, choice.tier)) sizeVariants.push({ width: w, height: h });
  if (choice.tier && props.resolution?.enum?.includes(choice.tier)) {
    sizeVariants.push({ resolution: choice.tier });
    for (const [w, h] of pairFor(model, choice.aspect, choice.tier)) sizeVariants.push({ resolution: choice.tier, width: w, height: h });
  }
  sizeVariants.push({});

  const audioVariants = typeof choice.audio === "boolean" ? [...audioPatches(model, choice.audio), {}] : [{}];
  const draft = choice.draft && props.settings?.properties?.draft ? { settings: { draft: true } } : null;
  const validate = validator(model);
  for (const size of sizeVariants) for (const audio of audioVariants) {
    const task = deepMerge(deepMerge(structuredClone(base), size), audio);
    if (draft) deepMerge(task, draft);
    if (validate(task)) return { task, honored: { aspect: "width" in size, tier: "width" in size || "resolution" in size } };
  }
  return { error: choice.draft ? "Draft mode doesn't support these settings here (Seedance 2.5 drafts need 480p). Try 480p or turn Draft off." : "This combination isn't supported by this model. Try another duration, quality or aspect ratio." };
}

function deepMerge(a, b) {
  for (const [k, v] of Object.entries(b)) {
    if (v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object") deepMerge(a[k], v);
    else a[k] = v;
  }
  return a;
}

/** Work out which simple options actually produce a valid request for a model. */
export function studioOptions(model) {
  const tiers = model.kind === "video" ? VIDEO_TIERS : IMAGE_TIERS;
  const props = model.schema.properties;
  const dur = props.duration;
  let durations = [];
  if (model.kind === "video" && dur) {
    const branches = [dur, ...(dur.oneOf || []), ...(dur.anyOf || [])];
    const set = new Set();
    for (const b of branches) {
      if (Array.isArray(b.enum)) b.enum.filter(Number.isInteger).forEach(v => set.add(v));
      if (Number.isInteger(b.const)) set.add(b.const);
      if (typeof b.minimum === "number" || typeof b.maximum === "number")
        DURATION_CANDIDATES.filter(v => v >= (b.minimum ?? 1) && v <= (b.maximum ?? 60) && (!b.multipleOf || v % b.multipleOf === 0)).forEach(v => set.add(v));
    }
    durations = [...set].sort((a, b) => a - b);
  }
  const prompt = "a test prompt";
  const durTry = durations.length ? durations : [undefined];

  const modes = {};
  for (const mode of ["text", "start", "startEnd", "ref"]) {
    if (model.kind === "image" && (mode === "start" || mode === "startEnd")) continue;
    if (model.kind === "video" && mode === "ref") continue;
    const frames = mode === "start" ? { startImage: PLACEHOLDER_IMAGE } : mode === "startEnd" ? { startImage: PLACEHOLDER_IMAGE, endImage: PLACEHOLDER_IMAGE } : mode === "ref" ? { refImages: [PLACEHOLDER_IMAGE] } : {};
    const combos = [];
    for (const aspect of Object.keys(ASPECTS)) for (const tier of tiers) for (const duration of durTry) {
      const r = buildTask(model, { prompt, aspect, tier, duration, ...frames }, "00000000-0000-4000-8000-000000000000");
      if (r.task) combos.push({ aspect: r.honored.aspect ? aspect : null, tier: r.honored.tier ? tier : null, duration: duration ?? null });
    }
    if (!combos.length) continue;
    const uniq = arr => [...new Set(arr.filter(v => v !== null))];
    modes[mode] = {
      aspects: uniq(combos.map(c => c.aspect)),
      tiers: uniq(combos.map(c => c.tier)),
      durations: uniq(combos.map(c => c.duration)),
      // exact valid triples so the UI never offers an impossible combination
      combos: [...new Set(combos.map(c => `${c.aspect ?? "*"}|${c.tier ?? "*"}|${c.duration ?? "*"}`))],
    };
  }
  const audio = model.kind === "video" && audioPatches(model, true).length > 0;
  const maxCount = props.numberResults?.maximum ? Math.min(4, props.numberResults.maximum) : 1;
  const maxRefs = props.inputs?.properties?.referenceImages?.maxItems ?? 0;
  const draft = model.kind === "video" && !!props.settings?.properties?.draft;
  return { modes, audio, draft, maxCount, maxRefs: Math.min(maxRefs, 6), promptMax: props.positivePrompt?.maxLength ?? 2000 };
}
