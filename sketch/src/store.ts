// Projects are kept in this browser and, when signed in, in the user's account (see cloud.ts).
// Each project stores its model, its version history and the chat.
import type { Building } from './model'
import { normalize } from './model'
import type { Render, View } from './renders'

export interface Message { id: string; role: 'user' | 'ai' | 'error'; text: string; images?: string[]; assumptions?: string[]; at: number }
export interface Project { id: string; name: string; building: Building | null; versions: Building[]; messages: Message[]; thumb?: string; updatedAt: number; renders?: Render[]; customViews?: View[]; /** The user's original uploads (sketch, plan, elevation, photo), kept to check the model and guide renders. */ sources?: string[] }
export interface ProjectMeta { id: string; name: string; thumb?: string; updatedAt: number; rooms: number; area?: number }

const INDEX = 'sketcheaze.projects', KEY = (id: string) => `sketcheaze.p.${id}`
export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

export function listProjects(): ProjectMeta[] {
  try { return (JSON.parse(localStorage.getItem(INDEX) || '[]') as ProjectMeta[]).sort((a, b) => b.updatedAt - a.updatedAt) } catch { return [] }
}
export function loadProject(id: string): Project | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY(id)) || 'null') as Project | null
    if (!p) return null
    return { ...p, building: p.building ? normalize(p.building) : null, versions: (p.versions || []).map(normalize), messages: p.messages || [] }
  } catch { return null }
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
  const meta: ProjectMeta = { id: p.id, name: p.name, thumb: p.thumb, updatedAt: p.updatedAt, rooms: p.building?.rooms.length ?? 0 }
  const write = () => {
    localStorage.setItem(KEY(p.id), JSON.stringify(slim))
    localStorage.setItem(INDEX, JSON.stringify([meta, ...listProjects().filter(x => x.id !== p.id)]))
  }
  try { write() } catch {
    // Storage full: drop chat pictures and older versions, then try again.
    slim.messages = slim.messages.map(m => ({ ...m, images: undefined })); slim.versions = slim.versions.slice(-5); slim.customViews = (slim.customViews ?? []).map(v => ({ ...v, image: undefined }))
    try { write() } catch { /* still full; the project stays open in memory */ }
  }
}
export function deleteProject(id: string, opts: { sync?: boolean } = {}) {
  if (opts.sync !== false) hooks.remove?.(id)
  localStorage.removeItem(KEY(id))
  localStorage.setItem(INDEX, JSON.stringify(listProjects().filter(x => x.id !== id)))
}
