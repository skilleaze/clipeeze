// AI video editor: visitors upload clips, Claude looks at sampled frames and writes an
// edit plan (cuts, order, speed, aspect, titles, logo, fades), and ffmpeg renders it.
import express from "express";
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, promises as fsp } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { callClaude, DESIGN_MODELS, PLATFORM_CLAUDE } from "./design.mjs";
import { platform, charge, settle, refund, claudeCostUSD, claudeHoldUSD } from "./billing.mjs";

const DIR = path.join(tmpdir(), "clipeeze-edit");
await fsp.mkdir(DIR, { recursive: true });
const MAX_UPLOAD = 300 * 1024 * 1024;
const OUT_SIZES = { "9:16": [1080, 1920], "16:9": [1920, 1080], "1:1": [1080, 1080], "4:5": [1080, 1350] };
const FONT = ["/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf"].find(f => existsSync(f));

const clips = new Map(); // id -> { file, duration, width, height, audio, at }
const jobs = new Map();  // id -> { status, step, plan, out, error, at }
setInterval(async () => {
  const cut = Date.now() - 2 * 60 * 60_000;
  for (const [id, c] of clips) if (c.at < cut) { clips.delete(id); fsp.unlink(c.file).catch(() => {}); }
  for (const [id, j] of jobs) if (j.at < cut) { jobs.delete(id); if (j.out) fsp.unlink(j.out).catch(() => {}); }
}, 10 * 60_000).unref();

function run(cmd, args, { capture = false } = {}) {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args);
    const out = []; let err = "";
    p.stdout.on("data", d => { if (capture) out.push(d); });
    p.stderr.on("data", d => { err += d; if (err.length > 20000) err = err.slice(-10000); });
    p.on("error", rej);
    p.on("close", code => code === 0 ? res(Buffer.concat(out)) : rej(new Error(err.slice(-600))));
  });
}

async function probe(file) {
  const out = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", file], { capture: true });
  const j = JSON.parse(out.toString());
  const v = (j.streams || []).find(s => s.codec_type === "video");
  if (!v) throw new Error("No video stream");
  return { duration: Number(j.format?.duration) || 0, width: v.width, height: v.height, audio: (j.streams || []).some(s => s.codec_type === "audio") };
}

async function frames(clip, n) {
  const shots = [];
  for (let i = 0; i < n; i++) {
    const t = Math.min(clip.duration - 0.05, (clip.duration * (i + 0.5)) / n);
    const jpg = await run("ffmpeg", ["-v", "error", "-ss", t.toFixed(2), "-i", clip.file, "-frames:v", "1", "-vf", "scale=384:-2", "-q:v", "6", "-f", "image2", "-c:v", "mjpeg", "pipe:1"], { capture: true }).catch(() => null);
    if (jpg?.length) shots.push({ t, b64: jpg.toString("base64") });
  }
  return shots;
}

const SYSTEM = `You are an expert short-form video editor inside Clipeazy. You receive one or more uploaded clips (as sampled frames with timestamps) and an instruction.
Return ONLY a JSON object (no prose, no code fence) with this shape:
{
 "summary": "one sentence describing the edit",
 "segments": [ { "clip": 1, "start": 0.0, "end": 4.2, "speed": 1 } ],
 "aspect": "9:16" | "16:9" | "1:1" | "4:5" | "original",
 "fit": "crop" | "blur",
 "texts": [ { "text": "Short title", "start": 0.0, "end": 2.5, "position": "top" | "center" | "bottom", "size": "small" | "medium" | "large", "style": "box" | "plain" } ],
 "logo": { "position": "top-left" | "top-right" | "bottom-left" | "bottom-right" } | null,
 "fadeIn": 0.3, "fadeOut": 0.5,
 "audio": "keep" | "mute"
}
Rules: segment times are seconds within that clip (0 ≤ start < end ≤ clip duration); segments play in the listed order; speed between 0.5 and 2; text times are on the FINAL timeline; keep each text under 60 characters; only include a logo if a logo image was provided; choose "blur" fit when cropping would cut off important content; keep total length reasonable (under 180s) and honour any requested length. Use the frames to pick the strongest moments and cut dull parts when asked.`;

function clampPlan(p, clipList, hasLogo) {
  const segs = (Array.isArray(p.segments) ? p.segments : []).map(s => {
    const c = clipList[(Number(s.clip) || 1) - 1];
    if (!c) return null;
    const start = Math.max(0, Math.min(c.duration - 0.1, Number(s.start) || 0));
    const end = Math.max(start + 0.1, Math.min(c.duration, Number(s.end) || c.duration));
    return { clip: clipList.indexOf(c), start, end, speed: Math.max(0.5, Math.min(2, Number(s.speed) || 1)) };
  }).filter(Boolean).slice(0, 60);
  if (!segs.length) segs.push(...clipList.map((c, i) => ({ clip: i, start: 0, end: c.duration, speed: 1 })));
  const total = segs.reduce((a, s) => a + (s.end - s.start) / s.speed, 0);
  const texts = (Array.isArray(p.texts) ? p.texts : []).slice(0, 20).map(t => ({
    text: String(t.text || "").replace(/[\r\n]+/g, " ").slice(0, 80),
    start: Math.max(0, Number(t.start) || 0), end: Math.min(total, Number(t.end) || total),
    position: ["top", "center", "bottom"].includes(t.position) ? t.position : "bottom",
    size: ["small", "medium", "large"].includes(t.size) ? t.size : "medium",
    style: t.style === "plain" ? "plain" : "box",
  })).filter(t => t.text && t.end > t.start);
  return {
    summary: String(p.summary || "").slice(0, 300),
    segments: segs, total,
    aspect: ["9:16", "16:9", "1:1", "4:5", "original"].includes(p.aspect) ? p.aspect : "original",
    fit: p.fit === "blur" ? "blur" : "crop",
    texts,
    logo: hasLogo && p.logo ? { position: ["top-left", "top-right", "bottom-left", "bottom-right"].includes(p.logo.position) ? p.logo.position : "top-right" } : null,
    fadeIn: Math.max(0, Math.min(2, Number(p.fadeIn) || 0)), fadeOut: Math.max(0, Math.min(2, Number(p.fadeOut) || 0)),
    audio: p.audio === "mute" ? "mute" : "keep",
  };
}

const even = n => Math.max(2, Math.round(n / 2) * 2);
function wrap(text, maxChars) {
  const words = text.split(/\s+/); const lines = []; let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > maxChars && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
  if (cur) lines.push(cur);
  return lines.slice(0, 4).join("\n");
}

async function render(job, plan, clipList, logoFile) {
  const work = path.join(DIR, `job-${randomUUID()}`);
  await fsp.mkdir(work, { recursive: true });
  try {
    const first = clipList[plan.segments[0].clip];
    let [W, H] = OUT_SIZES[plan.aspect] || [first.width, first.height];
    const scaleDown = Math.min(1, 1920 / Math.max(W, H)); W = even(W * scaleDown); H = even(H * scaleDown);
    const parts = [];
    for (const [i, s] of plan.segments.entries()) {
      job.step = `Cutting segment ${i + 1} of ${plan.segments.length}`;
      const c = clipList[s.clip];
      const fit = plan.fit === "blur"
        ? `split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:2[bg];[b]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`
        : `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
      const v = `[0:v]setpts=(PTS-STARTPTS)/${s.speed},${fit},fps=30,setsar=1,format=yuv420p[v]`;
      const dur = (s.end - s.start) / s.speed;
      const a = c.audio && plan.audio === "keep" ? `[0:a]asetpts=PTS-STARTPTS,atempo=${s.speed},aresample=48000,aformat=channel_layouts=stereo[a]` : `anullsrc=r=48000:cl=stereo,atrim=0:${dur.toFixed(3)}[a]`;
      const out = path.join(work, `seg${i}.mp4`);
      await run("ffmpeg", ["-y", "-v", "error", "-ss", s.start.toFixed(3), "-to", s.end.toFixed(3), "-i", c.file,
        "-filter_complex", `${v};${a}`, "-map", "[v]", "-map", "[a]", "-t", dur.toFixed(3),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "160k", "-shortest", out]);
      parts.push(out);
    }
    job.step = "Joining clips";
    const list = path.join(work, "list.txt");
    await fsp.writeFile(list, parts.map(p => `file '${p}'`).join("\n"));
    const joined = path.join(work, "joined.mp4");
    await run("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined]);
    const total = (await probe(joined)).duration || plan.total;

    job.step = "Adding titles and finishing";
    const filters = []; let last = "0:v";
    for (const [i, t] of plan.texts.entries()) {
      const fs = Math.round(H * (t.size === "large" ? 0.05 : t.size === "small" ? 0.03 : 0.04) * (W < H ? 1 : 0.9));
      const tf = path.join(work, `t${i}.txt`);
      await fsp.writeFile(tf, wrap(t.text, Math.max(10, Math.floor((W * 0.86) / (fs * 0.56)))));
      const y = t.position === "top" ? `${Math.round(H * 0.1)}` : t.position === "center" ? "(h-text_h)/2" : `h-text_h-${Math.round(H * 0.12)}`;
      const box = t.style === "box" ? `:box=1:boxcolor=black@0.55:boxborderw=${Math.round(fs * 0.4)}` : `:borderw=${Math.max(2, Math.round(fs * 0.06))}:bordercolor=black@0.8`;
      filters.push(`[${last}]drawtext=fontfile='${FONT}':textfile='${tf}':fontcolor=white:fontsize=${fs}:line_spacing=${Math.round(fs * 0.25)}:x=(w-text_w)/2:y=${y}${box}:enable='between(t,${t.start.toFixed(2)},${t.end.toFixed(2)})'[t${i}]`);
      last = `t${i}`;
    }
    const inputs = ["-i", joined];
    if (plan.logo && logoFile) {
      inputs.push("-i", logoFile);
      const m = Math.round(Math.min(W, H) * 0.05);
      const pos = { "top-left": `${m}:${m}`, "top-right": `W-w-${m}:${m}`, "bottom-left": `${m}:H-h-${m}`, "bottom-right": `W-w-${m}:H-h-${m}` }[plan.logo.position];
      filters.push(`[1:v]scale=${Math.round(W * 0.18)}:-1[lg]`, `[${last}][lg]overlay=${pos}[lo]`);
      last = "lo";
    }
    const fades = [];
    if (plan.fadeIn) fades.push(`fade=t=in:st=0:d=${plan.fadeIn}`);
    if (plan.fadeOut && total > plan.fadeOut) fades.push(`fade=t=out:st=${(total - plan.fadeOut).toFixed(2)}:d=${plan.fadeOut}`);
    filters.push(`[${last}]${fades.length ? fades.join(",") + "," : ""}format=yuv420p[vout]`);
    const afades = [];
    if (plan.fadeIn) afades.push(`afade=t=in:st=0:d=${plan.fadeIn}`);
    if (plan.fadeOut && total > plan.fadeOut) afades.push(`afade=t=out:st=${(total - plan.fadeOut).toFixed(2)}:d=${plan.fadeOut}`);
    filters.push(`[0:a]${afades.length ? afades.join(",") : "anull"}[aout]`);
    const out = path.join(DIR, `out-${randomUUID()}.mp4`);
    await run("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", filters.join(";"), "-map", "[vout]", "-map", "[aout]",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out]);
    return out;
  } finally { fsp.rm(work, { recursive: true, force: true }).catch(() => {}); }
}

export function editorRoutes(limit) {
  const r = express.Router();

  r.post("/upload", limit(30, 60_000), async (req, res) => {
    const len = Number(req.get("content-length") || 0);
    if (!/^video\//.test(req.get("content-type") || "")) return res.status(415).json({ error: "Please upload a video file (MP4, MOV or WEBM)." });
    if (len > MAX_UPLOAD) return res.status(413).json({ error: "Videos must be under 300 MB." });
    const id = randomUUID();
    const file = path.join(DIR, `${id}.upload`);
    let seen = 0;
    req.on("data", d => { seen += d.length; if (seen > MAX_UPLOAD) req.destroy(); });
    try {
      await pipeline(req, createWriteStream(file));
      const meta = await probe(file);
      if (!meta.duration || meta.duration > 600) { fsp.unlink(file).catch(() => {}); return res.status(400).json({ error: "Clips must be shorter than 10 minutes." }); }
      clips.set(id, { file, ...meta, at: Date.now() });
      res.json({ id, ...meta });
    } catch { fsp.unlink(file).catch(() => {}); res.status(400).json({ error: "Couldn't read this video. Try MP4 or MOV." }); }
  });

  r.post("/run", limit(10, 60_000), express.json({ limit: "15mb" }), async (req, res) => {
    const key = PLATFORM_CLAUDE ? platform.anthropic : req.get("x-anthropic-key")?.trim();
    if (!key || !(PLATFORM_CLAUDE || /^sk-ant-[A-Za-z0-9_\-]{20,300}$/.test(key))) return res.status(PLATFORM_CLAUDE ? 503 : 401).json({ error: PLATFORM_CLAUDE ? "Video edit isn't available yet. Please try again soon." : "Add your Anthropic API key in Keys first." });
    const b = req.body || {};
    const clipList = (Array.isArray(b.clips) ? b.clips : []).slice(0, 8).map(id => clips.get(id)).filter(Boolean);
    if (!clipList.length) return res.status(400).json({ error: "Upload at least one clip first (uploads expire after 2 hours)." });
    const instruction = typeof b.instruction === "string" ? b.instruction.trim().slice(0, 4000) : "";
    if (!instruction) return res.status(400).json({ error: "Tell Claude how to edit the video." });
    let logoFile = null;
    const lm = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(b.logo || "");
    if (lm) { logoFile = path.join(DIR, `logo-${randomUUID()}.${lm[1] === "jpeg" ? "jpg" : lm[1]}`); await fsp.writeFile(logoFile, Buffer.from(lm[2], "base64")); }
    const model = DESIGN_MODELS[b.model] || DESIGN_MODELS.sonnet;
    let paid = null;
    if (PLATFORM_CLAUDE) { paid = await charge(req, res, claudeHoldUSD(model, 4000, 60000), `Video edit: ${instruction.slice(0, 80)}`); if (!paid) return; }
    const id = randomUUID();
    const job = { status: "processing", step: "Watching your clips", at: Date.now() };
    jobs.set(id, job);
    res.json({ id });
    (async () => {
      const content = [];
      for (const [i, c] of clipList.entries()) {
        content.push({ type: "text", text: `Clip ${i + 1}: ${c.duration.toFixed(1)}s, ${c.width}×${c.height}, ${c.audio ? "has audio" : "no audio"}. Frames:` });
        for (const f of await frames(c, Math.max(4, Math.min(12, Math.ceil(c.duration / 3))))) {
          content.push({ type: "text", text: `Clip ${i + 1} at ${f.t.toFixed(1)}s:` }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: f.b64 } });
        }
      }
      content.push({ type: "text", text: `Requested output aspect: ${b.aspect || "decide"}. Logo image provided: ${logoFile ? "yes" : "no"}.\nInstruction: ${instruction}` });
      job.step = "Claude is planning the edit";
      let usage = null;
      const text = await callClaude(key, model, SYSTEM, [{ role: "user", content }], 4000, u => { usage = u; });
      if (paid) { await settle(paid.ledger, claudeCostUSD(model, usage)); paid.settled = true; }
      const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
      let raw; try { raw = JSON.parse(json); } catch { throw new Error("Claude's edit plan couldn't be read. Try again."); }
      if (["9:16", "16:9", "1:1", "4:5"].includes(b.aspect)) raw.aspect = b.aspect;
      const plan = clampPlan(raw, clipList, !!logoFile);
      job.plan = plan;
      job.out = await render(job, plan, clipList, logoFile);
      job.status = "success"; job.step = "Done";
    })().catch(e => { if (paid && !paid.settled) refund(paid.ledger); job.status = "error"; job.error = e.status ? e.message : /Claude/.test(e.message) ? e.message : "The edit couldn't be rendered. Try a simpler instruction."; })
      .finally(() => { if (logoFile) fsp.unlink(logoFile).catch(() => {}); });
  });

  r.get("/job/:id", limit(240, 60_000), (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ status: "error", error: "This edit expired. Run it again." });
    if (job.status === "success" && req.query.download === "1") return res.type("video/mp4").sendFile(job.out);
    res.json({ status: job.status, step: job.step, error: job.error, summary: job.plan?.summary, total: job.plan?.total });
  });

  return r;
}
export const _test = { render, probe, clampPlan, frames };
