// Claude-powered design: posters (PNG) and motion graphics (MP4) written as HTML,
// then rendered on the server. Uses each visitor's own Anthropic API key per request.
import express from "express";
import { randomUUID } from "node:crypto";
import { renderAvailable, renderMotion, renderPoster } from "./render.mjs";
import { billingOn, platform, charge, settle, refund, claudeCostUSD, claudeHoldUSD, withAnthropicBackup } from "./billing.mjs";
export const PLATFORM_CLAUDE = billingOn;

export const DESIGN_MODELS = { sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5", haiku: "claude-haiku-5-5" };
export const POSTER_SIZES = { "1:1": [1080, 1080], "4:5": [1080, 1350], "9:16": [1080, 1920], "16:9": [1920, 1080], "3:4": [1080, 1440], "A4": [1240, 1754] };
export const MOTION_SIZES = { "1:1": [720, 720], "4:5": [720, 900], "9:16": [720, 1280], "16:9": [1280, 720] };

const keyOf = req => { if (billingOn) return platform.anthropic || null; const k = req.get("x-anthropic-key")?.trim(); return k && /^sk-ant-[A-Za-z0-9_\-]{20,300}$/.test(k) ? k : null; };
const imgParts = uri => { const m = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(uri || ""); return m ? { media_type: m[1].replace("jpg", "jpeg"), data: m[2] } : null; };

export const callClaude = (key, model, system, messages, maxTokens = 16000, onUsage) =>
  withAnthropicBackup(key, k => callClaudeOnce(k, model, system, messages, maxTokens, onUsage));
async function callClaudeOnce(key, model, system, messages, maxTokens = 16000, onUsage) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: maxTokens, system, messages }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = body?.error?.message || "";
    const type = body?.error?.type || "";
    if (r.status === 401 || type === "authentication_error") throw Object.assign(new Error("Anthropic rejected this API key. Check it in Keys."), { status: 401 });
    if (/credit|balance|billing/i.test(msg)) throw Object.assign(new Error("Your Anthropic account is out of credit. Add credit at console.anthropic.com."), { status: 402 });
    if (r.status === 429 || r.status === 529) throw Object.assign(new Error("Claude is busy or rate-limited right now. Try again in a moment."), { status: 429 });
    if (r.status === 404) throw Object.assign(new Error("That Claude model isn't available for your key."), { status: 404 });
    throw Object.assign(new Error(msg ? `Claude: ${msg.slice(0, 300)}` : "Claude couldn't complete this request."), { status: 502 });
  }
  if (onUsage) onUsage(body.usage || {});
  return (body.content || []).filter(b => b.type === "text").map(b => b.text).join("\n");
}

function systemPrompt(kind, w, h, seconds, assetCount) {
  const common = `You are a world-class graphic and motion designer working inside Clipeazy, an AI creative studio.
You design by writing ONE complete, self-contained HTML document that will be rendered by headless Chrome at exactly ${w}×${h} pixels.
Rules:
- html and body must be exactly ${w}px × ${h}px with margin 0 and overflow hidden. Lay everything out in absolute pixels for that canvas.
- No external scripts, no iframes, no network requests except Google Fonts stylesheets (https://fonts.googleapis.com/css2?...). Pick distinctive, appropriate fonts.
- Do not use external image URLs. ${assetCount ? `The user supplied ${assetCount} image(s), shown to you in order. Use them where they fit with src="{{ASSET_1}}", "{{ASSET_2}}" etc. (exact placeholders; they will be replaced with the real images).` : "Build visuals with CSS, gradients, shapes and inline SVG."}
- Make it look like premium, professional brand work: strong hierarchy, generous spacing, excellent typography, legible text, no lorem ipsum, real-sounding copy based on the brief. Respect any brand colors, names, phone numbers or URLs given exactly as written.
- Keep text inside the canvas with safe margins (at least 6% from edges).`;
  const motion = `
This is a MOTION GRAPHIC, ${seconds} seconds long.
- Animate ONLY with CSS @keyframes animations or the Web Animations API (element.animate). Never use setTimeout, setInterval, requestAnimationFrame, video, audio or JS timing loops — the renderer pauses all animations and seeks them frame by frame.
- Every animation must start at time 0 (use animation-delay for sequencing) and use animation-fill-mode: both. Plan a clear sequence: intro (0–1s), main message, supporting details, and a final hold/CTA that stays visible for the last ~1.5s. All motion must finish by ${seconds}s.
- Use smooth easing, layered motion (text reveals, masks, scale/blur/slide, animated shapes/lines/gradients) like a high-end promo.`;
  const poster = `
This is a STATIC POSTER/graphic. Any animation is ignored; the final state is captured.`;
  return `${common}${kind === "motion" ? motion : poster}
Reply with a single short sentence describing the design, then the full HTML inside one \`\`\`html code block. No other text.`;
}

function extractHtml(text) {
  const m = /```html\s*([\s\S]*?)```/i.exec(text) || /```\s*(<!doctype[\s\S]*?)```/i.exec(text);
  const html = (m ? m[1] : text.includes("<html") ? text.slice(text.indexOf("<")) : "").trim();
  const note = (m ? text.slice(0, m.index) : "").trim().split("\n").pop()?.slice(0, 300) || "";
  return { html, note };
}

export function fillAssets(html, assets) {
  return html.replace(/\{\{ASSET_(\d+)\}\}/g, (_, n) => assets[Number(n) - 1] || "");
}
const validAssets = list => (Array.isArray(list) ? list.slice(0, 6) : []).filter(a => imgParts(a));

// In-memory render jobs for motion (short-lived).
const jobs = new Map();
setInterval(() => { const cut = Date.now() - 60 * 60_000; for (const [id, j] of jobs) if (j.at < cut) jobs.delete(id); }, 5 * 60_000).unref();

export function designRoutes(limit) {
  const r = express.Router();

  r.get("/info", (_req, res) => res.json({ render: renderAvailable }));

  r.post("/key/check", limit(20, 60_000), async (req, res) => {
    const key = keyOf(req);
    if (!key) return res.status(400).json({ error: "That doesn't look like an Anthropic API key (it starts with sk-ant-)." });
    try { await callClaude(key, DESIGN_MODELS.haiku, "Reply with OK.", [{ role: "user", content: "ping" }], 5); res.json({ ok: true }); }
    catch (e) { res.status(e.status || 502).json({ error: e.message }); }
  });

  // Create or revise a design. history = earlier [{prompt, html}] turns for follow-up edits.
  r.post("/generate", limit(20, 60_000), express.json({ limit: "40mb" }), async (req, res) => {
    const key = keyOf(req);
    if (!key) return res.status(PLATFORM_CLAUDE ? 503 : 401).json({ error: PLATFORM_CLAUDE ? "Design isn't available yet. Please try again soon." : "Add your Anthropic API key in Keys first." });
    const b = req.body || {};
    const kind = b.kind === "motion" ? "motion" : "poster";
    const sizes = kind === "motion" ? MOTION_SIZES : POSTER_SIZES;
    const [w, h] = sizes[b.aspect] || (kind === "motion" ? MOTION_SIZES["9:16"] : POSTER_SIZES["4:5"]);
    const seconds = Math.max(3, Math.min(20, Number(b.duration) || 8));
    const model = DESIGN_MODELS[b.model] || DESIGN_MODELS.sonnet;
    const prompt = typeof b.prompt === "string" ? b.prompt.trim().slice(0, 8000) : "";
    if (!prompt) return res.status(400).json({ error: "Describe what you want to make." });
    const assets = validAssets(b.assets);
    const firstContent = [
      ...assets.map((a, i) => [{ type: "text", text: `Image {{ASSET_${i + 1}}}:` }, { type: "image", source: { type: "base64", ...imgParts(a) } }]).flat(),
    ];
    const messages = [];
    const history = Array.isArray(b.history) ? b.history.slice(-4) : [];
    if (history.length && typeof history[history.length - 1]?.html === "string") {
      const first = history[0];
      messages.push({ role: "user", content: [...firstContent, { type: "text", text: `Brief: ${String(first.prompt || "").slice(0, 8000)}` }] });
      const last = history[history.length - 1];
      messages.push({ role: "assistant", content: `Here is the current design.\n\`\`\`html\n${String(last.html).slice(0, 120_000)}\n\`\`\`` });
      messages.push({ role: "user", content: `Revise the design: ${prompt}\nReturn the complete updated HTML.` });
    } else {
      messages.push({ role: "user", content: [...firstContent, { type: "text", text: `Brief: ${prompt}` }] });
    }
    let paid = null;
    if (PLATFORM_CLAUDE) { paid = await charge(req, res, claudeHoldUSD(model, 16000), `Design (${kind}): ${prompt.slice(0, 80)}`); if (!paid) return; }
    let usage = null;
    try {
      const text = await callClaude(key, model, systemPrompt(kind, w, h, seconds, assets.length), messages, 16000, u => { usage = u; });
      if (paid) await settle(paid.ledger, claudeCostUSD(model, usage));
      const { html, note } = extractHtml(text);
      if (!/<html|<body|<div/i.test(html)) return res.status(502).json({ error: "Claude didn't return a design. Try rephrasing the brief." });
      res.json({ html, note, width: w, height: h, seconds, kind });
    } catch (e) {
      if (paid) await refund(paid.ledger);
      res.status(e.status || 502).json({ error: PLATFORM_CLAUDE && [401, 402].includes(e.status) ? "Design is temporarily unavailable. You were not charged." : e.message });
    }
  });

  r.post("/render", limit(20, 60_000), express.json({ limit: "40mb" }), async (req, res) => {
    if (!renderAvailable) return res.status(503).json({ error: "Rendering isn't available on this server." });
    const b = req.body || {};
    const kind = b.kind === "motion" ? "motion" : "poster";
    const sizes = kind === "motion" ? MOTION_SIZES : POSTER_SIZES;
    const [w, h] = sizes[b.aspect] || (kind === "motion" ? MOTION_SIZES["9:16"] : POSTER_SIZES["4:5"]);
    if (typeof b.html !== "string" || b.html.length > 400_000) return res.status(400).json({ error: "Nothing to render." });
    const html = fillAssets(b.html, validAssets(b.assets));
    if (kind === "poster") {
      try { const png = await renderPoster(html, w, h); res.type("image/png").send(png); }
      catch { res.status(500).json({ error: "Couldn't render this poster. Try generating it again." }); }
      return;
    }
    const seconds = Math.max(3, Math.min(20, Number(b.duration) || 8));
    const id = randomUUID();
    const job = { status: "processing", progress: 0, at: Date.now() };
    jobs.set(id, job);
    renderMotion(html, w, h, seconds, 30, p => { job.progress = p; })
      .then(buf => { job.status = "success"; job.buf = buf; })
      .catch(() => { job.status = "error"; job.error = "Couldn't render this animation. Try generating it again."; });
    res.json({ id });
  });

  r.get("/render/:id", limit(240, 60_000), (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ status: "error", error: "Render expired. Render again." });
    if (job.status === "success") { res.type("video/mp4").send(job.buf); return; }
    res.json({ status: job.status, progress: job.progress, error: job.error });
  });

  return r;
}
