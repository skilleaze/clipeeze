// Talking avatars: a photo + a script (spoken by an ElevenLabs voice) or an uploaded voice recording,
// animated with ByteDance OmniHuman on Runware. Uses the platform's keys and the credit system.
import express from "express";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { billingOn, platform, charge, refund, pending, userOf } from "./billing.mjs";

const run = promisify(execFile);
const ELEVEN = process.env.ELEVENLABS_API_KEY || "";
const PUBLIC_URL = (process.env.PUBLIC_URL || "https://clipeeze-production.up.railway.app").replace(/\/+$/, "");
const TTS_USD_PER_CHAR = Number(process.env.TTS_USD_PER_CHAR) || 0.0003;
const MAX_SECONDS = 60;
const DIR = path.join(os.tmpdir(), "clipeazy-avatar");

export const AVATAR_MODELS = {
  standard: { id: "bytedance:5@1", name: "OmniHuman", perSecond: 0.0924 },
  pro: { id: "bytedance:5@2", name: "OmniHuman 1.5", perSecond: 0.132 },
};

// Lip-sync an uploaded video of the person to new speech.
export const LIPSYNC_MODELS = {
  standard: { id: "sync:lipsync-2@1", name: "Lipsync 2", perSecond: 0.044 },
  pro: { id: "sync:lipsync-2-pro@1", name: "Lipsync 2 Pro", perSecond: 0.0733 },
};
const videos = new Map(); // id -> { file, duration, at }

// Temporary audio files Runware downloads while it makes the video.
const audios = new Map(); // id -> { file, type, at }
setInterval(async () => {
  const cut = Date.now() - 3 * 3600_000;
  for (const [id, a] of audios) if (a.at < cut) { audios.delete(id); fsp.unlink(a.file).catch(() => {}); }
  for (const [id, v] of videos) if (v.at < cut) { videos.delete(id); fsp.unlink(v.file).catch(() => {}); }
}, 600_000).unref();

let voiceCache = { at: 0, list: [] };
async function voices() {
  if (!ELEVEN) return [];
  if (Date.now() - voiceCache.at < 3600_000 && voiceCache.list.length) return voiceCache.list;
  const r = await fetch("https://api.elevenlabs.io/v2/voices?page_size=100", { headers: { "xi-api-key": ELEVEN } });
  if (!r.ok) throw new Error(`voices ${r.status}`);
  const b = await r.json();
  const list = (b.voices || []).map(v => ({
    id: v.voice_id, name: v.name, preview: v.preview_url || null,
    gender: v.labels?.gender || "", accent: v.labels?.accent || "", age: v.labels?.age || "",
    about: v.labels?.description || v.labels?.descriptive || v.labels?.use_case || "",
    mine: v.category === "cloned" || v.category === "generated" || v.category === "professional",
  }));
  voiceCache = { at: Date.now(), list };
  return list;
}

async function speak(voiceId, text) {
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: "POST", headers: { "xi-api-key": ELEVEN, "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    if (r.status === 401) throw Object.assign(new Error("The voice service is unavailable right now."), { status: 503 });
    if (/quota|credits/i.test(t)) throw Object.assign(new Error("The voice service is temporarily unavailable."), { status: 503 });
    throw Object.assign(new Error("Couldn't create the voice. Try a shorter script."), { status: 502 });
  }
  return Buffer.from(await r.arrayBuffer());
}

async function probeVideo(file) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", file], { timeout: 20_000 });
  const j = JSON.parse(stdout);
  const st = j.streams?.[0]; const d = Number(j.format?.duration);
  if (!st || !Number.isFinite(d) || d <= 0) throw new Error("no video");
  return { width: st.width, height: st.height, duration: d };
}
// Make the person's clip as long as the speech: play it forward then backward (no visible jump), repeat, trim.
async function fitVideo(src, seconds, out) {
  const bounce = out.replace(/\.mp4$/, "-b.mp4");
  await run("ffmpeg", ["-y", "-v", "error", "-t", "15", "-i", src, "-an",
    "-filter_complex", "[0:v]scale='min(1280,iw)':-2,fps=25,format=yuv420p,split[a][b];[b]reverse[r];[a][r]concat=n=2:v=1:a=0[v]",
    "-map", "[v]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", bounce], { timeout: 180_000 });
  await run("ffmpeg", ["-y", "-v", "error", "-stream_loop", "-1", "-i", bounce, "-t", String(seconds), "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-movflags", "+faststart", out], { timeout: 180_000 });
  fsp.unlink(bounce).catch(() => {});
}

async function duration(file) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { timeout: 20_000 });
  const d = Number(stdout.trim());
  if (!Number.isFinite(d) || d <= 0) throw new Error("bad audio");
  return d;
}

const dataUri = (s, kind) => {
  const m = new RegExp(`^data:(${kind}\\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$`, "i").exec(s || "");
  return m ? { type: m[1].toLowerCase(), buf: Buffer.from(m[2], "base64") } : null;
};

export function avatarRoutes({ limit, runware, friendlyError }) {
  const r = express.Router();
  const ready = () => billingOn && !!platform.runware;

  r.get("/info", async (_req, res) => {
    let list = [];
    try { list = await voices(); } catch (e) { console.error(e.message); }
    res.json({ available: ready(), voices: list, tts: !!ELEVEN && list.length > 0, maxSeconds: MAX_SECONDS,
      models: Object.entries(AVATAR_MODELS).map(([k, m]) => ({ key: k, name: m.name, perSecond: m.perSecond })) });
  });

  r.get("/media/:id", (req, res) => {
    const id = String(req.params.id).replace(/\.\w+$/, "");
    const v = videos.get(`fit:${id}`);
    if (!v) return res.status(404).end();
    res.type("video/mp4").sendFile(v.file);
  });

  // Upload the person's video (raw body). Returns an id used by /create.
  r.post("/upload-video", limit(20, 60_000), express.raw({ type: "*/*", limit: "150mb" }), async (req, res) => {
    const user = await userOf(req);
    if (!user) return res.status(401).json({ error: "Please sign in with Google to create.", code: "signin" });
    if (!req.body?.length) return res.status(400).json({ error: "Choose a video file." });
    await fsp.mkdir(DIR, { recursive: true });
    const id = randomUUID(); const file = path.join(DIR, `src-${id}`);
    await fsp.writeFile(file, req.body);
    try {
      const meta = await probeVideo(file);
      if (meta.duration > 120) { fsp.unlink(file).catch(() => {}); return res.status(400).json({ error: "Use a clip under 2 minutes. 5 to 15 seconds of the person looking at the camera is ideal." }); }
      videos.set(id, { file, duration: meta.duration, at: Date.now(), owner: user.id });
      res.json({ id, duration: meta.duration });
    } catch { fsp.unlink(file).catch(() => {}); res.status(400).json({ error: "Couldn't read that video. Try an MP4 or MOV." }); }
  });

  r.get("/audio/:id", (req, res) => {
    const a = audios.get(String(req.params.id).replace(/\.\w+$/, ""));
    if (!a) return res.status(404).end();
    res.type(a.type).sendFile(a.file);
  });

  // Hear the script in the chosen voice before making the video (counts toward nothing; short scripts only).
  r.post("/preview", limit(20, 60_000), express.json({ limit: "32kb" }), async (req, res) => {
    if (!ELEVEN) return res.status(503).json({ error: "Voices aren't available yet." });
    const text = String(req.body?.text || "").trim().slice(0, 200);
    const voice = String(req.body?.voice || "");
    if (!text || !/^[A-Za-z0-9]{10,40}$/.test(voice)) return res.status(400).json({ error: "Type a few words first." });
    try { res.type("audio/mpeg").send(await speak(voice, text)); }
    catch (e) { res.status(e.status || 502).json({ error: e.message }); }
  });

  r.post("/create", limit(10, 60_000), express.json({ limit: "30mb" }), async (req, res) => {
    if (!ready()) return res.status(503).json({ error: "Avatars aren't available yet. Please try again soon." });
    const b = req.body || {};
    const src = typeof b.videoId === "string" ? videos.get(b.videoId) : null;
    if (b.videoId && !src) return res.status(400).json({ error: "That video upload expired. Upload it again." });
    const model = src ? (LIPSYNC_MODELS[b.model] || LIPSYNC_MODELS.standard) : (AVATAR_MODELS[b.model] || AVATAR_MODELS.standard);
    if (!src) {
      const img = dataUri(b.image, "image");
      if (!img || !/png|jpe?g|webp/.test(img.type)) return res.status(400).json({ error: "Upload a photo (JPG, PNG or WebP) of the person." });
      if (img.buf.length > 9_000_000) return res.status(400).json({ error: "That photo is too large. Use one under 9 MB." });
    }
    const script = typeof b.script === "string" ? b.script.trim().slice(0, 1500) : "";
    const voice = typeof b.voice === "string" ? b.voice : "";
    const upload = dataUri(b.audio, "audio");
    if (!script && !upload) return res.status(400).json({ error: "Type what they should say, or upload a voice recording." });
    if (script && !upload && (!ELEVEN || !/^[A-Za-z0-9]{10,40}$/.test(voice))) return res.status(400).json({ error: "Choose a voice." });

    await fsp.mkdir(DIR, { recursive: true });
    const id = randomUUID();
    let file, type, ttsUSD = 0;
    try {
      if (upload) {
        if (upload.buf.length > 20_000_000) return res.status(400).json({ error: "That recording is too large. Keep it under 20 MB." });
        type = upload.type.includes("wav") ? "audio/wav" : upload.type.includes("mp4") || upload.type.includes("m4a") ? "audio/mp4" : "audio/mpeg";
        file = path.join(DIR, `${id}.${type === "audio/wav" ? "wav" : type === "audio/mp4" ? "m4a" : "mp3"}`);
        await fsp.writeFile(file, upload.buf);
      } else {
        const user = await userOf(req);
        if (!user) return res.status(401).json({ error: "Please sign in with Google to create.", code: "signin" });
        const mp3 = await speak(voice, script);
        ttsUSD = script.length * TTS_USD_PER_CHAR;
        type = "audio/mpeg"; file = path.join(DIR, `${id}.mp3`);
        await fsp.writeFile(file, mp3);
      }
      let secs;
      try { secs = await duration(file); } catch { fsp.unlink(file).catch(() => {}); return res.status(400).json({ error: "Couldn't read that recording. Try an MP3 or WAV file." }); }
      if (secs > MAX_SECONDS) { fsp.unlink(file).catch(() => {}); return res.status(400).json({ error: `Keep it under ${MAX_SECONDS} seconds (this is ${Math.round(secs)}s). Shorten the script or recording.` }); }

      let fitted = null;
      if (src) {
        fitted = path.join(DIR, `fit-${id}.mp4`);
        try { await fitVideo(src.file, Math.ceil(secs * 10) / 10, fitted); }
        catch (e) { console.error("fit:", e.message); fsp.unlink(file).catch(() => {}); return res.status(400).json({ error: "Couldn't prepare that video. Try a different clip." }); }
      }
      const paid = await charge(req, res, Math.ceil(secs) * model.perSecond + ttsUSD, `Avatar (${model.name}, ${Math.ceil(secs)}s)`);
      if (!paid) { fsp.unlink(file).catch(() => {}); if (fitted) fsp.unlink(fitted).catch(() => {}); return; }
      audios.set(id, { file, type, at: Date.now() });
      if (fitted) videos.set(`fit:${id}`, { file: fitted, at: Date.now() });

      const taskUUID = randomUUID();
      const audioUrl = `${PUBLIC_URL}/api/avatar/audio/${id}.${file.split(".").pop()}`;
      const task = src ? {
        taskType: "videoInference", taskUUID, model: model.id, deliveryMethod: "async", includeCost: true, outputFormat: "MP4",
        inputs: { video: `${PUBLIC_URL}/api/avatar/media/${id}.mp4`, audio: audioUrl },
        providerSettings: { sync: { syncMode: "cut_off", occlusionDetectionEnabled: true } },
      } : {
        taskType: "videoInference", taskUUID, model: model.id, deliveryMethod: "async", includeCost: true, outputFormat: "MP4",
        inputs: model.id === "bytedance:5@1"
          ? { referenceImages: [b.image], audio: `${PUBLIC_URL}/api/avatar/audio/${id}.${file.split(".").pop()}` }
          : { image: b.image, audio: `${PUBLIC_URL}/api/avatar/audio/${id}.${file.split(".").pop()}` },
        ...(model.id === "bytedance:5@2" && typeof b.direction === "string" && b.direction.trim() ? { positivePrompt: b.direction.trim().slice(0, 500) } : {}),
      };
      const { status, body } = await runware(platform.runware, [task]);
      if (status !== 200 || body.errors?.length) {
        await refund(paid.ledger);
        const f = friendlyError(status, body);
        return res.status(f.status === 402 ? 503 : f.status).json({ error: f.status === 402 ? "Avatars are temporarily unavailable. You were not charged." : `${f.error} You were not charged.` });
      }
      pending.set(taskUUID, { ledger: paid.ledger, at: Date.now() });
      res.json({ taskUUID, seconds: Math.ceil(secs), balance: paid.balance });
    } catch (e) {
      if (file) fsp.unlink(file).catch(() => {});
      console.error("avatar:", e.message);
      res.status(e.status || 502).json({ error: e.status ? e.message : "Couldn't start the avatar video. Try again." });
    }
  });
  return r;
}
