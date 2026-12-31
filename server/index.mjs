// Clipeazy server: serves the studio and relays requests to Runware with the
// visitor's own API key. Keys are read from a request header, used for that one
// upstream call and never stored or logged.
import { faithfulPrompt } from "./faithful.mjs";
import express from "express";
import { readFileSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { buildTask } from "./resolver.mjs";
import { googleRoutes } from "./google.mjs";
import { accountRoutes, publicConfig } from "./accounts.mjs";
import { designRoutes } from "./design.mjs";
import { editorRoutes } from "./editor.mjs";
import { audioRoutes } from "./audio.mjs";
import { renderAvailable } from "./render.mjs";
import { avatarRoutes } from "./avatar.mjs";
import { sketchRoutes } from "./sketch.mjs";
import { filmRoutes } from "./film.mjs";
import { billingOn, billingRoutes, platform, charge, settle, refund, pending, estimateUSD, userOf, partnerOf, fromSketch, SKETCH_MIN_MARKUP } from "./billing.mjs";
const PLATFORM = billingOn;

const RUNWARE = "https://api.runware.ai/v1";
const here = path.dirname(fileURLToPath(import.meta.url));
const models = JSON.parse(readFileSync(path.join(here, "models.json"), "utf8"));
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": req.path === "/design-frame.html" ? "SAMEORIGIN" : "DENY",
    "Permissions-Policy": "camera=(), microphone=(self), geolocation=()",
    "Content-Security-Policy": req.path === "/design-frame.html"
      ? "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src data: blob:; media-src data: blob:; frame-ancestors 'self'"
      : "default-src 'self'; frame-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self' data: blob: https://image.pollinations.ai https://*.supabase.co wss://*.supabase.co; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  });
  next();
});

// Simple per-IP limiter so the relay can't be used as a high-volume open proxy.
const buckets = new Map();
function limit(max, windowMs) {
  return (req, res, next) => {
    if (partnerOf(req)) return next();
    const key = `${req.ip}:${max}`;
    const now = Date.now();
    const b = buckets.get(key) ?? { n: 0, reset: now + windowMs };
    if (now > b.reset) { b.n = 0; b.reset = now + windowMs; }
    b.n++;
    buckets.set(key, b);
    if (b.n > max) return res.status(429).json({ error: "Too many requests — slow down a little." });
    next();
  };
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k); }, 60_000).unref();

function userKey(req) {
  const k = req.get("x-runware-key")?.trim();
  return k && /^[A-Za-z0-9_\-]{16,200}$/.test(k) ? k : null;
}

async function runware(key, tasks) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const r = await fetch(RUNWARE, {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(tasks),
    });
    let body = {};
    try { body = await r.json(); } catch { /* non-JSON upstream error */ }
    return { status: r.status, body };
  } finally { clearTimeout(t); }
}

function friendlyError(status, body) {
  const e = (body.errors && body.errors[0]) || body.error || {};
  const code = e.code || "";
  if (status === 401 || code === "invalidApiKey") return { status: 401, error: "Your Runware API key was rejected. Check it in Settings." };
  if (code === "insufficientCredits" || /credit|balance/i.test(e.message || "")) return { status: 402, error: "Your Runware balance is too low. Top up at runware.ai to keep generating." };
  if (code === "invalidProviderContent" || /safety|moderation|content policy/i.test(e.message || "")) return { status: 422, error: "The model's safety filter blocked this request. Try rewording the prompt or using a different image." };
  if (status === 429) return { status: 429, error: "The provider is rate-limiting your key. Wait a moment and try again." };
  const msg = typeof e.message === "string" ? e.message.slice(0, 400) : "";
  return { status: status >= 400 && status < 600 ? status : 502, error: msg ? `Provider error: ${msg}` : "The provider couldn't complete this request." };
}

const okImage = v => typeof v === "string" && (/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(v) || /^https:\/\/[^\s]{8,2000}$/.test(v));

app.use("/api/billing", billingRoutes(limit));
app.use("/api/avatar", avatarRoutes({ limit, runware, friendlyError }));

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

app.post("/api/key/check", limit(20, 60_000), express.json({ limit: "4kb" }), async (req, res) => {
  const key = userKey(req);
  if (!key) return res.status(400).json({ error: "That doesn't look like a Runware API key." });
  try {
    const { status, body } = await runware(key, [{ taskType: "modelSearch", taskUUID: randomUUID(), limit: 1 }]);
    if (status === 200 && !body.errors?.length) return res.json({ ok: true });
    const f = friendlyError(status, body);
    res.status(f.status).json({ error: f.error });
  } catch { res.status(502).json({ error: "Couldn't reach Runware. Try again." }); }
});

app.post("/api/generate", limit(30, 60_000), express.json({ limit: "30mb" }), async (req, res) => {
  const key = PLATFORM ? platform.runware : userKey(req);
  if (!key) return res.status(PLATFORM ? 503 : 401).json({ error: PLATFORM ? "This model isn't available yet. Please try again soon." : "Add your Runware API key in Settings first." });
  const b = req.body ?? {};
  const model = models[b.modelId];
  if (!model) return res.status(400).json({ error: "Unknown model." });
  const prompt = typeof b.prompt === "string" ? b.prompt.trim().slice(0, 50000) : "";
  for (const img of [b.startImage, b.endImage, ...(Array.isArray(b.refImages) ? b.refImages : [])])
    if (img !== undefined && img !== null && !okImage(img)) return res.status(400).json({ error: "Unsupported image. Use PNG, JPG or WEBP." });
  const choice = {
    prompt, aspect: b.aspect, tier: b.tier,
    duration: Number.isInteger(b.duration) ? b.duration : undefined,
    startImage: b.startImage || undefined, endImage: b.endImage || undefined,
    refImages: Array.isArray(b.refImages) && b.refImages.length ? b.refImages.slice(0, 6) : undefined,
    audio: typeof b.audio === "boolean" ? b.audio : undefined,
    draft: b.draft === true,
    count: Number.isInteger(b.count) ? Math.max(1, Math.min(4, b.count)) : 1,
  };
  if (model.kind !== "video" && choice.refImages) choice.prompt = faithfulPrompt(prompt, true, model.schema?.properties?.positivePrompt?.maxLength ?? 2000);
  const taskUUID = randomUUID();
  const built = buildTask(model, choice, taskUUID);
  if (built.error) return res.status(400).json({ error: built.error });
  let paid = null;
  if (PLATFORM) {
    paid = await charge(req, res, estimateUSD(b.modelId, choice), `${fromSketch(req) ? "Sketcheaze render · " : ""}${model.name || b.modelId}: ${prompt.slice(0, 80)}`, fromSketch(req) ? { minMarkup: SKETCH_MIN_MARKUP } : {});
    if (!paid) return;
  }
  try {
    const { status, body } = await runware(key, [built.task]);
    if (status !== 200 || body.errors?.length) {
      if (paid) await refund(paid.ledger);
      const f = friendlyError(status, body);
      return res.status(f.status).json({ error: PLATFORM && f.status === 402 ? "The studio is temporarily unavailable. Please try again later." : f.error });
    }
    const rows = Array.isArray(body.data) ? body.data.filter(r => r.taskUUID === taskUUID) : [];
    const outputs = collect(rows);
    if (paid) {
      const costs = outputs.map(o => o.cost).filter(c => typeof c === "number");
      if (outputs.length && costs.length === outputs.length) await settle(paid.ledger, costs.reduce((a, c) => a + c, 0));
      else pending.set(taskUUID, { ledger: paid.ledger, at: Date.now() });
    }
    res.json({ taskUUID, taskType: built.task.taskType, outputs: outputs.map(o => ({ url: o.url, cost: null })), charged: paid?.price ?? null, balance: paid?.balance ?? null });
  } catch {
    if (paid) await refund(paid.ledger);
    res.status(502).json({ error: "Couldn't reach Runware. Try again." });
  }
});

function collect(rows) {
  return rows
    .filter(r => r.status === "success" || typeof r.videoURL === "string" || typeof r.imageURL === "string")
    .map(r => ({ url: r.videoURL || r.imageURL, cost: typeof r.cost === "number" ? r.cost : null }))
    .filter(o => typeof o.url === "string" && o.url.startsWith("https://"));
}

app.get("/api/task/:id", limit(240, 60_000), async (req, res) => {
  const key = PLATFORM ? platform.runware : userKey(req);
  if (!key) return res.status(401).json({ error: "Missing API key." });
  const id = req.params.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: "Bad task id." });
  try {
    const { status, body } = await runware(key, [{ taskType: "getResponse", taskUUID: id }]);
    const rows = Array.isArray(body.data) ? body.data.filter(r => r.taskUUID === id) : [];
    const errs = Array.isArray(body.errors) ? body.errors.filter(e => !e.taskUUID || e.taskUUID === id) : [];
    const outputs = collect(rows);
    const strip = list => PLATFORM ? list.map(o => ({ url: o.url, cost: null })) : list;
    if (rows.some(r => r.status === "processing")) return res.json({ status: "processing", outputs: strip(outputs) });
    if (outputs.length) {
      const p = pending.get(id);
      if (p) {
        pending.delete(id);
        const costs = outputs.map(o => o.cost).filter(c => typeof c === "number");
        if (costs.length) await settle(p.ledger, costs.reduce((a, c) => a + c, 0));
      }
      return res.json({ status: "success", outputs: strip(outputs) });
    }
    if (errs.length || status >= 400) {
      const f = friendlyError(status, body);
      if (errs.some(e => e.code === "taskNotFound")) return res.json({ status: "processing", outputs: [] });
      const p = pending.get(id);
      if (p) { pending.delete(id); await refund(p.ledger); }
      return res.json({ status: "error", error: PLATFORM ? `${f.error} You were not charged.` : f.error });
    }
    res.json({ status: "processing", outputs: [] });
  } catch { res.status(502).json({ error: "Couldn't reach Runware." }); }
});

// ---- Free engines -------------------------------------------------------
const FREE_SIZES = { "1:1": [1024, 1024], "16:9": [1344, 768], "9:16": [768, 1344], "4:3": [1152, 864], "3:4": [864, 1152] };
const LOCAL_URL = (process.env.DRAWTHINGS_URL || "").replace(/\/+$/, "");

app.get("/api/config", (_req, res) => res.json({ local: !!LOCAL_URL, design: renderAvailable, billing: PLATFORM, freeCloud: !!(billingOn && platform.cfToken && platform.cfAccount), platformDesign: billingOn, ...publicConfig() }));

// Cloudflare Workers AI: every Cloudflare account gets a free daily allowance.
// The visitor's own account ID + token are used per request and never stored.
// ~1 megapixel sizes (multiples of 16) for FLUX.2 Klein
const CF_SIZES = { "1:1": [1024, 1024], "16:9": [1344, 768], "9:16": [768, 1344], "4:3": [1152, 864], "3:4": [864, 1152], "3:2": [1248, 832], "2:3": [832, 1248], "4:5": [896, 1120], "5:4": [1120, 896], "21:9": [1536, 656] };
const cfDaily = new Map(); const CF_FREE_PER_DAY = Number(process.env.CF_FREE_PER_DAY) || 10;
setInterval(() => { const d = new Date().toISOString().slice(0, 10); for (const k of cfDaily.keys()) if (!k.endsWith(d)) cfDaily.delete(k); }, 3600_000).unref();
app.post("/api/free/cloudflare", limit(20, 60_000), express.json({ limit: "16kb" }), async (req, res) => {
  const usePlatform = billingOn && platform.cfToken && platform.cfAccount;
  if (usePlatform) {
    const u = await userOf(req);
    if (!u) return res.status(401).json({ error: "Please sign in with Google to create.", code: "signin" });
    const day = new Date().toISOString().slice(0, 10), k = `cf:${u.id}:${day}`;
    const n = (cfDaily.get(k) || 0) + 1; cfDaily.set(k, n);
    if (n > CF_FREE_PER_DAY) return res.status(429).json({ error: `You've used today's ${CF_FREE_PER_DAY} free images. Try a paid model or come back tomorrow.` });
  }
  const token = usePlatform ? platform.cfToken : req.get("x-cf-token")?.trim();
  const accountId = usePlatform ? platform.cfAccount : typeof req.body?.accountId === "string" ? req.body.accountId.trim() : "";
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim().slice(0, 2048) : "";
  if (!token || !/^[A-Za-z0-9_\-]{20,200}$/.test(token) || !/^[a-f0-9]{32}$/i.test(accountId))
    return res.status(401).json({ error: "Add your free Cloudflare account ID and API token in Keys first." });
  if (!prompt) return res.status(400).json({ error: "Describe the image you want." });
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 90_000);
  try {
    const klein = req.body?.cfModel === "flux-2-klein-9b";
    const seed = Math.floor(Math.random() * 2 ** 31);
    let r;
    if (klein) {
      const [w, h] = CF_SIZES[req.body?.aspect] || CF_SIZES["1:1"];
      const form = new FormData();
      form.append("prompt", prompt); form.append("width", String(w)); form.append("height", String(h)); form.append("seed", String(seed));
      r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-2-klein-9b`, {
        method: "POST", signal: ctrl.signal, headers: { Authorization: `Bearer ${token}` }, body: form,
      });
    } else {
      r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell`, {
        method: "POST", signal: ctrl.signal,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, steps: 8, seed }),
      });
    }
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body?.result?.image) {
      const msg = body?.errors?.[0]?.message || "";
      if (r.status === 401 || r.status === 403) return res.status(401).json({ error: "Cloudflare rejected your account ID or token. Check the token has Workers AI permission." });
      if (r.status === 429 || /neuron|limit|quota/i.test(msg)) return res.status(429).json({ error: "You've used today's free Cloudflare allowance. It resets daily (00:00 UTC)." });
      return res.status(502).json({ error: msg ? `Cloudflare: ${msg.slice(0, 300)}` : "Cloudflare couldn't generate this image." });
    }
    res.json({ image: body.result.image.startsWith("data:") ? body.result.image : `data:image/${body.result.image.startsWith("iVBOR") ? "png" : "jpeg"};base64,${body.result.image}` });
  } catch { res.status(502).json({ error: "Couldn't reach Cloudflare. Try again." }); }
  finally { clearTimeout(t); }
});

// Local engine: Draw Things (or any A1111-compatible server) on the same Mac.
// Only enabled when Clipeazy itself runs on that Mac with DRAWTHINGS_URL set.
app.post("/api/free/local", limit(30, 60_000), express.json({ limit: "16kb" }), async (req, res) => {
  if (!LOCAL_URL) return res.status(404).json({ error: "Local generation is only available when Clipeazy runs on your own computer." });
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim().slice(0, 4000) : "";
  const [width, height] = FREE_SIZES[req.body?.aspect] || FREE_SIZES["1:1"];
  if (!prompt) return res.status(400).json({ error: "Describe the image you want." });
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 15 * 60_000);
  try {
    const r = await fetch(`${LOCAL_URL}/sdapi/v1/txt2img`, {
      method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, width, height, seed: Math.floor(Math.random() * 2 ** 31) }),
    });
    const body = await r.json().catch(() => ({}));
    const img = Array.isArray(body.images) ? body.images[0] : null;
    if (!r.ok || typeof img !== "string") return res.status(502).json({ error: "Draw Things didn't return an image. Check a model is loaded and the HTTP API server is on." });
    res.json({ image: img.startsWith("data:") ? img : `data:image/png;base64,${img}` });
  } catch { res.status(502).json({ error: "Couldn't reach Draw Things on this Mac. Open it and turn on its HTTP API server (port 7860)." }); }
  finally { clearTimeout(t); }
});

app.use("/api/google", googleRoutes(limit));
app.use("/api/account", accountRoutes(limit));
app.use("/api/design", designRoutes(limit));
app.use("/api/edit", editorRoutes(limit));
app.use("/api/audio", audioRoutes(limit));
app.use("/api/sketch", sketchRoutes(limit));
app.use("/api/sketch", filmRoutes(limit));

app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

// Sketcheaze (architecture app) shares this server. It is served on its own domain,
// and at /sketch/ on any domain for previews.
const sketchDist = path.join(here, "..", "sketch", "dist");
const SKETCH_HOSTS = (process.env.SKETCH_HOSTS || "sketcheaze.com,www.sketcheaze.com,sketch.liveeze.com").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
// City and service pages (/city and /city/keyword), written by seo/build.mjs during the build
const cityPages = root => {
  const list = path.join(root, "city-pages.json");
  const known = existsSync(list) ? new Set(JSON.parse(readFileSync(list, "utf8"))) : new Set();
  return (req, res, next) => {
    const p = req.path.length > 1 ? req.path.replace(/\/+$/, "") : req.path;
    const guide = (/^\/guides(\/[a-z0-9-]+)?$/.test(p) || p === "/about") && existsSync(path.join(root, p + ".html"));
    if (!known.has(p) && !guide) return next();
    if (p !== req.path) return res.redirect(301, p);
    res.sendFile(path.join(root, p + ".html"), { maxAge: "1h" });
  };
};
const isSketchHost = req => SKETCH_HOSTS.includes((req.hostname || "").toLowerCase());
// Google sign-in can only return to addresses on the auth allow-list (sketch.liveeze.com/** is).
// Sign-ins started on another Sketcheaze address come back here and are sent on, with the one-time code,
// to the address they started from, where the browser holds the matching PKCE key.
const SIGNIN_TARGETS = new Set(SKETCH_HOSTS.map(h => `https://${h}`));
app.get("/auth-return", (req, res) => {
  let to;
  try { to = new URL(String(req.query.to || "")); } catch { to = null; }
  if (!to || !SIGNIN_TARGETS.has(to.origin)) return res.redirect(302, "/");
  for (const k of ["code", "error", "error_code", "error_description"]) if (req.query[k]) to.searchParams.set(k, String(req.query[k]).slice(0, 500));
  res.set("Cache-Control", "no-store").redirect(302, to.toString());
});
if (existsSync(sketchDist)) {
  const sketchStatic = express.static(sketchDist, { index: false, maxAge: "1h" });
  const sketchIndex = (_req, res) => res.sendFile(path.join(sketchDist, "index.html"));
  app.get(["/sketch", "/sketch/"], sketchIndex);
  app.use("/sketch", sketchStatic);
  const sketchCities = cityPages(sketchDist);
  app.use((req, res, next) => isSketchHost(req) ? sketchCities(req, res, next) : next());
  app.use((req, res, next) => isSketchHost(req) ? sketchStatic(req, res, next) : next());
  // The app lives at "/". Any other unknown address answers 404 (with the app, so people can still get home), so Google sees no soft 404s.
  app.get(/.*/, (req, res, next) => {
    if (!isSketchHost(req)) return next();
    if (req.path === "/" || req.path === "/index.html") return sketchIndex(req, res);
    res.status(404).sendFile(path.join(sketchDist, "index.html"));
  });
}

const dist = path.join(here, "..", "web", "dist");
if (existsSync(dist)) {
  app.use(cityPages(dist));
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.get(["/brand", "/brand/"], (_req, res) => res.sendFile(path.join(dist, "brand", "index.html")));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

const port = Number(process.env.PORT) || 3000;
app.listen(port, process.env.HOST || "0.0.0.0", () => console.log(`Clipeazy listening on ${port}`));
