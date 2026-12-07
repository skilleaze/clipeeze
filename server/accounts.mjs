// Accounts: verifies Supabase sessions, keeps each user's provider keys encrypted
// (AES-256-GCM with a server-only VAULT_KEY), and fetches provider media for saving.
import express from "express";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const SB_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SB_KEY = process.env.SUPABASE_KEY || "";
const VAULT = process.env.VAULT_KEY ? Buffer.from(process.env.VAULT_KEY, "base64") : null;
export const accountsEnabled = !!(SB_URL && SB_KEY && VAULT && VAULT.length === 32);
export const publicConfig = () => accountsEnabled ? { supabaseUrl: SB_URL, supabaseKey: SB_KEY } : {};

function encrypt(obj) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", VAULT, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
function decrypt(b64) {
  const buf = Buffer.from(b64, "base64");
  const d = createDecipheriv("aes-256-gcm", VAULT, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8"));
}

async function userFrom(req) {
  const token = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || token.length > 4000) return null;
  const r = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return u?.id ? { id: u.id, token } : null;
}
const rest = (user, path, init = {}) => fetch(`${SB_URL}/rest/v1/${path}`, {
  ...init, headers: { apikey: SB_KEY, Authorization: `Bearer ${user.token}`, "Content-Type": "application/json", ...(init.headers || {}) },
});

const KEY_FIELDS = ["runware", "cfToken", "cfAccount", "google", "anthropic"];
const MEDIA_HOSTS = [/(^|\.)runware\.ai$/i, /^image\.pollinations\.ai$/i];

export function accountRoutes(limit) {
  const r = express.Router();
  r.use((req, res, next) => accountsEnabled ? next() : res.status(404).json({ error: "Accounts are not enabled on this server." }));

  r.get("/vault", limit(60, 60_000), async (req, res) => {
    const user = await userFrom(req); if (!user) return res.status(401).json({ error: "Please sign in again." });
    const q = await rest(user, `user_keys?select=ciphertext&user_id=eq.${user.id}`);
    const rows = q.ok ? await q.json() : [];
    if (!rows[0]?.ciphertext) return res.json({ keys: null });
    try { res.json({ keys: decrypt(rows[0].ciphertext) }); } catch { res.json({ keys: null }); }
  });

  r.put("/vault", limit(30, 60_000), express.json({ limit: "8kb" }), async (req, res) => {
    const user = await userFrom(req); if (!user) return res.status(401).json({ error: "Please sign in again." });
    const keys = {};
    for (const f of KEY_FIELDS) { const v = req.body?.keys?.[f]; keys[f] = typeof v === "string" ? v.trim().slice(0, 300) : ""; }
    if (!KEY_FIELDS.some(f => keys[f])) {
      await rest(user, `user_keys?user_id=eq.${user.id}`, { method: "DELETE" });
      return res.json({ ok: true });
    }
    const w = await rest(user, "user_keys?on_conflict=user_id", {
      method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ user_id: user.id, ciphertext: encrypt(keys), updated_at: new Date().toISOString() }),
    });
    if (!w.ok) return res.status(502).json({ error: "Couldn't save your keys to your account." });
    res.json({ ok: true });
  });

  // Fetch a finished generation from the provider so the browser can save it to the user's library.
  r.get("/media", limit(120, 60_000), async (req, res) => {
    const user = await userFrom(req); if (!user) return res.status(401).json({ error: "Please sign in again." });
    let u; try { u = new URL(String(req.query.url || "")); } catch { return res.status(400).json({ error: "Bad URL." }); }
    if (u.protocol !== "https:" || !MEDIA_HOSTS.some(rx => rx.test(u.hostname))) return res.status(400).json({ error: "Unsupported media host." });
    const up = await fetch(u, { redirect: "follow" });
    const type = up.headers.get("content-type") || "application/octet-stream";
    if (!up.ok || !/^(image|video)\//.test(type)) return res.status(502).json({ error: "Couldn't fetch the media." });
    const buf = Buffer.from(await up.arrayBuffer());
    if (buf.length > 200 * 1024 * 1024) return res.status(413).json({ error: "File too large." });
    res.type(type).send(buf);
  });

  return r;
}
