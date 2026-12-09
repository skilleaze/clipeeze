import catalogJson from './data/catalog.json'

export type Kind = 'video' | 'image' | 'audio'
export type Provider = 'runware' | 'pollinations' | 'cloudflare' | 'local' | 'google' | 'claude' | 'elevenlabs'
export type ModeKey = 'text' | 'start' | 'startEnd' | 'ref'
export interface ModeOptions { aspects: string[]; tiers: string[]; durations: number[]; combos: string[] }
export interface Rate { amount: number; label: string }
export interface Model {
  id: string; provider: Provider; kind: Kind; name: string; maker: string; tagline: string; badge: string; docs?: string
  modes: Partial<Record<ModeKey, ModeOptions>>; audio: boolean; draft?: boolean; maxCount: number; maxRefs: number; promptMax: number
  rates: Rate[]; from: number | null; free?: string; cfModel?: string; googleModel?: string
}

const FREE_ASPECTS = ['1:1', '16:9', '9:16', '4:3', '3:4']
const freeMode = (aspects: string[]): ModeOptions => ({ aspects, tiers: [], durations: [], combos: aspects.map(a => `${a}|*|*`) })
const FREE_MODELS: Model[] = [
  { id: 'free-pollinations', provider: 'pollinations', kind: 'image', name: 'Free Flash', maker: 'Pollinations · no signup', tagline: 'Free images with no account or key. Small watermark, one image every ~45s.', badge: 'Free', modes: { text: freeMode(FREE_ASPECTS) }, audio: false, maxCount: 1, maxRefs: 0, promptMax: 1500, rates: [], from: 0, free: 'No signup' },
  { id: 'free-cloudflare-klein', provider: 'cloudflare', cfModel: 'flux-2-klein-9b', kind: 'image', name: 'FLUX.2 Klein Free', maker: 'Cloudflare Workers AI', tagline: 'Photoreal FLUX.2 images in any shape, no watermark. About 7 free a day with your own free Cloudflare account.', badge: 'Free', modes: { text: freeMode(FREE_ASPECTS) }, audio: false, maxCount: 1, maxRefs: 0, promptMax: 2048, rates: [], from: 0, free: 'Free daily' },
  { id: 'free-cloudflare-flux', provider: 'cloudflare', kind: 'image', name: 'FLUX Schnell Free', maker: 'Cloudflare Workers AI', tagline: 'Sharp FLUX images, no watermark. Free daily allowance with your own free Cloudflare account.', badge: 'Free', modes: { text: freeMode(['1:1']) }, audio: false, maxCount: 1, maxRefs: 0, promptMax: 2048, rates: [], from: 0, free: 'Free daily' },
  { id: 'free-local', provider: 'local', kind: 'image', name: 'My Mac (Draw Things)', maker: 'Runs on your computer', tagline: 'Unlimited and private — uses whatever model is loaded in Draw Things.', badge: 'Free', modes: { text: freeMode(FREE_ASPECTS) }, audio: false, maxCount: 1, maxRefs: 0, promptMax: 4000, rates: [], from: 0, free: 'Unlimited' },
]
const G_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9']
const gMode = (aspects: string[], tiers: string[]): ModeOptions => ({ aspects, tiers, durations: [], combos: aspects.flatMap(a => tiers.map(t => `${a}|${t}|*`)) })
const gImage = (model: string, name: string, tagline: string, tiers: string[], badge = '', refs = 6): Model => ({
  id: `google-${model}`, provider: 'google', googleModel: model, kind: 'image', name, maker: 'Google AI Studio', tagline, badge,
  modes: { text: gMode(G_RATIOS, tiers), ref: gMode(G_RATIOS, tiers) }, audio: false, maxCount: 1, maxRefs: refs, promptMax: 30000, rates: [], from: null, free: 'Google billing',
})
const GOOGLE_MODELS: Model[] = [
  gImage('gemini-nano-banana-2.1', 'Nano Banana 2.1', "Google's newest image model — edits, text and up to 4K", ['1K', '2K', '4K'], 'New'),
  gImage('gemini-3.1-flash-image', 'Nano Banana 2', 'Fast, versatile generation and editing, 512px to 4K', ['512', '1K', '2K', '4K'], 'Top'),
  gImage('gemini-3.1-flash-lite-image', 'Nano Banana 2 Lite', 'Cheapest Google image model', ['1K'], 'Cheapest'),
  gImage('gemini-3-pro-image', 'Nano Banana Pro', 'Highest fidelity and typography', ['1K', '2K', '4K']),
  gImage('gemini-2.5-flash-image', 'Nano Banana (original)', 'The original Nano Banana', ['1K'], '', 3),
  {
    id: 'google-gemini-omni-1.1-flash', provider: 'google', googleModel: 'gemini-omni-1.1-flash', kind: 'video', name: 'Gemini Omni 1.1 Flash', maker: 'Google AI Studio',
    tagline: "Google's video model on the Gemini API (replaced Veo there) — text or frames to video, up to 4K", badge: 'Top',
    modes: { text: gMode(['16:9', '9:16'], ['360p', '720p', '1080p', '4K']), start: gMode(['16:9', '9:16'], ['360p', '720p', '1080p', '4K']), startEnd: gMode(['16:9', '9:16'], ['360p', '720p', '1080p', '4K']) },
    audio: false, maxCount: 1, maxRefs: 0, promptMax: 30000, rates: [], from: null, free: 'Google billing',
  },
]
export const paidCatalog = catalogJson as unknown as Model[]
export function allModels(local: boolean) {
  return [...FREE_MODELS.filter(m => m.provider !== 'local' || local), ...paidCatalog, ...GOOGLE_MODELS]
}

export interface Settings { aspect: string | null; tier: string | null; duration: number | null }
const match = (part: string, v: string | number | null) => part === '*' || v === null || part === String(v)
export function isValid(mode: ModeOptions, s: Settings) {
  return mode.combos.some(c => { const [a, t, d] = c.split('|'); return match(a, s.aspect) && match(t, s.tier) && match(d, s.duration) })
}
export function fixSettings(mode: ModeOptions, s: Settings, changed?: keyof Settings): Settings {
  const norm: Settings = {
    aspect: mode.aspects.length ? (s.aspect && mode.aspects.includes(s.aspect) ? s.aspect : mode.aspects[0]) : null,
    tier: mode.tiers.length ? (s.tier && mode.tiers.includes(s.tier) ? s.tier : pickTier(mode.tiers)) : null,
    duration: mode.durations.length ? (s.duration && mode.durations.includes(s.duration) ? s.duration : pickDuration(mode.durations)) : null,
  }
  if (isValid(mode, norm)) return norm
  const order = (['aspect', 'tier', 'duration'] as (keyof Settings)[]).filter(k => k !== changed)
  for (const k of order) {
    const options = k === 'aspect' ? mode.aspects : k === 'tier' ? mode.tiers : mode.durations
    for (const v of options) { const t = { ...norm, [k]: v } as Settings; if (isValid(mode, t)) return t }
  }
  for (const c of mode.combos) {
    const [a, t, d] = c.split('|')
    return { aspect: a === '*' ? null : a, tier: t === '*' ? null : t, duration: d === '*' ? null : Number(d) }
  }
  return norm
}
const pickTier = (t: string[]) => t.includes('480p') ? '480p' : t.includes('720p') ? '720p' : t.includes('1K') ? '1K' : t[0]
const pickDuration = (d: number[]) => d.includes(5) ? 5 : d.includes(4) ? 4 : d[0]

/** Best-effort cost estimate from the provider's published price list. */
export function estimate(m: Model, s: Settings, opts: { audio?: boolean; draft?: boolean; count?: number }): number | null {
  if (m.provider === 'google') return null
  if (m.provider !== 'runware') return 0
  if (!m.rates.length) return null
  const lc = (r: Rate) => r.label.toLowerCase()
  let pool = m.rates
  const by = (f: (r: Rate) => boolean) => { const p = pool.filter(f); if (p.length) pool = p }
  by(r => lc(r).includes('draft') === !!opts.draft)
  if (s.tier) by(r => lc(r).includes(s.tier!.toLowerCase()))
  if (m.audio) by(r => opts.audio ? /audio/.test(lc(r)) && !/no audio|without audio/.test(lc(r)) : !/audio/.test(lc(r)) || /no audio|without audio/.test(lc(r)))
  if (s.aspect) by(r => lc(r).includes(s.aspect!))
  const unit = Math.max(...pool.map(r => r.amount))
  return m.kind === 'video' ? unit * (s.duration || 5) : unit * (opts.count || 1)
}
// In paid mode prices are shown in credits, already including the user's markup.
let creditMultiplier: number | null = null
export const setCreditMultiplier = (m: number | null) => { creditMultiplier = m }
export function priceTag(m: Model) {
  if (m.provider === 'google') return 'Billed by Google'
  if (m.provider !== 'runware') return m.free || 'Free'
  if (m.from == null) return 'See price'
  if (creditMultiplier != null) {
    const c = Math.ceil(m.from * creditMultiplier * 1_000)
    return m.kind === 'video' ? `from ${c.toLocaleString('en-US')} credits/s` : `from ${c.toLocaleString('en-US')} credits`
  }
  return m.kind === 'video' ? `from ${fmtCost(m.from)}/s` : `from ${fmtCost(m.from)}/img`
}

export interface Job {
  id: string; taskUUID?: string; kind: Kind; provider?: Provider; modelId: string; modelName: string; prompt: string
  aspect: string | null; tier: string | null; duration: number | null
  status: 'submitting' | 'processing' | 'success' | 'error'; error?: string
  outputs: { url: string; cost: number | null }[]; createdAt: number; saved?: boolean
}

// ---- keys (kept in this browser only) ----
const K = { runware: 'clipeeze.runwareKey', cfToken: 'clipeeze.cfToken', cfAccount: 'clipeeze.cfAccount', google: 'clipeeze.googleKey', anthropic: 'clipeeze.anthropicKey' }
export interface Keys { runware: string; cfToken: string; cfAccount: string; google: string; anthropic: string }
const read = (k: string) => localStorage.getItem(k) || sessionStorage.getItem(k) || ''
export const keyStore = {
  get: (): Keys => ({ runware: read(K.runware), cfToken: read(K.cfToken), cfAccount: read(K.cfAccount), google: read(K.google), anthropic: read(K.anthropic) }),
  set: (keys: Keys, remember: boolean) => {
    for (const [name, storageKey] of Object.entries(K)) {
      localStorage.removeItem(storageKey); sessionStorage.removeItem(storageKey)
      const v = keys[name as keyof Keys]
      if (v) (remember ? localStorage : sessionStorage).setItem(storageKey, v)
    }
  },
  remembered: () => Object.values(K).some(k => !!localStorage.getItem(k)),
}

const JOBS = 'clipeeze.jobs.v1'
export function loadJobs(): Job[] {
  try { return JSON.parse(localStorage.getItem(JOBS) || '[]') } catch { return [] }
}
export function saveJobs(jobs: Job[]) {
  try { localStorage.setItem(JOBS, JSON.stringify(jobs.slice(0, 300))) } catch { /* storage full */ }
}

// ---- local media store for free images (data URIs are too big for localStorage) ----
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open('clipeeze', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('media')
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error)
  })
}
export async function putMedia(key: string, dataUri: string) {
  return putBlob(key, await (await fetch(dataUri)).blob())
}
export async function putBlob(key: string, blob: Blob) {
  const d = await db()
  await new Promise<void>((res, rej) => { const tx = d.transaction('media', 'readwrite'); tx.objectStore('media').put(blob, key); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error) })
  return `idb:${key}`
}
export async function getMedia(ref: string): Promise<Blob | null> {
  const d = await db()
  return new Promise(res => { const r = d.transaction('media').objectStore('media').get(ref.slice(4)); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null) })
}
export async function deleteMedia(ref: string) {
  if (!ref.startsWith('idb:')) return
  const d = await db(); d.transaction('media', 'readwrite').objectStore('media').delete(ref.slice(4))
}
export async function toDataUri(ref: string): Promise<string> {
  if (!ref.startsWith('idb:')) return ref
  const b = await getMedia(ref); if (!b) throw new Error('Image not found on this device')
  return new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.readAsDataURL(b) })
}

// ---- Pollinations (free, no key; runs from the visitor's own browser) ----
const POLL_SIZES: Record<string, [number, number]> = { '1:1': [768, 768], '16:9': [1024, 576], '9:16': [576, 1024], '4:3': [880, 660], '3:4': [660, 880] }
const POLL_GAP = 46_000
export function pollinationsWait() {
  const last = Number(localStorage.getItem('clipeeze.pollLast') || 0)
  return Math.max(0, last + POLL_GAP - Date.now())
}
export async function pollinations(prompt: string, aspect: string | null, key: string): Promise<string> {
  const wait = pollinationsWait()
  if (wait) await new Promise(r => setTimeout(r, wait))
  localStorage.setItem('clipeeze.pollLast', String(Date.now()))
  const [w, h] = POLL_SIZES[aspect || '1:1'] || POLL_SIZES['1:1']
  const seed = Math.floor(Math.random() * 1e9)
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${w}&height=${h}&seed=${seed}`
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 180_000)
  try {
    let r = await fetch(url, { signal: ctrl.signal })
    for (const pause of [15_000, 30_000]) {
      if (r.status !== 429 && r.status !== 503) break
      await new Promise(res => setTimeout(res, pause))
      r = await fetch(url, { signal: ctrl.signal })
    }
    if (r.status === 429 || r.status === 503) throw new Error('The free service is busy right now. Wait a minute and try again — or use FLUX Schnell Free.')
    if (!r.ok || !(r.headers.get('content-type') || '').startsWith('image/')) throw new Error('The free service could not make this image. Try again or reword the prompt.')
    const blob = await r.blob()
    const dataUri = await new Promise<string>(res => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.readAsDataURL(blob) })
    return putMedia(key, dataUri)
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('The free service took too long. Try again in a minute.')
    throw e
  } finally { clearTimeout(t) }
}

export async function fileToDataUri(file: File, keepTransparency = false): Promise<string> {
  const bmp = await createImageBitmap(file)
  if (!keepTransparency && Math.min(bmp.width, bmp.height) < 300) throw new Error('Image is too small — use at least 300px on each side.')
  const scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale)
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  return keepTransparency ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.9)
}

let authGetter: () => Promise<string | null> = async () => null
export const setAuthGetter = (f: () => Promise<string | null>) => { authGetter = f }
export async function authHeaders(): Promise<Record<string, string>> {
  const t = await authGetter().catch(() => null)
  return t ? { Authorization: `Bearer ${t}` } : {}
}
export class ApiError extends Error { code?: string; constructor(msg: string, code?: string) { super(msg); this.code = code } }
export async function api<T>(path: string, headers: Record<string, string>, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(await authHeaders()), ...headers } })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiError(body.error || `Request failed (${r.status})`, body.code)
  return body as T
}
export const fmtUSD = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`
/** Users see credits: $1 = 1,000 credits. Balances are stored in micro-dollars, so 1 credit = 1,000 micro. */
export const CREDITS_PER_USD = 1_000
export const toCredits = (micro: number) => Math.floor(micro / 1000)
export const fmtCredits = (n: number) => n.toLocaleString('en-US')

export const fmtCost = (c: number | null | undefined) => c == null ? '' : c === 0 ? 'Free' : c < 0.01 ? `$${c.toFixed(4).replace(/0+$/, '')}` : `$${c.toFixed(2)}`
