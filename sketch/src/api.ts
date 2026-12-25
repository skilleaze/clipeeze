// Talks to the shared Clipeazy server: sign-in (Supabase), credits, and the Claude drafting API.
import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient, User } from '@supabase/supabase-js'

export interface Config { billing: boolean; supabaseUrl?: string; supabaseKey?: string }
let sb: SupabaseClient | null = null
let config: Config = { billing: false }

export async function loadConfig(): Promise<Config> {
  try {
    const r = await fetch('/api/config'); config = await r.json()
    if (config.supabaseUrl && config.supabaseKey && !sb) sb = createClient(config.supabaseUrl, config.supabaseKey, { auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: authStorage } })
  } catch { /* offline: the app still works for viewing and exports */ }
  return config
}
export const signInReady = () => !!sb
export const supabase = () => sb
export async function currentUser(): Promise<User | null> { if (!sb) return null; const { data } = await sb.auth.getSession(); return data.session?.user ?? null }
export function onAuth(cb: (u: User | null) => void) { if (!sb) return () => {}; const { data } = sb.auth.onAuthStateChange((_e, s) => cb(s?.user ?? null)); return () => data.subscription.unsubscribe() }
// Sign-in keys must never be lost: if the browser's storage is full, keep them for this tab instead.
const authStorage = {
  getItem: (k: string) => { try { return localStorage.getItem(k) ?? sessionStorage.getItem(k) } catch { return sessionStorage.getItem(k) } },
  setItem: (k: string, v: string) => { try { localStorage.setItem(k, v); sessionStorage.removeItem(k) } catch { try { sessionStorage.setItem(k, v) } catch { /* nothing more we can do */ } } },
  removeItem: (k: string) => { try { localStorage.removeItem(k) } catch { /* ignore */ } try { sessionStorage.removeItem(k) } catch { /* ignore */ } },
}
// Google may only send people back to addresses on the sign-in allow-list. Other Sketcheaze addresses
// go round through sketch.liveeze.com/auth-return, which hands the code straight back to where the sign-in began.
const SIGNIN_HOME = 'https://sketch.liveeze.com'
export async function signIn() {
  if (!sb) throw new Error('Sign-in is not available right now.')
  const here = window.location.origin + window.location.pathname
  const direct = window.location.origin === SIGNIN_HOME || /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) || /(^|\.)clipeazy\.com$/.test(window.location.hostname)
  const back = direct ? here : `${SIGNIN_HOME}/auth-return?to=${encodeURIComponent(here)}`
  const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back } })
  if (error) throw error
}
export async function signOut() { await sb?.auth.signOut() }
export async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  if (sb) { const { data } = await sb.auth.getSession(); if (data.session) h.Authorization = `Bearer ${data.session.access_token}` }
  return h
}

export class ApiError extends Error {
  code?: string; status?: number
  constructor(msg: string, code?: string, status?: number) { super(msg); this.code = code; this.status = status }
}
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, { ...init, headers: { ...(await authHeaders()), ...(init.headers || {}) } })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiError(body.error || `Request failed (${r.status})`, body.code, r.status)
  return body as T
}

export interface Me { enabled: boolean; signedIn?: boolean; balance?: number; isAdmin?: boolean; payments?: boolean; plan?: { active: boolean; price: number; required: boolean; complimentary?: boolean; id?: string | null; name?: string | null; credits?: number; cancelled?: boolean; until?: string | null } }
export interface Plan { id: string; name: string; tagline: string; price_cents: number; credits: number; features: string[]; highlight: boolean }
export const getPlans = () => call<{ plans: Plan[] }>('/api/billing/plans?app=sketch').then(r => r.plans).catch(() => [] as Plan[])
export const getTrial = () => call<{ projects_left: number; edits_left: number; trial_available?: boolean }>('/api/sketch/trial').catch(() => ({ projects_left: 0, edits_left: 0, trial_available: true }))
/** Opens Dodo checkout for a Sketcheaze plan (or switches plan for a member). */
export async function startPlan(plan: string) {
  const out = await call<{ url?: string; changed?: boolean }>('/api/billing/plan', { method: 'POST', body: JSON.stringify({ from: 'sketch', plan }) })
  if (out.url) window.location.href = out.url
  return out
}
export const getMe = () => call<Me>('/api/billing/me')
export const credits = (balanceMicro?: number) => Math.floor((balanceMicro ?? 0) / 1000)
export async function startMembership() { const { url } = await call<{ url: string }>('/api/billing/plan', { method: 'POST', body: JSON.stringify({ from: 'sketch' }) }); window.location.href = url }
export async function buyCredits(amount: number) { const { url } = await call<{ url: string }>('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ amount, from: 'sketch' }) }); window.location.href = url }

export interface AiImage { role: 'sketch' | 'reference' | 'frame' | 'result'; data: string }
export interface AiResult { building: unknown; summary: string; assumptions: string[] }

/** Sends a drafting request and waits for Claude to finish (polling the background job). */
export async function draft(req: { prompt: string; images: AiImage[]; building?: unknown; history?: string[]; quality?: 'best'; check?: boolean; brief?: string; issues?: string[] }, onTick?: (s: number) => void, signal?: AbortSignal): Promise<AiResult> {
  const started = Date.now()
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
  // A new version of the server can be published while a drawing runs: the server restarts and the drawing is lost
  // (its credits are handed back). Then send the same request again, and ride out the few seconds of the restart.
  const transient = (e: unknown) => e instanceof TypeError || (e instanceof ApiError && (e.code === 'lost' || e.status === 404 || e.status === 502 || e.status === 503 || e.status === 504))
  for (let attempt = 0; ; attempt++) {
    let id: string
    try { ({ id } = await call<{ id: string }>('/api/sketch/ai', { method: 'POST', body: JSON.stringify(req) })) }
    catch (e) { if (attempt < 4 && transient(e) && !(e instanceof ApiError && e.status === 404)) { await wait(5000); continue } throw e }
    let misses = 0
    try {
      for (;;) {
        if (signal?.aborted) throw new ApiError('Cancelled.')
        await wait(2500)
        onTick?.(Math.round((Date.now() - started) / 1000))
        let s: { status: string; error?: string } & Partial<AiResult>
        try { s = await call(`/api/sketch/ai/${id}`); misses = 0 }
        catch (e) {
          if (e instanceof ApiError && e.code === 'lost') throw e
          if (transient(e) && ++misses < 8) continue // the server is restarting: keep asking for a few seconds
          throw e
        }
        if (s.status === 'success') return { building: s.building, summary: s.summary || '', assumptions: s.assumptions || [] }
        if (s.status === 'error') throw new ApiError(s.error || 'Something went wrong.')
      }
    } catch (e) {
      if (attempt < 2 && transient(e)) { await wait(4000); continue }
      if (transient(e)) throw new ApiError('The server was restarting and the drawing could not finish. You were not charged. Please try again in a minute.')
      throw e
    }
  }
}

// ---- images and video ----
/** Reads an image file, shrinks it to fit maxPx and returns a JPEG data URL. */
export function fileToImage(file: File, maxPx = 1600): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const k = Math.min(1, maxPx / Math.max(img.width, img.height))
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
      const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.86))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image could not be read. Use JPG, PNG or WEBP.')) }
    img.src = url
  })
}

/** Takes evenly spaced frames from a video file so Claude can see what it shows. */
export function videoFrames(file: File, count = 6, maxPx = 1024): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url
    const frames: string[] = []
    v.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This video could not be read. Try an MP4.')) }
    v.onloadedmetadata = async () => {
      const dur = v.duration || 1
      const k = Math.min(1, maxPx / Math.max(v.videoWidth, v.videoHeight))
      const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k)
      const ctx = c.getContext('2d')!
      for (let i = 0; i < count; i++) {
        v.currentTime = dur * (i + 0.5) / count
        await new Promise<void>(res => { v.onseeked = () => res() })
        ctx.drawImage(v, 0, 0, c.width, c.height); frames.push(c.toDataURL('image/jpeg', 0.8))
      }
      URL.revokeObjectURL(url); resolve(frames)
    }
  })
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}
export const fileName = (s: string) => (s || 'project').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().replace(/\s+/g, ' ') || 'project'

/** Shrinks an image data URL to fit maxPx (JPEG). PDFs and small images pass through. */
export function shrinkImage(data: string, maxPx = 1280): Promise<string> {
  if (!data.startsWith('data:image')) return Promise.resolve(data)
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => {
      const k = Math.min(1, maxPx / Math.max(img.width, img.height))
      if (k === 1 && data.length < 600_000) return resolve(data)
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
      const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height)
      resolve(c.toDataURL('image/jpeg', 0.85))
    }
    img.onerror = () => resolve(data)
    img.src = data
  })
}
/** Draws an SVG drawing sheet to a PNG data URL. */
export function svgToPng(svg: string, w = 1600, h = 1131): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h); resolve(c.toDataURL('image/png')) }
    img.onerror = () => reject(new Error('Could not draw the plan.'))
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  })
}
