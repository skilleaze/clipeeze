// Billing: everyone uses the platform's own provider keys. Each signed-in user has a
// prepaid balance (topped up with Dodo Payments) and a markup the admin sets.
// Money moves only through Postgres functions that require BILLING_SECRET.
import express from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SB_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SB_KEY = process.env.SUPABASE_KEY || "";
const SECRET = process.env.BILLING_SECRET || "";
const ADMINS = (process.env.ADMIN_EMAILS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
// A variable left as a placeholder ("paste ...") counts as not set.
function envKey(name) { const v = (process.env[name] || "").trim(); return /^paste|^<|^$/i.test(v) ? "" : v; }
export const platform = {
  runware: envKey("RUNWARE_API_KEY"),
  anthropic: envKey("ANTHROPIC_API_KEY") || envKey("ANTHROPIC_API_KEY_BACKUP"),
  anthropicBackup: envKey("ANTHROPIC_API_KEY") ? envKey("ANTHROPIC_API_KEY_BACKUP") : "",
  cfAccount: process.env.CF_ACCOUNT_ID || "",
  cfToken: process.env.CF_API_TOKEN || "",
};
// If the main Anthropic key is rejected, out of credit or rate-limited, try the backup key once.
const FAILOVER = new Set([401, 402, 403, 429, 529]);
// Spare keys tried in order after the main one: ANTHROPIC_API_KEY_BACKUP, then ANTHROPIC_API_KEY_BACKUP_2.
const SPARES = [envKey("ANTHROPIC_API_KEY_BACKUP"), envKey("ANTHROPIC_API_KEY_BACKUP_2")].filter(k => k && k !== platform.anthropic);
export async function withAnthropicBackup(key, run) {
  try { return await run(key); }
  catch (e) {
    if (key !== platform.anthropic || !FAILOVER.has(e.status) || !SPARES.length) throw e;
    let last = e
    for (const [i, spare] of SPARES.entries()) {
      console.error(`anthropic: key failed (${last.status}: ${last.message}); retrying with spare key ${i + 1}`);
      try { return await run(spare); } catch (e2) { last = e2; if (!FAILOVER.has(e2.status)) throw e2; }
    }
    throw last;
  }
}
// On start-up, log whether each Anthropic key works (never the key itself).
if (process.env.NODE_ENV !== "test") setTimeout(async () => {
  const base = process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com";
  for (const [name, key] of [["main", envKey("ANTHROPIC_API_KEY")], ["backup", envKey("ANTHROPIC_API_KEY_BACKUP")], ["backup 2", envKey("ANTHROPIC_API_KEY_BACKUP_2")]]) {
    if (!key) { console.log(`anthropic ${name} key: not set`); continue; }
    try {
      const r = await fetch(`${base}/v1/models?limit=1`, { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } });
      const b = await r.json().catch(() => ({}));
      console.log(`anthropic ${name} key (…${key.slice(-4)}): ${r.ok ? "OK" : `FAILED ${r.status} ${b?.error?.message || ""}`}`);
    } catch (e) { console.log(`anthropic ${name} key: check failed (${e.message})`); }
  }
}, 3000).unref();
const DODO_KEY = envKey("DODO_API_KEY");
const DODO_WEBHOOK = envKey("DODO_WEBHOOK_SECRET");
const DODO_BASE = process.env.DODO_MODE === "live" ? "https://live.dodopayments.com" : "https://test.dodopayments.com";
const PUBLIC_URL = (process.env.PUBLIC_URL || "https://clipeeze-production.up.railway.app").replace(/\/+$/, "");
// Payments started on a sister site (Sketcheaze) return there.
const RETURN_ORIGINS = [PUBLIC_URL, ...(process.env.EXTRA_PUBLIC_URLS || "https://sketch.liveeze.com,https://sketcheaze.com,https://www.sketcheaze.com").split(",")].map(s => s.trim().replace(/\/+$/, "")).filter(Boolean);
const returnUrl = req => {
  const o = (req.get("origin") || "").replace(/\/+$/, "");
  const base = RETURN_ORIGINS.includes(o) ? o : PUBLIC_URL;
  const page = req.body?.from === "sketch" && base === PUBLIC_URL ? "/sketch/" : "/";
  return `${base}${page}?topup=done`;
};

// Sketcheaze charges at least 2.4x the provider cost (140% markup), so even with the largest plan bonus
// (20% extra credits) at least half of what the customer pays is margin.
export const SKETCH_MIN_MARKUP = 140;
export const SKETCH_TRIAL_DAYS = 3;
export const fromSketch = req => /sketch\.liveeze\.com|sketcheaze\.com|\/sketch\//.test(`${req.get("origin") || ""} ${req.get("referer") || ""}`) || req.body?.from === "sketch";
// Checkout shows every payment method switched on in the Dodo dashboard (cards, Google Pay, Apple Pay, UPI and more).
export const billingOn = !!(SB_URL && SB_KEY && SECRET);
export const MICRO = 1_000_000;

const here = path.dirname(fileURLToPath(import.meta.url));
const catalog = Object.fromEntries(JSON.parse(readFileSync(path.join(here, "catalog.json"), "utf8")).map(m => [m.id, m]));

export async function rpc(fn, args) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_secret: SECRET, ...args }),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`billing ${fn}: ${r.status} ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}

// Partner apps (Posteeze) call the studio server-to-server with a private key.
// They pay with their own credits, so nothing is taken from a Clipeazy wallet.
// PARTNER_KEYS="posteeze:<secret>,other:<secret>"
const PARTNERS = (process.env.PARTNER_KEYS || "").split(",").map(s => s.trim()).filter(Boolean)
  .map(s => { const i = s.indexOf(":"); return { name: s.slice(0, i), key: s.slice(i + 1) }; }).filter(p => p.name && p.key.length >= 24);
export function partnerOf(req) {
  const got = req.get("x-partner-key") || "";
  if (!got || !PARTNERS.length) return null;
  const a = Buffer.from(got);
  for (const p of PARTNERS) {
    const b = Buffer.from(p.key);
    if (a.length === b.length && timingSafeEqual(a, b)) return p.name;
  }
  return null;
}

export async function userOf(req) {
  const partner = partnerOf(req);
  if (partner) return { id: `partner-${partner}`, email: `${partner}@partner.clipeazy`, partner };
  const token = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || token.length > 4000 || !SB_URL) return null;
  const r = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return u?.id ? { id: u.id, email: (u.email || "").toLowerCase() } : null;
}
const isAdmin = u => !!u && ADMINS.includes(u.email);

// Provider cost estimate in USD for a Runware model + choice (same rules the studio shows).
export function estimateUSD(modelId, c) {
  const m = catalog[modelId];
  if (!m || m.provider !== "runware" || !m.rates?.length) return null;
  const lc = r => r.label.toLowerCase();
  let pool = m.rates;
  const by = f => { const p = pool.filter(f); if (p.length) pool = p; };
  by(r => lc(r).includes("draft") === !!c.draft);
  if (c.tier) by(r => lc(r).includes(String(c.tier).toLowerCase()));
  if (m.audio) by(r => c.audio ? /audio/.test(lc(r)) && !/no audio|without audio/.test(lc(r)) : !/audio/.test(lc(r)) || /no audio|without audio/.test(lc(r)));
  if (c.aspect) by(r => lc(r).includes(c.aspect));
  const unit = Math.max(...pool.map(r => r.amount));
  return m.kind === "video" ? unit * (c.duration || 5) : unit * (c.count || 1);
}

// Claude prices, USD per million tokens (input, output).
const CLAUDE_PRICES = { "claude-opus-5-5": [4, 20], "claude-sonnet-5-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5] };
export const claudeCostUSD = (model, usage) => {
  const [i, o] = CLAUDE_PRICES[model] || [4, 20];
  return ((usage?.input_tokens || 0) * i + (usage?.output_tokens || 0) * o) / 1e6;
};
export const claudeHoldUSD = (model, maxOut, inputGuess = 20000) => {
  const [i, o] = CLAUDE_PRICES[model] || [4, 20];
  return (inputGuess * i + maxOut * o) / 1e6;
};

const money = n => `${Math.ceil(n / 1000).toLocaleString("en-US")} credits`;

/** Takes payment before a generation. Sends the error response itself and returns null when it can't. */
export async function charge(req, res, costUSD, note, opts = {}) {
  const user = await userOf(req);
  if (!user) { res.status(401).json({ error: "Please sign in with Google to create.", code: "signin" }); return null; }
  if (user.partner) {
    console.log(JSON.stringify({ partnerUsage: user.partner, usd: Number.isFinite(costUSD) ? +costUSD.toFixed(4) : null, note: String(note).slice(0, 120), at: new Date().toISOString() }));
    return { user, ledger: null, price: costUSD ?? 0, balance: null, partner: user.partner };
  }
  if (costUSD == null || !Number.isFinite(costUSD)) { res.status(400).json({ error: "This option can't be priced right now. Try another setting or model." }); return null; }
  const out = opts.minMarkup
    ? await rpc("cz_charge_min", { p_uid: user.id, p_cost: Math.ceil(costUSD * MICRO), p_ref: null, p_note: String(note).slice(0, 200), p_min_markup: opts.minMarkup })
    : await rpc("cz_charge", { p_uid: user.id, p_cost: Math.ceil(costUSD * MICRO), p_ref: null, p_note: String(note).slice(0, 200) });
  if (!out.ok) {
    if (await autoTopup(user.id)) {
      res.status(402).json({ error: "We're adding credits from your saved card. Try again in a few seconds.", code: "topping_up" });
      return null;
    }
    res.status(402).json({ error: "Add credits to keep creating.", code: "credit" });
    return null;
  }
  // Top up early so the balance rarely runs out mid-project.
  rpc("cz_me", { p_uid: user.id }).then(me => {
    if (me.auto_on && me.balance < me.auto_amount_cents * 10000 * 0.3) autoTopup(user.id);
  }).catch(() => {});
  return { user, ledger: out.ledger, price: out.price, balance: out.balance };
}
export const settle = (ledger, actualUSD) => !ledger ? Promise.resolve() : rpc("cz_settle", { p_ledger: ledger, p_actual_cost: Math.ceil(actualUSD * MICRO) }).catch(e => console.error(e.message));
export const refund = (ledger, note) => !ledger ? Promise.resolve() : rpc("cz_refund", { p_ledger: ledger, p_note: note || null }).catch(e => console.error(e.message));

// Runware tasks finish later: remember which charge belongs to which task.
export const pending = new Map(); // taskUUID -> { ledger, at }
setInterval(() => { const cut = Date.now() - 3 * 3600_000; for (const [k, v] of pending) if (v.at < cut) pending.delete(k); }, 600_000).unref();

// ---- Dodo Payments --------------------------------------------------------
async function dodo(pathname, body, method = "POST") {
  const r = await fetch(`${DODO_BASE}${pathname}`, {
    method, headers: { Authorization: `Bearer ${DODO_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Dodo ${pathname}: ${r.status} ${JSON.stringify(out).slice(0, 300)}`);
  return out;
}
async function creditProduct() {
  if (process.env.DODO_PRODUCT_ID) return process.env.DODO_PRODUCT_ID;
  const existing = await rpc("cz_admin_product", { p_product: null, p_kind: "once" });
  if (existing) return existing;
  const p = await dodo("/products", {
    name: "Clipeazy credits", description: "Prepaid credit for AI video, image and design generation on Clipeazy.",
    tax_category: "digital_products",
    price: { type: "one_time_price", currency: "USD", price: 500, discount_bps: 0, purchasing_power_parity: false, pay_what_you_want: true, suggested_price: 1000, tax_inclusive: false },
  });
  const id = p.product_id || p.id;
  if (!id) throw new Error("Dodo did not return a product id");
  await rpc("cz_admin_product", { p_product: id, p_kind: "once" });
  return id;
}
// Pay-as-you-go: an on-demand subscription lets us charge the saved card when credits run low.
async function autopayProduct() {
  if (process.env.DODO_SUB_PRODUCT_ID) return process.env.DODO_SUB_PRODUCT_ID;
  const existing = await rpc("cz_admin_product", { p_product: null, p_kind: "sub" });
  if (existing) return existing;
  const p = await dodo("/products", {
    name: "Clipeazy pay as you go", description: "Adds credits to your Clipeazy account automatically when they run low. Cancel any time.",
    tax_category: "digital_products",
    price: { type: "recurring_price", currency: "USD", price: 1000, discount_bps: 0, purchasing_power_parity: false, tax_inclusive: false,
      payment_frequency_count: 1, payment_frequency_interval: "Year", subscription_period_count: 10, subscription_period_interval: "Year" },
  });
  const id = p.product_id || p.id;
  if (!id) throw new Error("Dodo did not return a product id");
  await rpc("cz_admin_product", { p_product: id, p_kind: "sub" });
  return id;
}
// Membership plans (Starter, Creator, Pro, Studio): one recurring Dodo product per plan.
// Each monthly payment adds that plan's credits.
const PLAN_ID = /^[a-z0-9-]{2,24}$/;
async function planProduct(plan) {
  if (plan.dodo_product_id) return plan.dodo_product_id;
  const p = await dodo("/products", {
    name: `${plan.id.startsWith("sketch-") ? "Sketcheaze" : "Clipeazy"} ${plan.name}`, description: `${plan.id.startsWith("sketch-") ? "Sketcheaze" : "Clipeazy"} ${plan.name} membership: ${Number(plan.credits).toLocaleString("en-US")} credits every month. Cancel any time.`,
    tax_category: "digital_products",
    price: { type: "recurring_price", currency: "USD", price: plan.price_cents, discount_bps: 0, purchasing_power_parity: false, tax_inclusive: false,
      payment_frequency_count: 1, payment_frequency_interval: "Month", subscription_period_count: 10, subscription_period_interval: "Year" },
  });
  const id = p.product_id || p.id;
  if (!id) throw new Error("Dodo did not return a product id");
  await rpc("cz_plan_product", { p_id: plan.id, p_product: id });
  return id;
}
let plansCache = { at: 0, list: [] };
export async function publicPlans() {
  if (Date.now() - plansCache.at < 60_000 && plansCache.list.length) return plansCache.list;
  const r = await fetch(`${SB_URL}/rest/v1/rpc/cz_plans`, { method: "POST", headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" }, body: "{}" });
  const list = r.ok ? await r.json() : [];
  plansCache = { at: Date.now(), list: Array.isArray(list) ? list : [] };
  return plansCache.list;
}
const until = d => {
  const t = Date.parse(d?.next_billing_date || "");
  return Number.isFinite(t) ? new Date(t + 86400_000).toISOString() : new Date(Date.now() + 32 * 86400_000).toISOString();
};
const AUTO_AMOUNTS = [10, 25, 50, 100];
/** Charges the user's saved card for their auto top-up amount, at most once every few minutes. */
export async function autoTopup(uid) {
  if (!DODO_KEY) return false;
  try {
    const c = await rpc("cz_auto_claim", { p_uid: uid });
    if (!c?.ok) return false;
    await dodo(`/subscriptions/${encodeURIComponent(c.sub)}/charge`, {
      product_price: c.amount_cents, product_currency: "USD", product_description: "Clipeazy credits (pay as you go)", metadata: { app: "clipeazy", uid, kind: "auto" },
    });
    return true;
  } catch (e) { console.error("auto top-up:", e.message); return false; }
}
function verifyDodo(raw, h) {
  if (!DODO_WEBHOOK) return false;
  const id = h["webhook-id"], ts = h["webhook-timestamp"], sigs = h["webhook-signature"];
  if (!id || !ts || !sigs || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = Buffer.from(DODO_WEBHOOK.replace(/^whsec_/, ""), "base64");
  const expect = createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest();
  return String(sigs).split(" ").some(s => {
    const v = s.split(",")[1]; if (!v) return false;
    const got = Buffer.from(v, "base64");
    return got.length === expect.length && timingSafeEqual(got, expect);
  });
}

// Remember which Dodo mode is in use; switching test/live resets Dodo ids from the other mode.
if (billingOn && DODO_KEY) setTimeout(() => {
  rpc("cz_dodo_mode", { p_mode: process.env.DODO_MODE === "live" ? "live" : "test" })
    .then(changed => { if (changed) { plansCache.at = 0; console.log(`dodo: now in ${process.env.DODO_MODE === "live" ? "live" : "test"} mode, products will be recreated`); } })
    .catch(e => console.error("dodo mode:", e.message));
}, 2000);

export function billingRoutes(limit) {
  const r = express.Router();

  // Raw body for signature checks: must come before any JSON parser.
  r.post("/webhook", express.raw({ type: "*/*", limit: "1mb" }), async (req, res) => {
    const raw = req.body?.toString("utf8") || "";
    if (!verifyDodo(raw, req.headers)) return res.status(401).json({ error: "bad signature" });
    let ev; try { ev = JSON.parse(raw); } catch { return res.status(400).end(); }
    try {
      const d = ev.data || {};
      const subId = d.subscription_id || null;
      const isUid = v => /^[0-9a-f-]{36}$/i.test(v || "");
      const owner = subId ? await rpc("cz_sub_owner", { p_sub: subId }) : null;
      // The Dodo account is shared with other apps: only handle Clipeazy's own events.
      const md = d.metadata || {};
      const ours = md.app === "clipeazy" || (!md.app && ["plan", "auto", "autopay", "topup"].includes(md.kind)) || !!owner;
      if (!ours) return res.json({ ok: true, ignored: true });
      const planSub = d.metadata?.kind === "plan" || owner?.kind === "plan";
      if (planSub && subId && ["subscription.active", "subscription.renewed", "subscription.plan_changed"].includes(ev.type)) {
        const uid = isUid(d.metadata?.uid) ? d.metadata.uid : owner?.uid;
        if (uid) {
          await rpc("cz_plan_set", { p_uid: uid, p_sub: subId, p_until: until(d), p_cancelled: !!d.cancel_at_next_billing_date });
          // A Sketcheaze trial started: the account can't get another one.
          if (d.metadata?.trial === "1") await rpc("cz_sketch_trial_offer", { p_uid: uid, p_take: true }).catch(() => {});
          const byProduct = d.product_id ? await rpc("cz_plan_by_product", { p_product: d.product_id }).catch(() => null) : null;
          const pick = byProduct || (PLAN_ID.test(d.metadata?.plan || "") ? d.metadata.plan : null);
          if (pick) await rpc("cz_plan_pick", { p_uid: uid, p_plan: pick });
        }
      } else if (planSub && subId && ["subscription.cancelled", "subscription.expired", "subscription.failed", "subscription.on_hold"].includes(ev.type)) {
        const uid = isUid(d.metadata?.uid) ? d.metadata.uid : owner?.uid;
        // Cancelled keeps access until the paid month ends; the others stop now.
        if (uid) await rpc("cz_plan_set", { p_uid: uid, p_sub: null, p_until: ev.type === "subscription.cancelled" ? null : new Date().toISOString(), p_cancelled: true });
      } else if (ev.type === "subscription.active" && subId && isUid(d.metadata?.uid)) {
        const amt = Math.round(Number(d.metadata?.amount) * 100);
        await rpc("cz_auto_set", { p_uid: d.metadata.uid, p_sub: subId, p_on: true, p_amount: AUTO_AMOUNTS.includes(amt / 100) ? amt : null });
      }
      if (!planSub && ["subscription.cancelled", "subscription.expired", "subscription.failed"].includes(ev.type) && subId) {
        const uid = d.metadata?.uid || owner?.uid;
        if (uid) await rpc("cz_auto_set", { p_uid: uid, p_sub: null, p_on: false, p_amount: null });
      }
      if (ev.type === "payment.failed") console.error("payment failed", d.payment_id, subId, d.metadata?.kind);
      if (ev.type === "payment.succeeded") {
        const uid = isUid(d.metadata?.uid) ? d.metadata.uid : owner?.uid;
        const paid = Number(d.total_amount);
        const currency = (d.currency || "USD").toUpperCase();
        if (uid && /^[0-9a-f-]{36}$/i.test(uid) && paid > 0 && currency === "USD") {
          if (planSub) {
            const me = await rpc("cz_me", { p_uid: uid });
            const pid = PLAN_ID.test(d.metadata?.plan || "") ? d.metadata.plan : me.plan_id || "starter";
            const plan = await rpc("cz_plan_get", { p_id: pid });
            if (plan) {
              if (pid !== me.plan_id) await rpc("cz_plan_pick", { p_uid: uid, p_plan: pid });
              await rpc("cz_grant", { p_uid: uid, p_micro: Number(plan.credits) * 1000, p_ref: String(d.payment_id), p_note: `${plan.name} membership` });
            } else await rpc("cz_topup", { p_uid: uid, p_paid_cents: paid, p_payment_id: String(d.payment_id), p_bonus_pct: me.plan_bonus_pct || 0, p_note: "Membership" });
            // A paid month always means an active plan, even if the subscription event comes late.
            await rpc("cz_plan_set", { p_uid: uid, p_sub: subId, p_until: new Date(Date.now() + 32 * 86400_000).toISOString(), p_cancelled: null }).catch(() => {});
          } else await rpc("cz_topup", { p_uid: uid, p_paid_cents: paid, p_payment_id: String(d.payment_id), p_note: "Paid" });
        } else console.error("topup skipped", { uid, paid, currency });
      }
      res.json({ ok: true });
    } catch (e) { console.error(e.message); res.status(500).json({ error: "retry" }); }
  });

  r.use(express.json({ limit: "16kb" }));

  // Current promotion, shown to everyone (cached briefly).
  let offerCache = { at: 0, value: null };
  r.get("/offer", async (_req, res) => {
    if (!billingOn) return res.json({ offer: null });
    if (Date.now() - offerCache.at > 60_000) {
      try {
        const rr = await fetch(`${SB_URL}/rest/v1/rpc/cz_offer`, { method: "POST", headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" }, body: "{}" });
        offerCache = { at: Date.now(), value: rr.ok ? await rr.json() : null };
      } catch { offerCache = { at: Date.now(), value: null }; }
    }
    res.json({ offer: offerCache.value });
  });

  r.get("/me", limit(120, 60_000), async (req, res) => {
    if (!billingOn) return res.json({ enabled: false });
    const user = await userOf(req);
    if (!user) return res.json({ enabled: true, signedIn: false });
    try {
      const me = await rpc("cz_me", { p_uid: user.id });
      res.json({ enabled: true, signedIn: true, balance: me.balance, markup: me.markup, fee: Number(me.fee) || 0, isAdmin: isAdmin(user), payments: !!DODO_KEY,
        autoOn: !!me.auto_on, autoAmount: (me.auto_amount_cents || 1000) / 100,
        plan: { active: !!me.plan_active, until: me.plan_until, cancelled: !!me.plan_cancelled, price: (me.plan_price_cents || 2000) / 100,
          bonus: me.plan_bonus_pct || 0, required: me.plan_required !== false, complimentary: !!me.complimentary,
          id: me.plan_id || null, name: me.plan_name || null, credits: me.plan_credits || 0, voices: me.plan_voices || 3 } });
    } catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't load your balance." }); }
  });

  const needsPlan = async uid => { const me = await rpc("cz_me", { p_uid: uid }); return me.plan_required !== false && !me.plan_active; };

  r.get("/plans", async (req, res) => {
    try {
      if (req.query.app === "sketch") {
        const r2 = await fetch(`${SB_URL}/rest/v1/rpc/cz_plans_for`, { method: "POST", headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_app: "sketch" }) });
        const list = r2.ok ? await r2.json() : [];
        return res.json({ plans: Array.isArray(list) ? list : [] });
      }
      res.json({ plans: await publicPlans() });
    } catch { res.json({ plans: [] }); }
  });
  r.post("/plan", limit(10, 60_000), async (req, res) => {
    const user = await userOf(req);
    if (!user) return res.status(401).json({ error: "Please sign in first.", code: "signin" });
    if (!DODO_KEY) return res.status(503).json({ error: "Payments aren't switched on yet." });
    const pid = String(req.body?.plan || "starter");
    try {
      const plan = PLAN_ID.test(pid) ? await rpc("cz_plan_get", { p_id: pid }) : null;
      if (!plan || !plan.active) return res.status(400).json({ error: "Choose a plan." });
      const me = await rpc("cz_me", { p_uid: user.id });
      if (me.complimentary) return res.status(400).json({ error: "Your account already has a free-for-life plan." });
      const product = await planProduct(plan);
      // Already a member: switch plans. The new plan is charged now and its credits are added.
      if (me.plan_active && me.plan_sub) {
        if (me.plan_id === pid) return res.status(400).json({ error: `You're already on ${plan.name}.` });
        await rpc("cz_plan_pick", { p_uid: user.id, p_plan: pid });
        await dodo(`/subscriptions/${encodeURIComponent(me.plan_sub)}/change-plan`, { product_id: product, quantity: 1, proration_billing_mode: "full_immediately" });
        return res.json({ ok: true, changed: true });
      }
      // Sketcheaze plans start with a 3-day free trial (card required, charged on day 4 unless cancelled),
      // once per account.
      const trial = pid.startsWith("sketch-") && await rpc("cz_sketch_trial_offer", { p_uid: user.id, p_take: false }).catch(() => false);
      const meta = { app: "clipeazy", uid: user.id, kind: "plan", plan: pid, ...(trial ? { trial: "1" } : {}) };
      const out = await dodo("/checkouts", {
        product_cart: [{ product_id: product, quantity: 1 }],
        customer: { email: user.email },
        metadata: meta,
        subscription_data: { metadata: meta, ...(trial ? { trial_period_days: SKETCH_TRIAL_DAYS } : {}) },
        return_url: returnUrl(req),
      });
      if (!out.checkout_url) throw new Error("no checkout_url");
      res.json({ url: out.checkout_url });
    } catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't open the payment page. Try again." }); }
  });
  r.post("/plan/cancel", limit(10, 60_000), async (req, res) => {
    const user = await userOf(req);
    if (!user) return res.status(401).json({ error: "Please sign in first." });
    try {
      const me = await rpc("cz_me", { p_uid: user.id });
      if (!me.plan_sub) return res.status(400).json({ error: "No membership to cancel." });
      await dodo(`/subscriptions/${encodeURIComponent(me.plan_sub)}`, { cancel_at_next_billing_date: true }, "PATCH");
      await rpc("cz_plan_set", { p_uid: user.id, p_sub: null, p_until: null, p_cancelled: true });
      res.json({ ok: true });
    } catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't cancel. Try again." }); }
  });
  r.post("/plan/resume", limit(10, 60_000), async (req, res) => {
    const user = await userOf(req);
    if (!user) return res.status(401).json({ error: "Please sign in first." });
    try {
      const me = await rpc("cz_me", { p_uid: user.id });
      if (!me.plan_sub || !me.plan_active) return res.status(400).json({ error: "Start a new membership instead." });
      await dodo(`/subscriptions/${encodeURIComponent(me.plan_sub)}`, { cancel_at_next_billing_date: false }, "PATCH");
      await rpc("cz_plan_set", { p_uid: user.id, p_sub: null, p_until: null, p_cancelled: false });
      res.json({ ok: true });
    } catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't update. Try again." }); }
  });

  r.post("/checkout", limit(10, 60_000), async (req, res) => {
    const user = await userOf(req);
    if (!user) return res.status(401).json({ error: "Please sign in first." });
    if (!DODO_KEY) return res.status(503).json({ error: "Payments aren't switched on yet." });
    if (await needsPlan(user.id).catch(() => true)) return res.status(403).json({ error: "Become a member first, then add as many credits as you like.", code: "plan" });
    const dollars = Number(req.body?.amount);
    if (!Number.isFinite(dollars) || dollars < 5 || dollars > 1000) return res.status(400).json({ error: "Choose an amount between $5 and $1,000." });
    try {
      const product = await creditProduct();
      const out = await dodo("/checkouts", {
        product_cart: [{ product_id: product, quantity: 1, amount: Math.round(dollars * 100) }],
        customer: { email: user.email },
        metadata: { app: "clipeazy", uid: user.id, kind: "topup" },
        return_url: returnUrl(req),
      });
      if (!out.checkout_url) throw new Error("no checkout_url");
      res.json({ url: out.checkout_url });
    } catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't open the payment page. Try again." }); }
  });

  // Pay as you go: pay the first amount now and save the card for automatic top-ups.
  r.post("/autopay", limit(10, 60_000), async (req, res) => {
    const user = await userOf(req);
    if (!user) return res.status(401).json({ error: "Please sign in first." });
    if (!DODO_KEY) return res.status(503).json({ error: "Payments aren't switched on yet." });
    const dollars = Number(req.body?.amount);
    if (!AUTO_AMOUNTS.includes(dollars)) return res.status(400).json({ error: "Choose $10, $25, $50 or $100." });
    if (await needsPlan(user.id).catch(() => true)) return res.status(403).json({ error: "Become a member first.", code: "plan" });
    try {
      const product = await autopayProduct();
      const out = await dodo("/checkouts", {
        product_cart: [{ product_id: product, quantity: 1 }],
        customer: { email: user.email },
        subscription_data: { on_demand: { mandate_only: false, product_price: dollars * 100, product_currency: "USD", product_description: "Clipeazy credits (pay as you go)" } },
        metadata: { app: "clipeazy", uid: user.id, kind: "autopay", amount: String(dollars) },
        return_url: returnUrl(req),
      });
      if (!out.checkout_url) throw new Error("no checkout_url");
      res.json({ url: out.checkout_url });
    } catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't open the payment page. Try again." }); }
  });
  r.post("/autopay/off", limit(10, 60_000), async (req, res) => {
    const user = await userOf(req);
    if (!user) return res.status(401).json({ error: "Please sign in first." });
    try {
      const me = await rpc("cz_me", { p_uid: user.id });
      if (me.sub) await dodo(`/subscriptions/${encodeURIComponent(me.sub)}`, { status: "cancelled" }, "PATCH").catch(e => console.error(e.message));
      await rpc("cz_auto_set", { p_uid: user.id, p_sub: null, p_on: false, p_amount: null });
      res.json({ ok: true });
    } catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't turn it off. Try again." }); }
  });
  r.post("/autopay/amount", limit(10, 60_000), async (req, res) => {
    const user = await userOf(req);
    const dollars = Number(req.body?.amount);
    if (!user || !AUTO_AMOUNTS.includes(dollars)) return res.status(400).json({ error: "Choose $10, $25, $50 or $100." });
    try { await rpc("cz_auto_set", { p_uid: user.id, p_sub: null, p_on: true, p_amount: dollars * 100 }); res.json({ ok: true }); }
    catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't save." }); }
  });

  // ---- admin ----
  const admin = async (req, res, next) => { const u = await userOf(req); if (!isAdmin(u)) return res.status(403).json({ error: "Admins only." }); req.admin = u; next(); };
  r.get("/admin", limit(60, 60_000), admin, async (_req, res) => {
    try { res.json(await rpc("cz_admin_overview", {})); } catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't load." }); }
  });
  r.post("/admin/settings", limit(30, 60_000), admin, async (req, res) => {
    const d = Number(req.body?.defaultMarkup), fp = Number(req.body?.feePct), ff = Number(req.body?.feeFixedCents);
    if (![d, fp, ff].every(Number.isFinite) || d < 0 || d > 100 || fp < 0 || fp > 30 || ff < 0 || ff > 500) return res.status(400).json({ error: "Check the numbers." });
    try { await rpc("cz_admin_settings", { p_default: Math.round(d), p_fee_pct: fp, p_fee_fixed: Math.round(ff) }); res.json({ ok: true }); }
    catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't save." }); }
  });
  r.post("/admin/offer", limit(30, 60_000), admin, async (req, res) => {
    const pct = Number(req.body?.pct); const label = String(req.body?.label || "").slice(0, 80);
    const ends = req.body?.ends ? new Date(req.body.ends) : null;
    if (!Number.isInteger(pct) || pct < 0 || pct > 90 || (ends && isNaN(ends))) return res.status(400).json({ error: "Check the offer." });
    try { await rpc("cz_admin_offer", { p_pct: pct, p_label: label, p_ends: ends ? ends.toISOString() : null }); offerCache.at = 0; res.json({ ok: true }); }
    catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't save." }); }
  });
  r.get("/admin/plans", admin, async (_req, res) => {
    try { res.json({ plans: await rpc("cz_admin_plans", {}) }); } catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't load plans." }); }
  });
  r.post("/admin/plans", limit(30, 60_000), admin, async (req, res) => {
    const b = req.body || {};
    const id = String(b.id || "").toLowerCase(), name = String(b.name || "").trim().slice(0, 30);
    const price = Number(b.price), credits = Math.round(Number(b.credits)), voices = Math.round(Number(b.voices) || 3);
    const features = (Array.isArray(b.features) ? b.features : []).map(f => String(f).trim().slice(0, 80)).filter(Boolean).slice(0, 8);
    if (!PLAN_ID.test(id) || !name || !(price >= 1 && price <= 10000) || !(credits >= 1000 && credits <= 100_000_000) || voices < 0 || voices > 100) return res.status(400).json({ error: "Check the plan." });
    try {
      await rpc("cz_admin_plan_save", { p_id: id, p_name: name, p_tagline: String(b.tagline || "").slice(0, 60), p_price_cents: Math.round(price * 100), p_credits: credits,
        p_voices: voices, p_features: features, p_highlight: !!b.highlight, p_sort: Math.round(Number(b.sort) || 0), p_active: b.active !== false });
      plansCache.at = 0; res.json({ ok: true });
    } catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't save." }); }
  });
  r.post("/admin/plan", limit(30, 60_000), admin, async (req, res) => {
    const price = Number(req.body?.price), bonus = Number(req.body?.bonus), required = req.body?.required !== false;
    if (!Number.isFinite(price) || price < 1 || price > 1000 || !Number.isInteger(bonus) || bonus < 0 || bonus > 100) return res.status(400).json({ error: "Check the plan." });
    try { await rpc("cz_admin_plan", { p_price_cents: Math.round(price * 100), p_bonus_pct: bonus, p_required: required }); res.json({ ok: true }); }
    catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't save." }); }
  });
  // Checks the main and backup Anthropic keys without spending anything (lists models).
  r.get("/admin/anthropic", limit(20, 60_000), admin, async (_req, res) => {
    const base = process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com";
    const check = async key => {
      if (!key) return { set: false };
      try {
        const r = await fetch(`${base}/v1/models?limit=1`, { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } });
        const b = await r.json().catch(() => ({}));
        return { set: true, ok: r.ok, status: r.status, error: r.ok ? undefined : (b?.error?.message || "").slice(0, 200), ends: key.slice(-4) };
      } catch (e) { return { set: true, ok: false, error: e.message }; }
    };
    const mainRaw = (process.env.ANTHROPIC_API_KEY || "").trim();
    res.json({ main: await check(mainRaw && platform.anthropic === mainRaw ? mainRaw : ""), backup: await check(platform.anthropicBackup || (platform.anthropic !== mainRaw ? platform.anthropic : "")) });
  });
  // Complimentary: membership free for life and generations charged at zero (still logged at real cost).
  r.post("/admin/complimentary", limit(30, 60_000), admin, async (req, res) => {
    const uid = req.body?.uid, on = req.body?.on !== false;
    if (typeof uid !== "string" || !/^[0-9a-f-]{36}$/i.test(uid)) return res.status(400).json({ error: "Check the user." });
    try { await rpc("cz_admin_complimentary", { p_uid: uid, p_on: on }); res.json({ ok: true }); }
    catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't save." }); }
  });
  r.post("/admin/markup", limit(60, 60_000), admin, async (req, res) => {
    const uid = req.body?.uid; const m = req.body?.markup;
    if (!/^[0-9a-f-]{36}$/i.test(uid || "") || !(m === null || (Number.isInteger(m) && m >= 0 && m <= 100))) return res.status(400).json({ error: "Bad request." });
    try { await rpc("cz_admin_markup", { p_uid: uid, p_markup: m }); res.json({ ok: true }); }
    catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't save." }); }
  });
  r.post("/admin/adjust", limit(30, 60_000), admin, async (req, res) => {
    const uid = req.body?.uid; const usd = Number(req.body?.usd);
    if (!/^[0-9a-f-]{36}$/i.test(uid || "") || !Number.isFinite(usd) || Math.abs(usd) > 10000 || usd === 0) return res.status(400).json({ error: "Bad amount." });
    try { res.json(await rpc("cz_admin_adjust", { p_uid: uid, p_amount: Math.round(usd * MICRO), p_note: `Admin (${req.admin.email}): ${String(req.body?.note || "manual").slice(0, 100)}` })); }
    catch (e) { console.error(e.message); res.status(502).json({ error: "Couldn't save." }); }
  });
  return r;
}
