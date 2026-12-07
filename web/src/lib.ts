import catalogJson from './data/catalog.json'

export type Kind = 'video' | 'image'
export type ModeKey = 'text' | 'start' | 'startEnd' | 'ref'
export interface ModeOptions { aspects: string[]; tiers: string[]; durations: number[]; combos: string[] }
export interface Model {
  id: string; kind: Kind; name: string; maker: string; tagline: string; badge: string; docs: string
  modes: Partial<Record<ModeKey, ModeOptions>>; audio: boolean; maxCount: number; maxRefs: number; promptMax: number
}
export const catalog = catalogJson as unknown as Model[]

export interface Settings { aspect: string | null; tier: string | null; duration: number | null }

const match = (part: string, v: string | number | null) => part === '*' || v === null || part === String(v)

export function isValid(mode: ModeOptions, s: Settings) {
  return mode.combos.some(c => { const [a, t, d] = c.split('|'); return match(a, s.aspect) && match(t, s.tier) && match(d, s.duration) })
}

/** Change one setting, then pull the others to the closest valid combination. */
export function fixSettings(mode: ModeOptions, s: Settings, changed?: keyof Settings): Settings {
  const norm: Settings = {
    aspect: mode.aspects.length ? (s.aspect && mode.aspects.includes(s.aspect) ? s.aspect : mode.aspects[0]) : null,
    tier: mode.tiers.length ? (s.tier && mode.tiers.includes(s.tier) ? s.tier : pickTier(mode.tiers)) : null,
    duration: mode.durations.length ? (s.duration && mode.durations.includes(s.duration) ? s.duration : pickDuration(mode.durations)) : null,
  }
  if (isValid(mode, norm)) return norm
  const keys: (keyof Settings)[] = ['aspect', 'tier', 'duration']
  const order = keys.filter(k => k !== changed)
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
const pickTier = (t: string[]) => t.includes('720p') ? '720p' : t.includes('1K') ? '1K' : t[0]
const pickDuration = (d: number[]) => d.includes(5) ? 5 : d.includes(4) ? 4 : d[0]

export interface Job {
  id: string; taskUUID?: string; kind: Kind; modelId: string; modelName: string; prompt: string
  aspect: string | null; tier: string | null; duration: number | null
  status: 'submitting' | 'processing' | 'success' | 'error'; error?: string
  outputs: { url: string; cost: number | null }[]; createdAt: number; startImage?: string
}

const KEY_NAME = 'clipeeze.runwareKey'
export const keyStore = {
  get: () => localStorage.getItem(KEY_NAME) || sessionStorage.getItem(KEY_NAME) || '',
  set: (k: string, remember: boolean) => {
    localStorage.removeItem(KEY_NAME); sessionStorage.removeItem(KEY_NAME)
    if (k) (remember ? localStorage : sessionStorage).setItem(KEY_NAME, k)
  },
  remembered: () => !!localStorage.getItem(KEY_NAME),
}

const JOBS = 'clipeeze.jobs.v1'
export function loadJobs(): Job[] {
  try { return JSON.parse(localStorage.getItem(JOBS) || '[]') } catch { return [] }
}
export function saveJobs(jobs: Job[]) {
  // keep thumbnails of local uploads out of storage; keep the latest 200 jobs
  const slim = jobs.slice(0, 200).map(j => ({ ...j, startImage: j.startImage?.startsWith('data:') ? undefined : j.startImage }))
  try { localStorage.setItem(JOBS, JSON.stringify(slim)) } catch { /* storage full */ }
}

/** Downscale an uploaded image to a JPEG data URI (max 2048px) so uploads stay small. */
export async function fileToDataUri(file: File): Promise<string> {
  const bmp = await createImageBitmap(file)
  if (Math.min(bmp.width, bmp.height) < 300) throw new Error('Image is too small — use at least 300px on each side.')
  const scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale)
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.9)
}

export async function api<T>(path: string, key: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', 'x-runware-key': key, ...(init?.headers || {}) } })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body.error || `Request failed (${r.status})`)
  return body as T
}

export const fmtCost = (c: number | null | undefined) => c == null ? '' : c < 0.01 ? `$${c.toFixed(4)}` : `$${c.toFixed(2)}`
