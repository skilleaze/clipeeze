// Builds the curated Clipeeze model catalog from Runware's official model schemas
// (taken from the Open Higgsfield project's verified Runware contract data).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { studioOptions } from "../server/resolver.mjs";

const source = JSON.parse(readFileSync(new URL("./runware-contracts.json", import.meta.url), "utf8"));
const byAir = Object.fromEntries(Object.values(source).map(c => [c.air, c]));
const pricing = JSON.parse(readFileSync(new URL("./runware-pricing.json", import.meta.url), "utf8"));
const SKIP = /video[- ]to[- ]video|motion|lora|reference video|edit|extend|lip|input|upscal/i;
function ratesFor(air, kind) {
  const unit = kind === "video" ? "durationSecond" : "output";
  return (pricing[air] || []).filter(r => r.unit === unit && !SKIP.test(r.label || "")).map(r => ({ amount: r.amount, label: r.label || "" }));
}

// [air, display name, maker, tagline, badge]
const VIDEO = [
  ["bytedance:seedance@2.5-flash", "Seedance 2.5 Flash", "ByteDance", "Seedance 2.5 quality, faster and lighter", "Value"],
  ["bytedance:seedance@2.5", "Seedance 2.5", "ByteDance", "Cinematic multi-shot video with native audio", "Top"],
  ["bytedance:seedance@2.0", "Seedance 2.0", "ByteDance", "Rich motion and camera work, up to 15s", ""],
  ["bytedance:seedance@2.0-fast", "Seedance 2.0 Fast", "ByteDance", "Quicker, cheaper Seedance for drafts", "Value"],
  ["bytedance:seedance@2.0-mini", "Seedance 2.0 Mini", "ByteDance", "Lowest-cost Seedance for testing ideas", "Cheapest"],
  ["google:3@2", "Veo 3.1", "Google", "Photoreal scenes with dialogue and sound", "Top"],
  ["google:3@3", "Veo 3.1 Fast", "Google", "Veo quality, faster turnaround", ""],
  ["google:veo@3.1-lite", "Veo 3.1 Lite", "Google", "Budget Veo with audio", "Value"],
  ["klingai:kling-video@4.0", "Kling 4.0", "Kling AI", "Kling's newest flagship model", "New"],
  ["klingai:kling-video@3-pro", "Kling 3.0 Pro", "Kling AI", "Sharp 1080p motion and strong physics", ""],
  ["klingai:kling-video@3-standard", "Kling 3.0 Standard", "Kling AI", "Everyday Kling at a lower price", ""],
  ["alibaba:wan@3.0", "Wan 3.0", "Alibaba", "Long clips up to 30s with audio", ""],
  ["minimax:h3@0", "MiniMax H3", "MiniMax", "Expressive characters and action", ""],
  ["minimax:4@1", "Hailuo 2.3", "MiniMax", "Dynamic motion and effects", ""],
  ["xai:grok-imagine@video-1.5", "Grok Imagine 1.5", "xAI", "Fast, playful clips with audio", ""],
  ["pixverse:1@8", "PixVerse V6", "PixVerse", "Stylized social-ready clips", ""],
  ["lightricks:ltx@2.5-fast", "LTX 2.5 Fast", "Lightricks", "Very fast and very cheap", "Cheapest"],
  ["luma:ray@3.2", "Ray 3.2", "Luma", "Smooth cinematic camera moves, 360p drafts from $0.012/s", "Budget"],
  ["prunaai:p-video@0", "P-Video", "Pruna AI", "Ultra-cheap video, drafts from half a cent per second", "Cheapest"],
  ["prunaai:p-video@2", "P-Video 2", "Pruna AI", "Better P-Video, still budget-priced, up to 20s", "Budget"],
  ["bytedance:2@2", "Seedance 1.0 Pro Fast", "ByteDance", "Classic Seedance at a fraction of the price", "Budget"],
  ["google:gemini@omni-flash-1.1", "Gemini Omni Flash", "Google", "Fast low-cost clips", ""],
];
const IMAGE = [
  ["google:4@3", "Nano Banana 2", "Google", "Best all-rounder for edits and text", "Top"],
  ["google:4@2", "Nano Banana Pro", "Google", "Highest fidelity, great typography", ""],
  ["google:nano-banana@2-lite", "Nano Banana 2 Lite", "Google", "Cheap and quick Nano Banana", "Value"],
  ["bytedance:seedream@5.0-pro", "Seedream 5.0 Pro", "ByteDance", "Photoreal 2K images and edits", ""],
  ["bytedance:seedream@5.0-flash", "Seedream 5.0 Flash", "ByteDance", "Fast Seedream", ""],
  ["openai:gpt-image@2", "GPT Image 2", "OpenAI", "Precise prompt following and layouts", ""],
  ["bfl:flux@3-image", "FLUX 3", "Black Forest Labs", "Crisp, detailed photography looks", "New"],
  ["bfl:5@1", "FLUX.2 Pro", "Black Forest Labs", "Reliable product and portrait shots", ""],
  ["klingai:kling-image@3", "Kling Image 3.0", "Kling AI", "Cinematic stills, great as video start frames", ""],
  ["ideogram:4.5@0", "Ideogram 4.5", "Ideogram", "Posters, logos and text in images", ""],
  ["recraft:v4.1@0", "Recraft V4.1", "Recraft", "Design-grade illustration and branding", ""],
  ["alibaba:qwen-image@3.0", "Qwen Image 3.0", "Alibaba", "Strong text rendering, low price", "Value"],
  ["prunaai:p-image@ideogram", "P-Image Ideogram", "Pruna AI", "Cheapest paid image — about a third of a cent", "Cheapest"],
  ["prunaai:1@1", "P-Image", "Pruna AI", "Fast, sharp images for under half a cent", "Cheapest"],
  ["recraft:v4.1@flash", "Recraft V4.1 Flash", "Recraft", "Budget design and illustration", "Budget"],
  ["runware:100@1", "FLUX.1 Schnell", "Black Forest Labs", "Near-free instant drafts", "Cheapest"],
  ["runware:z-image@turbo", "Z-Image Turbo", "Tongyi", "Ultra-cheap photoreal drafts", "Cheapest"],
];

const models = [], schemas = {};
for (const [kind, list] of [["video", VIDEO], ["image", IMAGE]]) {
  for (const [air, name, maker, tagline, badge] of list) {
    const c = byAir[air];
    if (!c) { console.warn("missing", air); continue; }
    const id = air.replace(/[^a-z0-9]+/gi, "-").replace(/-+$/, "").toLowerCase();
    const model = { id, air, kind, operation: c.operation, schema: c.schema };
    const opts = studioOptions(model);
    if (!Object.keys(opts.modes).length) { console.warn("no usable modes", air); continue; }
    schemas[id] = { id, air, kind, operation: c.operation, schema: c.schema };
    const rates = ratesFor(air, kind);
    const from = rates.length ? Math.min(...rates.map(r => r.amount)) : null;
    models.push({ id, provider: "runware", kind, name, maker, tagline, badge, docs: c.source, rates, from, ...opts });
    console.log(kind, name, Object.entries(opts.modes).map(([m, v]) => `${m}[${v.aspects.join(",")}|${v.tiers.join(",")}|${v.durations.join(",")}]`).join(" "), opts.audio ? "audio" : "");
  }
}
mkdirSync(new URL("../web/src/data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../server/models.json", import.meta.url), JSON.stringify(schemas));
writeFileSync(new URL("../web/src/data/catalog.json", import.meta.url), JSON.stringify(models, null, 1));
console.log(`${models.length} models`);
