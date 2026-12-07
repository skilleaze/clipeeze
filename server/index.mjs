// Clipeeze server: serves the studio and relays requests to Runware with the
// visitor's own API key. Keys are read from a request header, used for that one
// upstream call and never stored or logged.
import express from "express";
import { readFileSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { buildTask } from "./resolver.mjs";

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
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  });
  next();
});

// Simple per-IP limiter so the relay can't be used as a high-volume open proxy.
const buckets = new Map();
function limit(max, windowMs) {
  return (req, res, next) => {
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
  const key = userKey(req);
  if (!key) return res.status(401).json({ error: "Add your Runware API key in Settings first." });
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
    count: Number.isInteger(b.count) ? Math.max(1, Math.min(4, b.count)) : 1,
  };
  const taskUUID = randomUUID();
  const built = buildTask(model, choice, taskUUID);
  if (built.error) return res.status(400).json({ error: built.error });
  try {
    const { status, body } = await runware(key, [built.task]);
    if (status !== 200 || body.errors?.length) {
      const f = friendlyError(status, body);
      return res.status(f.status).json({ error: f.error });
    }
    const rows = Array.isArray(body.data) ? body.data.filter(r => r.taskUUID === taskUUID) : [];
    res.json({ taskUUID, taskType: built.task.taskType, outputs: collect(rows) });
  } catch { res.status(502).json({ error: "Couldn't reach Runware. Try again." }); }
});

function collect(rows) {
  return rows
    .filter(r => r.status === "success" || typeof r.videoURL === "string" || typeof r.imageURL === "string")
    .map(r => ({ url: r.videoURL || r.imageURL, cost: typeof r.cost === "number" ? r.cost : null }))
    .filter(o => typeof o.url === "string" && o.url.startsWith("https://"));
}

app.get("/api/task/:id", limit(240, 60_000), async (req, res) => {
  const key = userKey(req);
  if (!key) return res.status(401).json({ error: "Missing API key." });
  const id = req.params.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: "Bad task id." });
  try {
    const { status, body } = await runware(key, [{ taskType: "getResponse", taskUUID: id }]);
    const rows = Array.isArray(body.data) ? body.data.filter(r => r.taskUUID === id) : [];
    const errs = Array.isArray(body.errors) ? body.errors.filter(e => !e.taskUUID || e.taskUUID === id) : [];
    const outputs = collect(rows);
    if (rows.some(r => r.status === "processing")) return res.json({ status: "processing", outputs });
    if (outputs.length) return res.json({ status: "success", outputs });
    if (errs.length || status >= 400) {
      const f = friendlyError(status, body);
      if (errs.some(e => e.code === "taskNotFound")) return res.json({ status: "processing", outputs: [] });
      return res.json({ status: "error", error: f.error });
    }
    res.json({ status: "processing", outputs: [] });
  } catch { res.status(502).json({ error: "Couldn't reach Runware." }); }
});

app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

const dist = path.join(here, "..", "web", "dist");
if (existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

const port = Number(process.env.PORT) || 3000;
app.listen(port, "0.0.0.0", () => console.log(`Clipeeze listening on ${port}`));
