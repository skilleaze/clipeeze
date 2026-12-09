// Audio studio: speech in any voice, voice cloning (with consent), voice design from a description,
// sound effects and music. Everything runs on the platform's ElevenLabs key and the credit system.
import express from "express";
import { billingOn, charge, refund, rpc, userOf } from "./billing.mjs";

const ELEVEN = process.env.ELEVENLABS_API_KEY || "";
const API = "https://api.elevenlabs.io";
const TTS_USD_PER_CHAR = Number(process.env.TTS_USD_PER_CHAR) || 0.0003;
const SFX_USD_PER_SEC = Number(process.env.SFX_USD_PER_SEC) || 0.004;
const MUSIC_USD_PER_SEC = Number(process.env.MUSIC_USD_PER_SEC) || 0.005;
const DESIGN_USD = Number(process.env.VOICE_DESIGN_USD) || 0.06;
const CLONE_USD = Number(process.env.VOICE_CLONE_USD) || 0.05;
const MAX_VOICES = Number(process.env.MAX_VOICES_PER_USER) || 5;
const VOICE_ID = /^[A-Za-z0-9]{10,40}$/;
export const audioReady = () => billingOn && !!ELEVEN;

const hdr = (json = true) => ({ "xi-api-key": ELEVEN, ...(json ? { "Content-Type": "application/json" } : {}) });
async function fail(r, what) {
  const t = await r.text().catch(() => "");
  console.error(`eleven ${what}: ${r.status} ${t.slice(0, 300)}`);
  if (r.status === 401 || /quota|credits|limit_reached/i.test(t)) return Object.assign(new Error("Audio is temporarily unavailable. You were not charged."), { status: 503 });
  if (/voice_limit|maximum amount of custom voices/i.test(t)) return Object.assign(new Error("Voice saving is full right now. Please try again later. You were not charged."), { status: 503 });
  if (/safety|moderation|violat|blocked/i.test(t)) return Object.assign(new Error("That request can't be made. Try different words. You were not charged."), { status: 400 });
  return Object.assign(new Error(`Couldn't make the ${what}. Try again. You were not charged.`), { status: 502 });
}

// Library voices everyone can use (never other people's clones).
let cache = { at: 0, list: [] };
export async function publicVoices() {
  if (!ELEVEN) return [];
  if (Date.now() - cache.at < 3600_000 && cache.list.length) return cache.list;
  const r = await fetch(`${API}/v2/voices?page_size=100&category=premade`, { headers: hdr(false) });
  if (!r.ok) throw new Error(`voices ${r.status}`);
  const b = await r.json();
  const list = (b.voices || []).filter(v => !v.category || v.category === "premade").map(v => ({
    id: v.voice_id, name: v.name, preview: v.preview_url || null,
    gender: v.labels?.gender || "", accent: v.labels?.accent || "", age: v.labels?.age || "",
    about: v.labels?.description || v.labels?.descriptive || v.labels?.use_case || "",
  }));
  cache = { at: Date.now(), list };
  return list;
}
export const myVoices = uid => uid && billingOn ? rpc("cz_voices", { p_uid: uid }).catch(() => []) : [];
/** True when this user may speak with this voice: a library voice or one of their own. */
export async function canUseVoice(uid, id) {
  if (!VOICE_ID.test(id || "")) return false;
  if ((await publicVoices().catch(() => [])).some(v => v.id === id)) return true;
  return !!uid && (await rpc("cz_voice_owner", { p_voice: id }).catch(() => null)) === uid;
}
export async function speak(voiceId, text, model = "eleven_multilingual_v2") {
  const r = await fetch(`${API}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: "POST", headers: { ...hdr(), Accept: "audio/mpeg" }, body: JSON.stringify({ text, model_id: model }),
  });
  if (!r.ok) throw await fail(r, "voice");
  return Buffer.from(await r.arrayBuffer());
}
const dataUri = s => {
  const m = /^data:(audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(s || "");
  return m ? { type: m[1].toLowerCase(), buf: Buffer.from(m[2], "base64") } : null;
};
const sendAudio = (res, buf, balance) => res.set({ "Content-Type": "audio/mpeg", "Cache-Control": "no-store", "X-Balance": String(balance ?? "") }).send(buf);

export function audioRoutes(limit) {
  const r = express.Router();
  r.use(express.json({ limit: "25mb" }));
  const ensure = async (req, res) => {
    if (!audioReady()) { res.status(503).json({ error: "Audio isn't available yet. Please try again soon." }); return null; }
    const user = await userOf(req);
    if (!user) { res.status(401).json({ error: "Please sign in with Google to create.", code: "signin" }); return null; }
    return user;
  };

  r.get("/info", async (req, res) => {
    const user = await userOf(req).catch(() => null);
    let list = []; try { list = await publicVoices(); } catch (e) { console.error(e.message); }
    res.json({ available: audioReady(), voices: list, mine: await myVoices(user?.id), maxVoices: MAX_VOICES });
  });

  // Text to speech.
  r.post("/speech", limit(30, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const text = String(req.body?.text || "").trim().slice(0, 5000);
    const voice = String(req.body?.voice || "");
    if (!text) return res.status(400).json({ error: "Type what the voice should say." });
    if (!(await canUseVoice(user.id, voice))) return res.status(400).json({ error: "Choose a voice." });
    const paid = await charge(req, res, text.length * TTS_USD_PER_CHAR, `Speech (${text.length} chars)`); if (!paid) return;
    try { sendAudio(res, await speak(voice, text), paid.balance); }
    catch (e) { await refund(paid.ledger); res.status(e.status || 502).json({ error: e.message }); }
  });

  // Short sample of a voice (free, a few words).
  r.post("/sample", limit(20, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const voice = String(req.body?.voice || "");
    const text = String(req.body?.text || "Hi! This is how I sound on Clipeazy.").trim().slice(0, 120);
    if (!(await canUseVoice(user.id, voice))) return res.status(400).json({ error: "Choose a voice." });
    try { sendAudio(res, await speak(voice, text, "eleven_flash_v2_5")); }
    catch (e) { res.status(e.status || 502).json({ error: e.message.replace(" You were not charged.", "") }); }
  });

  // Clone a voice from a recording. The person must confirm they have the right to use it.
  r.post("/clone", limit(6, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const name = String(req.body?.name || "").trim().slice(0, 40);
    const file = dataUri(req.body?.audio);
    if (req.body?.consent !== true) return res.status(400).json({ error: "Please confirm this is your voice or you have permission to use it." });
    if (!name) return res.status(400).json({ error: "Give the voice a name." });
    if (!file) return res.status(400).json({ error: "Record or upload a clear voice sample (MP3, WAV or M4A)." });
    if (file.buf.length > 20_000_000) return res.status(400).json({ error: "Keep the sample under 20 MB (about 1 minute is perfect)." });
    const mine = await myVoices(user.id);
    if (mine.length >= MAX_VOICES) return res.status(400).json({ error: `You can keep up to ${MAX_VOICES} voices. Delete one to add another.` });
    const paid = await charge(req, res, CLONE_USD, `Voice clone (${name})`); if (!paid) return;
    try {
      const fd = new FormData();
      fd.append("name", `cz-${user.id.slice(0, 8)}-${name}`);
      fd.append("description", `Clipeazy user voice (${user.id})`);
      fd.append("remove_background_noise", "true");
      const ext = file.type.includes("wav") ? "wav" : file.type.includes("mp4") || file.type.includes("m4a") ? "m4a" : file.type.includes("webm") ? "webm" : file.type.includes("ogg") ? "ogg" : "mp3";
      fd.append("files", new Blob([file.buf], { type: file.type }), `sample.${ext}`);
      const rr = await fetch(`${API}/v1/voices/add`, { method: "POST", headers: hdr(false), body: fd });
      if (!rr.ok) throw await fail(rr, "voice clone");
      const { voice_id } = await rr.json();
      await rpc("cz_voice_add", { p_uid: user.id, p_voice: voice_id, p_name: name, p_kind: "clone" });
      res.json({ id: voice_id, name, kind: "clone" });
    } catch (e) { await refund(paid.ledger); res.status(e.status || 502).json({ error: e.message }); }
  });

  // Design a brand-new voice from words: returns three previews to choose from.
  r.post("/design", limit(10, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const description = String(req.body?.description || "").trim().slice(0, 1000);
    if (description.length < 20) return res.status(400).json({ error: "Describe the voice in a sentence or two (at least 20 letters)." });
    const paid = await charge(req, res, DESIGN_USD, "Voice design"); if (!paid) return;
    try {
      const rr = await fetch(`${API}/v1/text-to-voice/design`, { method: "POST", headers: hdr(),
        body: JSON.stringify({ voice_description: description, model_id: "eleven_multilingual_ttv_v2", auto_generate_text: true }) });
      if (!rr.ok) throw await fail(rr, "voice");
      const b = await rr.json();
      res.json({ previews: (b.previews || []).slice(0, 3).map(p => ({ id: p.generated_voice_id, audio: `data:${p.media_type || "audio/mpeg"};base64,${p.audio_base_64}` })), text: b.text || "" });
    } catch (e) { await refund(paid.ledger); res.status(e.status || 502).json({ error: e.message }); }
  });
  r.post("/design/save", limit(10, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const name = String(req.body?.name || "").trim().slice(0, 40);
    const gid = String(req.body?.id || "");
    const description = String(req.body?.description || "").trim().slice(0, 1000);
    if (!name || !/^[A-Za-z0-9_-]{6,80}$/.test(gid)) return res.status(400).json({ error: "Pick a preview and give the voice a name." });
    if ((await myVoices(user.id)).length >= MAX_VOICES) return res.status(400).json({ error: `You can keep up to ${MAX_VOICES} voices. Delete one to add another.` });
    try {
      const rr = await fetch(`${API}/v1/text-to-voice`, { method: "POST", headers: hdr(),
        body: JSON.stringify({ voice_name: `cz-${user.id.slice(0, 8)}-${name}`, voice_description: description || name, generated_voice_id: gid }) });
      if (!rr.ok) throw await fail(rr, "voice");
      const { voice_id } = await rr.json();
      await rpc("cz_voice_add", { p_uid: user.id, p_voice: voice_id, p_name: name, p_kind: "design" });
      res.json({ id: voice_id, name, kind: "design" });
    } catch (e) { res.status(e.status || 502).json({ error: e.message.replace(" You were not charged.", "") }); }
  });

  r.delete("/voices/:id", limit(20, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const id = String(req.params.id);
    if (!VOICE_ID.test(id) || !(await rpc("cz_voice_del", { p_uid: user.id, p_voice: id }).catch(() => false))) return res.status(404).json({ error: "Voice not found." });
    fetch(`${API}/v1/voices/${encodeURIComponent(id)}`, { method: "DELETE", headers: hdr(false) }).catch(() => {});
    res.json({ ok: true });
  });

  r.post("/sfx", limit(20, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const text = String(req.body?.prompt || "").trim().slice(0, 450);
    const secs = Math.min(22, Math.max(1, Math.round(Number(req.body?.seconds) || 5)));
    if (!text) return res.status(400).json({ error: "Describe the sound." });
    const paid = await charge(req, res, secs * SFX_USD_PER_SEC, `Sound effect (${secs}s)`); if (!paid) return;
    try {
      const rr = await fetch(`${API}/v1/sound-generation?output_format=mp3_44100_128`, { method: "POST", headers: hdr(),
        body: JSON.stringify({ text, duration_seconds: secs, prompt_influence: 0.4 }) });
      if (!rr.ok) throw await fail(rr, "sound");
      sendAudio(res, Buffer.from(await rr.arrayBuffer()), paid.balance);
    } catch (e) { await refund(paid.ledger); res.status(e.status || 502).json({ error: e.message }); }
  });

  r.post("/music", limit(10, 60_000), async (req, res) => {
    const user = await ensure(req, res); if (!user) return;
    const prompt = String(req.body?.prompt || "").trim().slice(0, 2000);
    const secs = Math.min(180, Math.max(10, Math.round(Number(req.body?.seconds) || 30)));
    if (!prompt) return res.status(400).json({ error: "Describe the music." });
    const paid = await charge(req, res, secs * MUSIC_USD_PER_SEC, `Music (${secs}s)`); if (!paid) return;
    try {
      const rr = await fetch(`${API}/v1/music?output_format=mp3_44100_128`, { method: "POST", headers: hdr(),
        body: JSON.stringify({ prompt, music_length_ms: secs * 1000, model_id: "music_v1", force_instrumental: req.body?.instrumental === true }) });
      if (!rr.ok) throw await fail(rr, "music");
      sendAudio(res, Buffer.from(await rr.arrayBuffer()), paid.balance);
    } catch (e) { await refund(paid.ledger); res.status(e.status || 502).json({ error: e.message }); }
  });
  return r;
}
