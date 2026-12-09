// Optional Google sign-in (Supabase Auth) with a synced library and encrypted key vault.
import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { getMedia } from './lib'
import type { Job, Keys } from './lib'

let sb: SupabaseClient | null = null
export function initCloud(url?: string, key?: string) {
  if (!sb && url && key) sb = createClient(url, key, { auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  return sb
}
export const cloudReady = () => !!sb

export async function currentUser(): Promise<User | null> {
  if (!sb) return null
  const { data } = await sb.auth.getSession()
  return data.session?.user ?? null
}
export function onAuth(cb: (u: User | null) => void) {
  if (!sb) return () => {}
  const { data } = sb.auth.onAuthStateChange((_e, s) => cb(s?.user ?? null))
  return () => data.subscription.unsubscribe()
}
export async function signInWithGoogle() {
  if (!sb) throw new Error('Sign-in is not available right now.')
  const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } })
  if (error) throw error
}
export async function signOut() { await sb?.auth.signOut() }

export async function accessToken(): Promise<string | null> {
  if (!sb) return null
  const { data } = await sb.auth.getSession()
  return data.session?.access_token ?? null
}
async function token() {
  const { data } = await sb!.auth.getSession()
  if (!data.session) throw new Error('Please sign in again.')
  return data.session.access_token
}
async function authed(path: string, init: RequestInit = {}) {
  const r = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}`, ...(init.headers || {}) } })
  if (!r.ok) { const b = await r.json().catch(() => ({})); throw new Error(b.error || `Request failed (${r.status})`) }
  return r
}

export async function loadVault(): Promise<Keys | null> {
  const r = await authed('/api/account/vault')
  const b = await r.json()
  return b.keys ? { runware: '', cfToken: '', cfAccount: '', google: '', anthropic: '', ...b.keys } : null
}
export async function saveVault(keys: Keys) {
  await authed('/api/account/vault', { method: 'PUT', body: JSON.stringify({ keys }) })
}

// ---- library ----
interface Row {
  id: string; kind: Job['kind']; provider: string | null; model_id: string | null; model_name: string | null; prompt: string | null
  aspect: string | null; tier: string | null; duration: number | null; cost: number | null; outputs: { path: string; cost: number | null }[]; created_at: string
}
export async function loadLibrary(): Promise<Job[]> {
  const { data, error } = await sb!.from('generations').select('*').order('created_at', { ascending: false }).limit(500)
  if (error) throw error
  return (data as Row[]).map(r => ({
    id: r.id, kind: r.kind, provider: (r.provider || undefined) as Job['provider'], modelId: r.model_id || '', modelName: r.model_name || '',
    prompt: r.prompt || '', aspect: r.aspect, tier: r.tier, duration: r.duration, status: 'success', createdAt: Date.parse(r.created_at),
    outputs: r.outputs.map(o => ({ url: `sb:${o.path}`, cost: o.cost })), saved: true,
  }))
}

const extFor = (type: string) => type.includes('mpeg') || type.includes('mp3') ? 'mp3' : type.includes('mp4') ? 'mp4' : type.includes('webm') ? 'webm' : type.includes('quicktime') ? 'mov' : type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg'
async function blobFor(url: string): Promise<Blob> {
  if (url.startsWith('idb:')) { const b = await getMedia(url); if (!b) throw new Error('missing local media'); return b }
  const r = await authed(`/api/account/media?url=${encodeURIComponent(url)}`)
  return r.blob()
}

/** Copy a finished generation into the user's private storage and record it. */
export async function saveToLibrary(job: Job): Promise<Job['outputs']> {
  const user = await currentUser(); if (!user) throw new Error('not signed in')
  const saved: { path: string; cost: number | null }[] = []
  for (const [i, o] of job.outputs.entries()) {
    if (o.url.startsWith('sb:')) { saved.push({ path: o.url.slice(3), cost: o.cost }); continue }
    const blob = await blobFor(o.url)
    const path = `${user.id}/${job.id}-${i}.${extFor(blob.type)}`
    const { error } = await sb!.storage.from('media').upload(path, blob, { contentType: blob.type || undefined, upsert: true })
    if (error) throw error
    saved.push({ path, cost: o.cost })
  }
  const cost = saved.reduce((a, o) => a + (o.cost ?? 0), 0)
  const { error } = await sb!.from('generations').upsert({
    id: job.id, kind: job.kind, provider: job.provider ?? null, model_id: job.modelId, model_name: job.modelName, prompt: job.prompt,
    aspect: job.aspect, tier: job.tier, duration: job.duration, cost: cost || null, outputs: saved, created_at: new Date(job.createdAt).toISOString(),
  })
  if (error) throw error
  return saved.map(o => ({ url: `sb:${o.path}`, cost: o.cost }))
}

export async function deleteFromLibrary(job: Job) {
  if (!sb || !(await currentUser())) return
  const paths = job.outputs.filter(o => o.url.startsWith('sb:')).map(o => o.url.slice(3))
  if (paths.length) await sb.storage.from('media').remove(paths)
  await sb.from('generations').delete().eq('id', job.id)
}

const signed = new Map<string, { url: string; exp: number }>()
export async function signedUrl(ref: string): Promise<string | undefined> {
  const path = ref.slice(3)
  const hit = signed.get(path)
  if (hit && hit.exp > Date.now()) return hit.url
  if (!sb) return undefined
  const { data } = await sb.storage.from('media').createSignedUrl(path, 3600)
  if (!data?.signedUrl) return undefined
  signed.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60_000 })
  return data.signedUrl
}
