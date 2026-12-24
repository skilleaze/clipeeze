// Audio studio on Runware (no ElevenLabs): voiceovers, free voice cloning, voice design,
// sound effects and music. Free options use free/near-free models with a daily allowance;
// paid options use the credit system.
import express from "express";
import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { billingOn, platform, charge, settle, refund, rpc, userOf } from "./billing.mjs";

const RUNWARE = "https://api.runware.ai/v1";
const PUBLIC_URL = (process.env.PUBLIC_URL || "https://clipeeze-production.up.railway.app").replace(/\/+$/, "");
const MAX_VOICES = Number(process.env.MAX_VOICES_PER_USER) || 5;
const FREE_VOICE_PER_DAY = Number(process.env.FREE_VOICE_PER_DAY) || 20;
const FREE_MUSIC_PER_DAY = Number(process.env.FREE_MUSIC_PER_DAY) || 3;
const DIR = path.join(os.tmpdir(), "clipeazy-audio");
const VOICE_ID = /^[0-9a-f]{32}$/;

export const MODELS = {
  voiceFree: "heygen:voice@1.0-turbo-free",
  voicePro: "heygen:voice@1.0-turbo",        // $0.000004 per character
  design: "alibaba:qwen@3-tts-1.7b-voicedesign", // $0.000015 per character
  musicFree: "runware:ace-step@v1.5-turbo",   // compute-billed, about $0.002 a track
  musicPro: "minimax:music@2.6",              // $0.15 a song, vocals and lyrics
  sfx: "mirelo:1@1",                          // $0.01 per second
};
const PRICE = { voicePro: 0.000004, design: 0.000015, musicPro: 0.15, sfx: 0.01 };

// HeyGen's public voices (same set on the free and paid models).
export const VOICES = [
  ["fca00394b42949c2a939acd456e3291f", "Bram", "male", "Calm and gentle"],
  ["41f17b4ebd334ac99a91c2aada5f86d7", "Cecily", "female", "Warm and friendly"],
  ["69a83c97b51a4bb5a3d0fb0ce1699431", "Corinne", "female", "Bright and energetic"],
  ["3195f3da04c94984a0a77a4b757c8119", "Elowen", "female", "Warm and soothing"],
  ["5f9c155f4108437f970c308c95b06e11", "Ewan", "male", "Bright and energetic"],
  ["6ab7f456be114a109f8c8006567f638c", "Felicity", "female", "Upbeat and lively"],
  ["826be797681d4b1a92042b54b3c75c64", "Gareth", "male", "Conversational and easygoing"],
  ["9b71011176ac49ee8d0936c36566d665", "Hugh", "male", "Firm and measured"],
  ["660022d4c7ff428cbb5787685e8df571", "Iona", "female", "Bright and energetic"],
  ["f415c3cd23db47c1b4fe834387d26449", "Jocelyn", "female", "Bright and energetic"],
  ["7e48c8d406b04a8089c5eb3cd057cb2e", "Jonah", "male", "Clear and professional"],
  ["d322a996ccc54505a170d5f9db7fd7dd", "Kieran", "male", "Warm and friendly"],
  ["049413e41c334753984c294d694afb5c", "Lucian", "male", "Conversational and easygoing"],
  ["880609d7e76e4360ba44e65f0774d4e6", "Marielle", "female", "Upbeat and lively"],
  ["aa9746e325ff46d482a54fe5bc87890f", "Meredith", "female", "Serious and composed"],
  ["83548de556df48ba8c09c42a57c51d85", "Nadine", "female", "Calm and gentle"],
  ["48476d5a314943149b9522fb666b128a", "Noelle", "female", "Warm and soothing"],
  ["7bb4df56d7714d33bb88ed1dde8128f6", "Rory", "male", "Upbeat and lively"],
  ["75300849b571414c8d62693289cb6509", "Sabrina", "female", "Upbeat and lively"],
  ["8be9884ebd16499fbe0efb274e769ed5", "Simon", "male", "Calm and gentle"],
  ["95fae2bb58b647c58ea32e6667f86b0e", "Soren", "male", "Firm and measured"],
  ["a6752292cd204ac4a80a25fb575b1327", "Tabitha", "female", "Conversational and easygoing"],
  ["f43e55ae9fb540c6b62e23081c951748", "Vincent", "male", "Thoughtful and clear"],
  ["742d54da82fb46a8be11480d9ec6e3c3", "Weston", "male", "Warm and friendly"],
].map(([id, name, gender, about]) => ({ id, name, gender, about, accent: "", age: "", preview: null }));
const PUBLIC_IDS = new Set(VOICES.map(v => v.id));

export const audioReady = () => !!platform.runware;
export const publicVoices = async () => VOICES;
const isPartner = uid => typeof uid === "string" && uid.startsWith("partner-");
export const myVoices = uid => uid && billingOn && !isPartner(uid) ? rpc("cz_voices", { p_uid: uid }).catch(() => []) : [];
export async function canUseVoice(uid, id) {
  if (PUBLIC_IDS.has(id)) return true;
  // Partner apps keep their own customers' cloned voices.
  if (isPartner(uid)) return VOICE_ID.test(id || "");
  return !!uid && VOICE_ID.test(id || "") && (await rpc("cz_voice_owner", { p_voice: id }).catch(() => null)) === uid;
}

// Free daily allowance per user (resets each UTC day).
const voiceCap = uid => billingOn ? rpc("cz_me", { p_uid: uid }).then(m => Number(m.plan_voices) || 3).catch(() => MAX_VOICES) : Promise.resolve(MAX_VOICES);
const daily = new Map();
function useFree(uid, kind, max) {
  const key = `${uid}:${kind}:${new Date().toISOString().slice(0, 10)}`;
  const n = (daily.get(key) || 0) + 1;
  if (n > max) return false;
  daily.set(key, n); return true;
}
setInterval(() => { const today = new Date().toISOString().slice(0, 10); for (const k of daily.keys()) if (!k.endsWith(today)) daily.delete(k); }, 3600_000).unref();

// Temporary files Runware downloads (voice samples to clone).
const temp = new Map();
setInterval(() => { const cut = Date.now() - 3600_000; for (const [id, t] of temp) if (t.at < cut) { temp.delete(id); fsp.unlink(t.file).catch(() => {}); } }, 600_000).unref();

const err = (status, message) => Object.assign(new Error(message), { status });
async function run(task, timeoutMs = 120_000) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(RUNWARE, { method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${platform.runware}` },
      body: JSON.stringify([{ taskType: "audioInference", taskUUID: randomUUID(), includeCost: true, outputFormat: "MP3", outputType: "URL", ...task }]) });
    const body = await r.json().catch(() => ({}));
    const e = body.errors?.[0];
    if (!r.ok || e) {
      const m = String(e?.message || "");
      console.error("runware audio:", r.status, JSON.stringify(e || body).slice(0, 300));
      if (/safety|moderation|content|policy/i.test(m)) throw err(400, "That request can't be made. Try different words.");
      if (/capacity|busy|rate|limit|unavailable|queue/i.test(m) || r.status === 429 || r.status === 503) throw err(503, "The free option is busy right now. Try again in a minute, or use the faster option.");
      if (/insufficient|credit|balance/i.test(m)) throw err(503, "Audio is temporarily unavailable.");
      if (/audio|duration|recording|voice/i.test(m) && /input|reference|clone|invalid/i.test(m)) throw err(400, "That recording couldn't be used. Use 10 to 60 seconds of clear speech with no music.");
      throw err(502, "Couldn't make the audio. Try again.");
    }
    const d = body.data?.[0] || {};
    if (!d.audioURL) throw err(502, "Couldn't make the audio. Try again.");
    const a = await fetch(d.audioURL);
    if (!a.ok) throw err(502, "Couldn't fetch the audio. Try again.");
    return { buf: Buffer.from(await a.arrayBuffer()), cost: Number(d.cost) || 0, voiceId: d.outputs?.voiceId || d.voiceId || null };
  } catch (e) {
    if (e.name === "AbortError") throw err(504, "That took too long. Try a shorter request.");
    throw e;
  } finally { clearTimeout(t); }
}

/** Clones a voice from a clear speech recording. Partner voices are kept by the partner, not saved here. */
export async function cloneVoice(user, name, buf, type) {
  await fsp.mkdir(DIR, { recursive: true });
  const id = randomUUID();
  const ext = type.includes("wav") ? "wav" : type.includes("mp4") || type.includes("m4a") ? "m4a" : type.includes("webm") ? "webm" : type.includes("ogg") ? "ogg" : "mp3";
  const f = path.join(DIR, `${id}.${ext}`);
  await fsp.writeFile(f, buf);
  temp.set(id, { file: f, type, at: Date.now() });
  try {
    const out = await run({ model: MODELS.voiceFree, inputs: { audio: `${PUBLIC_URL}/api/audio/tmp/${id}.${ext}` }, speech: { text: `Hi, this is ${name}. This is my voice on Clipeazy.` } }, 180_000);
    if (!out.voiceId || !VOICE_ID.test(out.voiceId)) throw err(502, "Couldn't save that voice. Try a clearer recording.");
    if (!user.partner) await rpc("cz_voice_add", { p_uid: user.id, p_voice: out.voiceId, p_name: name, p_kind: "clone" });
    return out;
  } finally { temp.delete(id); fsp.unlink(f).catch(() => {}); }
}

/** Speak text in a voice (paid model, cost is tiny). Used by voiceovers and talking avatars. */
export async function speakWith(voice, text, free = false) {
  return run({ model: free ? MODELS.voiceFree : MODELS.voicePro, speech: { text, voice } });
}
export const speak = async (voice, text) => (await speakWith(voice, text)).buf;

const dataUri = s => {
  const m = /^data:(audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(s || "");
  return m ? { type: m[1].toLowerCase(), buf: Buffer.from(m[2], "base64") } : null;
};
const send = (res, buf, extra = {}) => res.set({ "Content-Type": "audio/mpeg", "Cache-Control": "no-store", ...extra }).send(buf);

export function audioRoutes(limit) {
  const r = express.Router();
  r.get("/tmp/:id", (req, res) => {
    const t = temp.get(String(req.params.id).replace(/\.\w+$/, ""));
    if (!t) return res.status(404).end();
    res.type(t.type).sendFile(t.file);
  });
  r.use(express.json({ limit: "25mb" }));
  const ensure = async (req, res) => {
    if (!audioReady()) { res.status(503).json({ error: "Audio isn't available yet. Please try again soon." }); return null; }
    const user = await userOf(req);
    if (!user) { res.status(401).json({ error: "Please sign in with Google to create.", code: "signin" }); return null; }
    return user;
  };
  const fail = (res, e) => res.status(e.status || 502).json({ error: e.status ? e.message : "Something went wrong. Try again." });

  r.get("/info", async (req, res) => {
    const user = await userOf(req).catch(() => null);
    res.json({ available: audioReady(), voices: VOICES, mine: await myVoices(user?.id), maxVoices: user ? await voiceCap(user.id) : MAX_VOICES,
      free: { voicePerDay: FREE_VOICE_PER_DAY, musicPerDay: FREE_MUSIC_PER_DAY } });
  });

  // Voiceover. tier "free" (daily allowance, may be slower) or "pro" (credits).
  r.post("/speech", limit(30, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const text = String(req.body?.text || "").trim().slice(0, 5000);
    const voice = String(req.body?.voice || "");
    const free = req.body?.tier !== "pro";
    if (!text) return res.status(400).json({ error: "Type what the voice should say." });
    if (!(await canUseVoice(user.id, voice))) return res.status(400).json({ error: "Choose a voice." });
    if (free) {
      if (text.length > 1500) return res.status(400).json({ error: "Free voiceovers are up to 1,500 characters. Shorten it or choose Pro." });
      if (!useFree(user.id, "voice", FREE_VOICE_PER_DAY)) return res.status(429).json({ error: `You've used today's ${FREE_VOICE_PER_DAY} free voiceovers. Choose Pro or come back tomorrow.` });
      try { send(res, (await speakWith(voice, text, true)).buf); } catch (e) { fail(res, e); }
      return;
    }
    const paid = await charge(req, res, Math.max(0.001, text.length * PRICE.voicePro), `Voiceover (${text.length} chars)`); if (!paid) return;
    try { const out = await speakWith(voice, text); if (out.cost) settle(paid.ledger, out.cost); send(res, out.buf); }
    catch (e) { await refund(paid.ledger); fail(res, e); }
  });

  // Free sample of a voice (a few words).
  r.post("/sample", limit(20, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const voice = String(req.body?.voice || "");
    if (!(await canUseVoice(user.id, voice))) return res.status(400).json({ error: "Choose a voice." });
    try { send(res, (await speakWith(voice, "Hi! This is how I sound on Clipeazy.", true)).buf); } catch (e) { fail(res, e); }
  });

  // Clone a voice from a recording, free. The person must confirm they may use it.
  r.post("/clone", limit(6, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const name = String(req.body?.name || "").trim().slice(0, 40);
    const file = dataUri(req.body?.audio);
    if (req.body?.consent !== true) return res.status(400).json({ error: "Please confirm this is your voice or you have permission to use it." });
    if (!name) return res.status(400).json({ error: "Give the voice a name." });
    if (!file) return res.status(400).json({ error: "Record or upload a clear voice sample (MP3, WAV or M4A)." });
    if (file.buf.length > 20_000_000) return res.status(400).json({ error: "Keep the sample under 20 MB (about 1 minute is perfect)." });
    if (!user.partner) { const cap = await voiceCap(user.id); if ((await myVoices(user.id)).length >= cap) return res.status(400).json({ error: `Your plan keeps up to ${cap} voices. Delete one, or move to a bigger plan.` }); }
    try {
      const out = await cloneVoice(user, name, file.buf, file.type);
      res.json({ id: out.voiceId, name, kind: "clone", sample: `data:audio/mpeg;base64,${out.buf.toString("base64")}` });
    } catch (e) { fail(res, e); }
  });

  // Design a new voice from a description: makes a sample with Qwen VoiceDesign, then saves it
  // as a reusable voice by cloning that sample (so it sounds the same every time).
  r.post("/design", limit(10, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const description = String(req.body?.description || "").trim().slice(0, 800);
    const name = String(req.body?.name || "").trim().slice(0, 40);
    if (description.length < 15) return res.status(400).json({ error: "Describe the voice in a sentence (at least 15 letters)." });
    if (!name) return res.status(400).json({ error: "Give the voice a name." });
    if (!user.partner) { const cap = await voiceCap(user.id); if ((await myVoices(user.id)).length >= cap) return res.status(400).json({ error: `Your plan keeps up to ${cap} voices. Delete one, or move to a bigger plan.` }); }
    const line = "Hello there! Thanks for listening. I can read your scripts, ads and stories in exactly this voice, clearly and naturally, every single time.";
    const paid = await charge(req, res, Math.max(0.002, line.length * PRICE.design), "Voice design"); if (!paid) return;
    let id;
    try {
      const sample = await run({ model: MODELS.design, positivePrompt: description, speech: { text: line, voice: "design" } }, 180_000);
      if (sample.cost) settle(paid.ledger, sample.cost);
      await fsp.mkdir(DIR, { recursive: true });
      id = randomUUID();
      const f = path.join(DIR, `${id}.mp3`); await fsp.writeFile(f, sample.buf);
      temp.set(id, { file: f, type: "audio/mpeg", at: Date.now() });
      const out = await run({ model: MODELS.voiceFree, inputs: { audio: `${PUBLIC_URL}/api/audio/tmp/${id}.mp3` }, speech: { text: `Hi, I'm ${name}. Nice to meet you.` } }, 180_000);
      if (!out.voiceId || !VOICE_ID.test(out.voiceId)) throw err(502, "Couldn't save that voice. Try again.");
      await rpc("cz_voice_add", { p_uid: user.id, p_voice: out.voiceId, p_name: name, p_kind: "design" });
      res.json({ id: out.voiceId, name, kind: "design", sample: `data:audio/mpeg;base64,${sample.buf.toString("base64")}` });
    } catch (e) { await refund(paid.ledger); fail(res, e); }
    finally { if (id) { const t = temp.get(id); temp.delete(id); if (t) fsp.unlink(t.file).catch(() => {}); } }
  });

  r.delete("/voices/:id", limit(20, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const id = String(req.params.id);
    if (!VOICE_ID.test(id) || !(await rpc("cz_voice_del", { p_uid: user.id, p_voice: id }).catch(() => false))) return res.status(404).json({ error: "Voice not found." });
    res.json({ ok: true });
  });

  r.post("/sfx", limit(20, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const prompt = String(req.body?.prompt || "").trim().slice(0, 1000);
    const secs = Math.min(10, Math.max(1, Math.round(Number(req.body?.seconds) || 5)));
    if (prompt.length < 2) return res.status(400).json({ error: "Describe the sound." });
    const paid = await charge(req, res, secs * PRICE.sfx, `Sound effect (${secs}s)`); if (!paid) return;
    try { const out = await run({ model: MODELS.sfx, positivePrompt: prompt, duration: secs }); if (out.cost) settle(paid.ledger, out.cost); send(res, out.buf); }
    catch (e) { await refund(paid.ledger); fail(res, e); }
  });

  // Music. tier "free" = ACE-Step (daily allowance), "pro" = MiniMax Music with singing and lyrics.
  r.post("/music", limit(10, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const prompt = String(req.body?.prompt || "").trim().slice(0, 2000);
    const lyrics = String(req.body?.lyrics || "").trim().slice(0, 3000);
    const instrumental = req.body?.instrumental === true;
    const free = req.body?.tier !== "pro";
    if (prompt.length < 2) return res.status(400).json({ error: "Describe the music." });
    if (free) {
      const secs = Math.min(120, Math.max(30, Math.round(Number(req.body?.seconds) || 30)));
      if (!useFree(user.id, "music", FREE_MUSIC_PER_DAY)) return res.status(429).json({ error: `You've used today's ${FREE_MUSIC_PER_DAY} free tracks. Choose Pro or come back tomorrow.` });
      try {
        const settings = { vocalLanguage: instrumental || !lyrics ? "unknown" : "en", ...(lyrics.length >= 10 && !instrumental ? { lyrics } : {}) };
        send(res, (await run({ model: MODELS.musicFree, positivePrompt: instrumental ? `${prompt}, instrumental` : prompt, duration: secs, settings }, 240_000)).buf);
      } catch (e) { fail(res, e); }
      return;
    }
    const paid = await charge(req, res, PRICE.musicPro, "Music (Pro)"); if (!paid) return;
    try {
      const settings = instrumental ? { instrumental: true } : lyrics ? { lyrics } : { lyricsOptimizer: true };
      const out = await run({ model: MODELS.musicPro, positivePrompt: prompt, settings }, 300_000);
      if (out.cost) settle(paid.ledger, out.cost); send(res, out.buf);
    } catch (e) { await refund(paid.ledger); fail(res, e); }
  });
  return r;
}
