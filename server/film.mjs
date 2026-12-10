// Sketcheaze walkthrough film: joins the short first-person clips made between renders into one
// cinematic video with a fade in, a title and a fade out. The clips come from the provider's CDN;
// the finished file is kept here for a few hours so the browser can fetch it and save it.
import express from "express";
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, promises as fsp } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { billingOn, userOf } from "./billing.mjs";

const DIR = path.join(tmpdir(), "sketcheaze-film");
await fsp.mkdir(DIR, { recursive: true });
const HOSTS = [/(^|\.)runware\.ai$/i];
const MAX_CLIPS = 24, MAX_CLIP_BYTES = 120 * 1024 * 1024;
const W = 1280, H = 720, FPS = 30;
const FONT = ["/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf"].find(f => existsSync(f));
const FONT_LIGHT = ["/usr/share/fonts/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/TTF/DejaVuSans.ttf"].find(f => existsSync(f)) || FONT;

const jobs = new Map(); // id -> { status, step, out, owner, error, at, dir }
setInterval(() => {
  const cut = Date.now() - 6 * 60 * 60_000;
  for (const [id, j] of jobs) if (j.at < cut) { jobs.delete(id); fsp.rm(j.dir, { recursive: true, force: true }).catch(() => {}); }
}, 15 * 60_000).unref();

function run(cmd, args, { capture = false, timeout = 15 * 60_000 } = {}) {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args);
    const out = []; let err = "";
    const t = setTimeout(() => p.kill("SIGKILL"), timeout);
    p.stdout.on("data", d => { if (capture) out.push(d); });
    p.stderr.on("data", d => { err += d; if (err.length > 20000) err = err.slice(-10000); });
    p.on("error", e => { clearTimeout(t); rej(e); });
    p.on("close", code => { clearTimeout(t); code === 0 ? res(Buffer.concat(out)) : rej(new Error(err.slice(-600) || `${cmd} exited ${code}`)); });
  });
}
const duration = async file => Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], { capture: true })).toString().trim()) || 0;

async function fetchTo(url, file) {
  const r = await fetch(url, { redirect: "follow" });
  if (!r.ok || !r.body) throw new Error(`Couldn't fetch a clip (${r.status}).`);
  const len = Number(r.headers.get("content-length") || 0);
  if (len > MAX_CLIP_BYTES) throw new Error("A clip is too large.");
  let n = 0;
  const src = Readable.fromWeb(r.body);
  src.on("data", c => { n += c.length; if (n > MAX_CLIP_BYTES) src.destroy(new Error("A clip is too large.")); });
  await pipeline(src, createWriteStream(file));
}

export async function makeFilm(job, clips, title, subtitle) {
  const files = [];
  for (let i = 0; i < clips.length; i++) {
    job.step = `Collecting clip ${i + 1} of ${clips.length}`;
    const f = path.join(job.dir, `c${i}.mp4`);
    await fetchTo(clips[i], f);
    files.push(f);
  }
  job.step = "Joining the film";
  // Neighbouring clips share a frame (each ends on the next one's first picture), so drop the
  // repeated first frame of every clip after the first and the cut is seamless.
  const lens = await Promise.all(files.map(duration));
  const skip = 1 / FPS;
  const total = lens.reduce((a, d, i) => a + Math.max(0.2, d - (i ? skip : 0)), 0);
  const parts = files.map((_, i) => `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1,format=yuv420p${i ? `,trim=start=${skip.toFixed(4)},setpts=PTS-STARTPTS` : ""}[v${i}]`);
  const cat = `${files.map((_, i) => `[v${i}]`).join("")}concat=n=${files.length}:v=1:a=0[cat]`;
  let chain = `[cat]fade=t=in:st=0:d=0.8,fade=t=out:st=${Math.max(0, total - 1.2).toFixed(2)}:d=1.2`;
  if (FONT && title) {
    await fsp.writeFile(path.join(job.dir, "title.txt"), title.slice(0, 60));
    await fsp.writeFile(path.join(job.dir, "sub.txt"), subtitle.slice(0, 80));
    const alpha = "if(lt(t,0.7),0,if(lt(t,1.5),(t-0.7)/0.8,if(lt(t,4.2),1,if(lt(t,5),(5-t)/0.8,0))))";
    const tf = path.join(job.dir, "title.txt").replace(/:/g, "\\:"), sf = path.join(job.dir, "sub.txt").replace(/:/g, "\\:");
    chain += `,drawtext=fontfile=${FONT}:textfile=${tf}:fontsize=46:fontcolor=white:x=64:y=h-140:alpha='${alpha}':shadowcolor=0x0B1730@0.6:shadowx=0:shadowy=2`;
    chain += `,drawtext=fontfile=${FONT_LIGHT}:textfile=${sf}:fontsize=22:fontcolor=0xFFD3C6:x=66:y=h-80:alpha='${alpha}':shadowcolor=0x0B1730@0.6:shadowx=0:shadowy=2`;
  }
  chain += "[out]";
  job.out = path.join(job.dir, "film.mp4");
  await run("ffmpeg", ["-y", "-v", "error", ...files.flatMap(f => ["-i", f]), "-filter_complex", [...parts, cat, chain].join(";"),
    "-map", "[out]", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", job.out]);
  for (const f of files) fsp.unlink(f).catch(() => {});
  job.status = "success"; job.step = "Done"; job.seconds = Math.round(total);
}

export function filmRoutes(limit) {
  const r = express.Router();
  r.post("/film", limit(6, 60_000), express.json({ limit: "64kb" }), async (req, res) => {
    const user = await userOf(req);
    if (billingOn && !user) return res.status(401).json({ error: "Please sign in to make a film.", code: "signin" });
    const clips = Array.isArray(req.body?.clips) ? req.body.clips.map(String) : [];
    if (clips.length < 1 || clips.length > MAX_CLIPS) return res.status(400).json({ error: `A film needs 1 to ${MAX_CLIPS} clips.` });
    for (const c of clips) {
      let u; try { u = new URL(c); } catch { return res.status(400).json({ error: "Bad clip link." }); }
      if (u.protocol !== "https:" || !HOSTS.some(rx => rx.test(u.hostname))) return res.status(400).json({ error: "Unsupported clip host." });
    }
    const id = randomUUID();
    const job = { status: "working", step: "Starting", owner: user?.id ?? null, at: Date.now(), dir: path.join(DIR, id) };
    await fsp.mkdir(job.dir, { recursive: true });
    jobs.set(id, job);
    res.json({ id });
    makeFilm(job, clips, String(req.body.title || "").replace(/[\r\n]+/g, " ").trim(), String(req.body.subtitle || "").replace(/[\r\n]+/g, " ").trim())
      .catch(e => { console.error("sketch film:", e.message); Object.assign(job, { status: "error", error: "Couldn't join the film. Please try again." }); });
  });
  r.get("/film/:id", limit(240, 60_000), async (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ status: "error", error: "This film has expired. Please make it again." });
    // The finished file is reachable by its unguessable id alone, so a <video> tag can play it.
    if (job.status === "success" && req.query.download === "1") return res.type("video/mp4").sendFile(job.out);
    if (job.owner) { const u = await userOf(req); if (!u || u.id !== job.owner) return res.status(404).json({ status: "error", error: "Not found." }); }
    res.json({ status: job.status, step: job.step, error: job.error, seconds: job.seconds });
  });
  return r;
}
