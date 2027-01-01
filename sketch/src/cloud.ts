// Keeps projects in the signed-in user's account (Supabase table sketch_projects, readable only by its owner),
// so they show on every device and on every address the app is served from.
// The browser copy stays as a fast cache; the newest copy of each project wins.
import { supabase } from './api'
import type { Project } from './store'
import { deleteProject, listProjects, loadProject, saveProject, setStoreHooks, slimProject } from './store'

const T = 'sketch_projects'
const MAX = 4_000_000 // keep each saved project to a few MB
let uid: string | null = null
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const pending = new Map<string, Project>()

function fit(p: Project): Project {
  let s = slimProject(p)
  if (JSON.stringify(s).length > MAX) s = { ...s, versions: s.versions.slice(-5), messages: s.messages.map(m => ({ ...m, images: undefined })), customViews: (s.customViews ?? []).map(v => ({ ...v, image: undefined })) }
  return s
}
const row = (p: Project) => ({ id: p.id, name: p.name.slice(0, 120), thumb: p.thumb ?? null, rooms: p.building?.rooms.length ?? 0, data: fit(p), updated_at: Math.round(p.updatedAt), deleted: false })

async function push(p: Project) {
  const sb = supabase(); if (!sb || !uid) return
  const { error } = await sb.from(T).upsert(row(p), { onConflict: 'user_id,id' })
  if (error) console.warn('Could not save the project to your account:', error.message)
}
function queue(p: Project) {
  if (!uid) return
  pending.set(p.id, p)
  clearTimeout(timers.get(p.id))
  timers.set(p.id, setTimeout(() => { const x = pending.get(p.id); pending.delete(p.id); if (x) push(x) }, 1500))
}
async function tombstone(id: string) {
  const sb = supabase(); if (!sb || !uid) return
  clearTimeout(timers.get(id)); pending.delete(id)
  const { error } = await sb.from(T).upsert({ id, name: '', data: null, thumb: null, rooms: 0, updated_at: Date.now(), deleted: true }, { onConflict: 'user_id,id' })
  if (error) console.warn('Could not remove the project from your account:', error.message)
}
// Save any edits still waiting when the tab closes.
addEventListener('pagehide', () => { for (const p of pending.values()) push(p) })

setStoreHooks({ save: queue, remove: id => { tombstone(id) } })

/** Signs the cloud copy in or out, then merges: uploads what only this browser has, downloads what only the account has. */
export async function syncProjects(userId: string | null): Promise<{ uploaded: number; downloaded: number } | null> {
  uid = userId
  const sb = supabase(); if (!sb || !userId) return null
  const { data: remote, error } = await sb.from(T).select('id, updated_at, deleted')
  if (error) { console.warn('Could not load projects from your account:', error.message); return null }
  const byId = new Map(remote.map(r => [r.id as string, r as { id: string; updated_at: number; deleted: boolean }]))
  let uploaded = 0, downloaded = 0
  for (const m of listProjects()) {
    const r = byId.get(m.id)
    if (r?.deleted && r.updated_at >= m.updatedAt) { deleteProject(m.id, { sync: false }); continue }
    if (!r || r.deleted || m.updatedAt > r.updated_at) { const p = loadProject(m.id); if (p) { await push(p); uploaded++ } }
  }
  const local = new Map(listProjects().map(m => [m.id, m.updatedAt]))
  const need = remote.filter(r => !r.deleted && (local.get(r.id) ?? -1) < r.updated_at).map(r => r.id as string)
  for (let i = 0; i < need.length; i += 10) {
    const { data, error: e } = await sb.from(T).select('data').in('id', need.slice(i, i + 10))
    if (e) { console.warn(e.message); break }
    for (const d of data) if (d.data) { saveProject(d.data as Project, { sync: false }); downloaded++ }
  }
  return { uploaded, downloaded }
}

/** Keeps the user's own car model (GLB) in the account storage. Returns its link. */
export async function saveModel(file: File, projectId: string): Promise<string> {
  const sb = supabase(); if (!sb || !uid) throw new Error('Sign in to place your own 3D model.')
  if (!/\.glb$/i.test(file.name)) throw new Error('Use a .glb file for the car model.')
  if (file.size > 120_000_000) throw new Error('This model is too large. Use a .glb under 120 MB.')
  const path = `${uid}/${projectId}/models/${crypto.randomUUID()}.glb`
  const { error } = await sb.storage.from('sketch-media').upload(path, file, { contentType: 'model/gltf-binary' })
  if (error) throw new Error(`The model could not be saved: ${error.message}`)
  return sb.storage.from('sketch-media').getPublicUrl(path).data.publicUrl
}

/** Keeps a finished film in the user's account storage. Returns its lasting link, or null if that isn't possible. */
export async function saveFilm(blob: Blob, projectId: string, id: string): Promise<string | null> {
  const sb = supabase(); if (!sb || !uid) return null
  const path = `${uid}/${projectId}/${id}.mp4`
  const { error } = await sb.storage.from('sketch-media').upload(path, blob, { contentType: 'video/mp4', upsert: true })
  if (error) { console.warn('Could not keep the film in your account:', error.message); return null }
  return sb.storage.from('sketch-media').getPublicUrl(path).data.publicUrl
}
