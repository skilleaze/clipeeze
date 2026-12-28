// Google AI Studio (Gemini API) engine: Nano Banana image models and Gemini Omni video.
// The visitor's own AI Studio key is used per request and never stored or logged.
// Request shapes follow Open Higgsfield's Google adapter (MIT) and Google's Gemini API docs.
import { faithfulPrompt } from "./faithful.mjs";
import express from "express";
import { GoogleGenAI } from "@google/genai";

export const GOOGLE_IMAGE_MODELS = {
  "gemini-nano-banana-2.1": { sizes: ["1K", "2K", "4K"] },
  "gemini-3.1-flash-image": { sizes: ["512", "1K", "2K", "4K"] },
  "gemini-3.1-flash-lite-image": { sizes: ["1K"] },
  "gemini-3-pro-image": { sizes: ["1K", "2K", "4K"] },
  "gemini-2.5-flash-image": { sizes: ["1K"] },
};
const VIDEO_MODEL = "gemini-omni-1.1-flash";
const RATIOS = new Set(["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"]);
const VIDEO_RES = { "360p": "360p", "720p": "720p", "1080p": "1080p", "4K": "4k" };

const keyOf = req => { const k = req.get("x-goog-key")?.trim(); return k && /^[A-Za-z0-9_\-]{20,200}$/.test(k) ? k : null; };
const client = key => new GoogleGenAI({ apiKey: key, httpOptions: { timeout: 170_000, retryOptions: { attempts: 1 } } });
const dataUriParts = uri => { const m = /^data:(image\/(?:png|jpe?g|webp));base64,([A-Za-z0-9+/=]+)$/.exec(uri || ""); return m ? { mime_type: m[1], data: m[2] } : null; };

function friendly(err) {
  const body = typeof err?.body === "string" ? err.body : "";
  const raw = `${err?.status ?? ""} ${err?.message ?? ""} ${body}`;
  let detail = "";
  try { const j = JSON.parse(body); detail = (Array.isArray(j) ? j[0] : j)?.error?.message || ""; } catch { /* not JSON */ }
  if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED|401|403/i.test(raw)) return [401, "Google rejected this AI Studio key. Create one at aistudio.google.com/apikey and paste it in Keys."];
  if (/limit: ?0|free_tier|billing/i.test(raw)) return [402, "This Google model needs billing turned on for your AI Studio project (free-tier keys can't make images or video). Open aistudio.google.com → Billing to enable it."];
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(raw)) return [429, "Google's rate limit for your key was reached. Wait a minute and try again."];
  if (/SAFETY|blocked|prohibited/i.test(raw)) return [422, "Google's safety filter blocked this request. Try rewording the prompt or using a different image."];
  if (/NOT_FOUND|404|not found/i.test(raw)) return [404, "This Google model isn't available for your key or region yet."];
  return [502, detail ? `Google: ${String(detail).slice(0, 300)}` : "Google couldn't complete this request. Try again."];
}

export function googleRoutes(limit) {
  const r = express.Router();

  r.post("/key/check", limit(20, 60_000), async (req, res) => {
    const key = keyOf(req);
    if (!key) return res.status(400).json({ error: "That doesn't look like a Google AI Studio API key." });
    try {
      const pager = await client(key).models.list({ config: { pageSize: 50 } });
      const names = (pager.page || []).map(m => m.name || "");
      res.json({ ok: true, models: names.length });
    } catch (e) { const [s, m] = friendly(e); res.status(s).json({ error: m }); }
  });

  r.post("/image", limit(30, 60_000), express.json({ limit: "40mb" }), async (req, res) => {
    const key = keyOf(req);
    if (!key) return res.status(401).json({ error: "Add your Google AI Studio key in Keys first." });
    const b = req.body || {};
    const spec = GOOGLE_IMAGE_MODELS[b.model];
    if (!spec) return res.status(400).json({ error: "Unknown Google image model." });
    const prompt = typeof b.prompt === "string" ? b.prompt.trim().slice(0, 30000) : "";
    if (!prompt) return res.status(400).json({ error: "Describe the image you want." });
    const refs = Array.isArray(b.refImages) ? b.refImages.slice(0, 14) : [];
    const input = [{ type: "text", text: faithfulPrompt(prompt, refs.length > 0) }];
    for (const img of refs) {
      const p = dataUriParts(img); if (!p) return res.status(400).json({ error: "Reference images must be PNG, JPG or WEBP." });
      input.push({ type: "image", ...p });
    }
    const response_format = { type: "image" };
    if (RATIOS.has(b.aspect)) response_format.aspect_ratio = b.aspect;
    if (spec.sizes.includes(b.tier)) response_format.image_size = b.tier;
    try {
      const it = await client(key).interactions.create({ model: b.model, input, store: false, response_format });
      const out = it.output_image;
      if (out?.data) return res.json({ image: `data:${out.mime_type || "image/png"};base64,${out.data}` });
      if (out?.uri) return res.json({ url: out.uri });
      res.status(502).json({ error: "Google returned no image. Try rewording the prompt." });
    } catch (e) { const [s, m] = friendly(e); res.status(s).json({ error: m }); }
  });

  r.post("/video", limit(20, 60_000), express.json({ limit: "40mb" }), async (req, res) => {
    const key = keyOf(req);
    if (!key) return res.status(401).json({ error: "Add your Google AI Studio key in Keys first." });
    const b = req.body || {};
    const prompt = typeof b.prompt === "string" ? b.prompt.trim().slice(0, 30000) : "";
    const images = [], tags = [];
    for (const [role, img] of [["FIRST_FRAME", b.startImage], ["LAST_FRAME", b.endImage]]) {
      if (!img) continue;
      const p = dataUriParts(img); if (!p) return res.status(400).json({ error: "Frames must be PNG, JPG or WEBP images." });
      images.push(p); tags.push(`<${role}>@Image${images.length}`);
    }
    if (!prompt && !images.length) return res.status(400).json({ error: "Describe the video you want." });
    const text = tags.length ? `${prompt}\n[# Sources ${tags.join(" ")}]` : prompt;
    const response_format = { type: "video", delivery: "uri" };
    if (b.aspect === "16:9" || b.aspect === "9:16") response_format.aspect_ratio = b.aspect;
    if (VIDEO_RES[b.tier]) response_format.resolution = VIDEO_RES[b.tier];
    try {
      const it = await client(key).interactions.create({
        model: VIDEO_MODEL, background: true, store: true, stream: false,
        input: [{ type: "text", text }, ...images.map(p => ({ type: "image", ...p }))],
        response_format,
      });
      if (typeof it.id !== "string" || !/^[A-Za-z0-9_\-./]{4,300}$/.test(it.id)) return res.status(502).json({ error: "Google didn't start the video." });
      res.json({ id: it.id });
    } catch (e) { const [s, m] = friendly(e); res.status(s).json({ error: m }); }
  });

  // Poll a video. While running: JSON status. When done: the MP4 bytes themselves.
  r.get("/video", limit(240, 60_000), async (req, res) => {
    const key = keyOf(req);
    if (!key) return res.status(401).json({ error: "Missing Google key." });
    const id = String(req.query.id || "");
    if (!/^[A-Za-z0-9_\-./]{4,300}$/.test(id) || id.includes("..")) return res.status(400).json({ error: "Bad video id." });
    try {
      const ai = client(key);
      const it = await ai.interactions.get(id, { include_input: false });
      if (["queued", "in_progress"].includes(it.status)) return res.json({ status: "processing" });
      if (it.status !== "completed" || !it.output_video) return res.json({ status: "error", error: "Google couldn't finish this video. Try a different prompt." });
      const out = it.output_video;
      if (out.data) { res.type(out.mime_type || "video/mp4"); return res.send(Buffer.from(out.data, "base64")); }
      const u = new URL(out.uri);
      if (u.hostname !== "generativelanguage.googleapis.com" || !/^\/v1(?:beta)?\/files\/[a-z0-9]+(?::download)?$/.test(u.pathname)) return res.json({ status: "error", error: "Unexpected video location from Google." });
      const name = u.pathname.replace(/^\/v1(?:beta)?\//, "").replace(/:download$/, "");
      const file = await ai.files.get({ name });
      if (file.state === "PROCESSING") return res.json({ status: "processing" });
      if (file.state !== "ACTIVE") return res.json({ status: "error", error: "Google couldn't finish this video." });
      const dl = await fetch(`https://generativelanguage.googleapis.com/v1beta/${name}:download?alt=media`, { headers: { "x-goog-api-key": key } });
      if (!dl.ok) return res.json({ status: "processing" });
      const buf = Buffer.from(await dl.arrayBuffer());
      if (!buf.length || buf.length > 200 * 1024 * 1024) return res.json({ status: "error", error: "The video from Google was empty or too large." });
      res.type(out.mime_type || "video/mp4"); res.send(buf);
    } catch (e) {
      const [s, m] = friendly(e);
      if (s === 401 || s === 402 || s === 404 || s === 422) return res.json({ status: "error", error: m });
      res.json({ status: "processing" });
    }
  });

  return r;
}
