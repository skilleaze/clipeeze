// Projects are kept in this browser and, when signed in, in the user's account (see cloud.ts).
// Each project stores its model, its version history and the chat.
import type { Building } from './model'
import { normalize } from './model'
import type { Render, View } from './renders'

export interface Message { id: string; role: 'user' | 'ai' | 'error'; text: string; images?: string[]; assumptions?: string[]; at: number }
export interface Project { id: string; name: string; building: Building | null; versions: Building[]; messages: Message[]; thumb?: string; updatedAt: number; renders?: Render[]; customViews?: View[]; /** The user's original uploads (sketch, plan, elevation, photo), kept to check the model and guide renders. */ sources?: string[]; /** The user's design reference images for renders (style, furniture, materials, colours). */ renderRefs?: string[]; /** The first request, used by the design check. */ brief?: string; /** True once the user names the project themselves, so the AI never renames it. */ named?: boolean }
export interface ProjectMeta { id: string; name: string; thumb?: string; updatedAt: number; rooms: number; area?: number }

const INDEX = 'sketcheaze.projects', KEY = (id: string) => `sketcheaze.p.${id}`
export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

// Projects live in IndexedDB (hundreds of MB), with a copy in memory so reads stay instant.
// Older versions kept them in localStorage, which holds only ~5 MB: once full, projects stopped saving
// and even the sign-in key could not be stored. initStore() moves them across once and frees that space.
const DB = 'sketcheaze', STORE = 'projects'
const mem = new Map<string, Project>()
let index: ProjectMeta[] = []
let db: IDBDatabase | null = null
const metaOf = (p: Project): ProjectMeta => ({ id: p.id, name: p.name, thumb: p.thumb, updatedAt: p.updatedAt, rooms: p.building?.rooms.length ?? 0 })
const sortIndex = () => { index.sort((a, b) => b.updatedAt - a.updatedAt) }
function openDb(): Promise<IDBDatabase | null> {
  return new Promise(res => {
    try {
      const r = indexedDB.open(DB, 1)
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' }) }
      r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null)
    } catch { res(null) }
  })
}
const tx = (mode: IDBTransactionMode) => db!.transaction(STORE, mode).objectStore(STORE)
const idbPut = (p: Project) => new Promise<void>((res, rej) => { if (!db) return rej(new Error('no db')); const r = tx('readwrite').put(p); r.onsuccess = () => res(); r.onerror = () => rej(r.error) })
const idbDelete = (id: string) => { if (db) try { tx('readwrite').delete(id) } catch { /* ignore */ } }

/** Loads every project into memory and moves any left in localStorage into IndexedDB. Call once before rendering. */
export async function initStore() {
  db = await openDb()
  if (db) {
    const all = await new Promise<Project[]>(res => { const r = tx('readonly').getAll(); r.onsuccess = () => res(r.result as Project[]); r.onerror = () => res([]) })
    for (const p of all) mem.set(p.id, p)
  }
  // Migrate (and keep any newer copy) from localStorage.
  let old: ProjectMeta[] = []
  try { old = JSON.parse(localStorage.getItem(INDEX) || '[]') } catch { old = [] }
  for (const m of old) {
    let p: Project | null = null
    try { p = JSON.parse(localStorage.getItem(KEY(m.id)) || 'null') } catch { p = null }
    if (!p) continue
    const have = mem.get(p.id)
    if (!have || (p.updatedAt ?? 0) > (have.updatedAt ?? 0)) mem.set(p.id, p)
    if (db) { try { await idbPut(mem.get(p.id)!); localStorage.removeItem(KEY(m.id)) } catch { /* keep it in localStorage */ } }
  }
  if (db && old.length && old.every(m => !localStorage.getItem(KEY(m.id)))) localStorage.removeItem(INDEX)
  index = [...mem.values()].map(metaOf); sortIndex()
}

export function listProjects(): ProjectMeta[] { return [...index] }
export function loadProject(id: string): Project | null {
  const p = mem.get(id)
  if (!p) return null
  try { return { ...structuredClone(p), building: p.building ? normalize(p.building) : null, versions: (p.versions || []).map(normalize), messages: p.messages || [] } } catch { return null }
}
// Called after every save and delete, so a signed-in user's account stays up to date.
let hooks: { save?: (p: Project) => void; remove?: (id: string) => void } = {}
export const setStoreHooks = (h: typeof hooks) => { hooks = h }

export function slimProject(p: Project): Project {
  return { ...p, renders: (p.renders || []).slice(-200), customViews: (p.customViews || []).slice(-12).map(v => ({ ...v, image: v.image && v.image.length < 250_000 ? v.image : undefined })), sources: (p.sources || []).filter(x => x.length < 900_000).slice(0, 4), versions: p.versions.slice(-20), messages: p.messages.slice(-60).map(m => ({ ...m, images: m.images?.slice(0, 4).filter(i => i.length < 120_000) })) }
}
export function saveProject(p: Project, opts: { sync?: boolean } = {}) {
  const slim = slimProject(p)
  if (opts.sync !== false) hooks.save?.(slim)
  mem.set(p.id, slim)
  index = [metaOf(slim), ...index.filter(x => x.id !== p.id)]; sortIndex()
  if (db) idbPut(slim).catch(() => fallback(slim))
  else fallback(slim)
}
/** Without IndexedDB (rare: some private windows), fall back to localStorage, dropping pictures if it is full. */
function fallback(slim: Project) {
  const write = (x: Project) => { localStorage.setItem(KEY(x.id), JSON.stringify(x)); localStorage.setItem(INDEX, JSON.stringify(index)) }
  try { write(slim) } catch {
    const lean = { ...slim, messages: slim.messages.map(m => ({ ...m, images: undefined })), versions: slim.versions.slice(-5), customViews: (slim.customViews ?? []).map(v => ({ ...v, image: undefined })) }
    try { write(lean) } catch { /* still full; the project stays open in memory */ }
  }
}
export function deleteProject(id: string, opts: { sync?: boolean } = {}) {
  if (opts.sync !== false) hooks.remove?.(id)
  mem.delete(id); index = index.filter(x => x.id !== id)
  idbDelete(id)
  try { localStorage.removeItem(KEY(id)); if (!db) localStorage.setItem(INDEX, JSON.stringify(index)) } catch { /* ignore */ }
}

/** Gives a saved project a name the user chose (the AI will not rename it after this). */
export function renameProject(id: string, name: string) {
  const p = loadProject(id); if (!p) return
  const n = name.trim().slice(0, 60) || p.name
  saveProject({ ...p, name: n, named: true, building: p.building ? { ...p.building, name: n } : p.building, updatedAt: Date.now() })
}
/** Saves a full copy of a project under a new name and returns it. */
export function copyProject(p: Project, name?: string): Project {
  const n = (name?.trim() || `${p.name} (copy)`).slice(0, 60)
  const c: Project = { ...structuredClone(p), id: newId(), name: n, named: true, building: p.building ? { ...structuredClone(p.building), name: n } : null, updatedAt: Date.now() }
  saveProject(c)
  return c
}
