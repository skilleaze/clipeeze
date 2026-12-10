// Photoreal renders: Sketcheaze places cameras in every room and around the outside,
// captures a plain 3D "clay" image of each, and an image model turns it into a photo.
import * as THREE from 'three'
import type { Building, Pt } from './model'
import { buildingBounds, levelOf, netPolygon, polygonArea, wallDir } from './model'
import { buildScene } from './build3d'
import { outsideSign } from './plan2d'
import { ApiError, authHeaders } from './api'

export interface View { id: string; label: string; kind: 'interior' | 'exterior' | 'custom'; room?: string; pos: [number, number, number]; target: [number, number, number]; fov: number; image?: string; interior?: boolean }
export interface Render { id: string; viewId: string; label: string; kind: 'image' | 'video'; url: string; prompt: string; at: number; film?: boolean; expires?: number; seconds?: number }

/** Cameras for every room (from a corner, looking across) and four outside views. */
export function autoViews(b: Building): View[] {
  const views: View[] = []
  const bb = buildingBounds(b)
  const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2
  const size = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY)
  const topH = Math.max(...b.levels.map(l => l.elevation + l.height))
  // The front faces the main entrance.
  let front: Pt = [0, -1]
  const main = b.openings.find(o => o.type === 'double-door') ?? b.openings.find(o => /door/.test(o.type) && b.walls.find(w => w.id === o.wall)?.exterior)
  const mw = main && b.walls.find(w => w.id === main.wall)
  if (mw) { const d = wallDir(mw), s = outsideSign(b, mw); front = [-d[1] * s, d[0] * s] }
  const side: Pt = [front[1], -front[0]]
  const dist = size * 0.9 + 4
  const ext = (id: string, label: string, f: number, s: number, h: number, look = 0.35) => views.push({
    id, label, kind: 'exterior',
    pos: [cx + front[0] * dist * f + side[0] * dist * s, cy + front[1] * dist * f + side[1] * dist * s, h],
    target: [cx, cy, topH * look], fov: 50,
  })
  ext('ext-front', 'Front view', 1, 0.55, 1.7)
  ext('ext-front2', 'Front, other side', 1, -0.6, 1.7)
  ext('ext-rear', 'Rear view', -1, 0.6, 1.7)
  ext('ext-aerial', 'Aerial view', 0.8, 0.6, topH + size * 1.1, 0.2)
  for (const r of b.rooms) {
    const net = netPolygon(b, r)
    const a = Math.abs(polygonArea(net))
    if (a < 3) continue
    const lv = levelOf(b, r.level)
    const xs = net.map(p => p[0]), ys = net.map(p => p[1])
    const rc: Pt = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
    // Stand in the corner furthest from the room's middle, a little way in, and look across.
    const corner = net.reduce((best, p) => Math.hypot(p[0] - rc[0], p[1] - rc[1]) > Math.hypot(best[0] - rc[0], best[1] - rc[1]) ? p : best, net[0])
    const dx = rc[0] - corner[0], dy = rc[1] - corner[1], dl = Math.hypot(dx, dy) || 1
    const inset = Math.min(0.45, dl * 0.25)
    const pos: Pt = [corner[0] + dx / dl * inset, corner[1] + dy / dl * inset]
    const target: Pt = [rc[0] + dx / dl * dl * 0.6, rc[1] + dy / dl * dl * 0.6]
    const narrow = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < 2.2
    views.push({ id: `room-${r.id}`, label: r.name, kind: 'interior', room: r.id, pos: [pos[0], pos[1], lv.elevation + 1.45], target: [target[0], target[1], lv.elevation + 1.2], fov: narrow ? 80 : 70 })
  }
  return views
}

/** Draws each view with a hidden renderer and returns JPEG data URLs (1344 × 768). */
export function captureViews(b: Building, views: View[], w = 1344, h = 768): Record<string, string> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setSize(w, h, false)
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  const out: Record<string, string> = {}
  const make = (interior: boolean) => {
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#dfe8ef')
    scene.add(new THREE.HemisphereLight('#f4f7fb', '#8b8b7a', 1.6), new THREE.AmbientLight('#fff8ee', interior ? 1.1 : 0.15))
    const bb = buildingBounds(b), cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2, size = Math.max(8, bb.maxX - bb.minX, bb.maxY - bb.minY)
    const sun = new THREE.DirectionalLight('#fff4e2', 2.6); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02
    const sc = sun.shadow.camera as THREE.OrthographicCamera; sc.left = sc.bottom = -size; sc.right = sc.top = size; sc.far = size * 6
    sun.position.set(cx + size * 0.9, size * 1.6, -cy + size * 1.2); sun.target.position.set(cx, 0, -cy)
    scene.add(sun, sun.target)
    const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 48), new THREE.MeshStandardMaterial({ color: b.materials.ground, roughness: 1 }))
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.36; ground.receiveShadow = true; scene.add(ground)
    scene.add(buildScene(b, { roof: !interior, ceilings: interior, furniture: true }).root)
    return scene
  }
  const scenes = { interior: make(true), exterior: make(false) }
  for (const v of views) {
    const cam = new THREE.PerspectiveCamera(v.fov, w / h, 0.05, 2000)
    cam.position.set(v.pos[0], v.pos[2], -v.pos[1])
    cam.lookAt(v.target[0], v.target[2], -v.target[1])
    renderer.render(v.kind === 'interior' || v.interior ? scenes.interior : scenes.exterior, cam)
    out[v.id] = renderer.domElement.toDataURL('image/jpeg', 0.9)
  }
  renderer.dispose(); renderer.forceContextLoss()
  return out
}

export const STYLES = [
  { id: 'modern', label: 'Modern minimal', text: 'modern minimal style, white and warm grey, light oak wood, large format porcelain floors, clean lines' },
  { id: 'luxury', label: 'Luxury Gulf villa', text: 'luxury contemporary Gulf villa style, beige limestone, marble floors, bronze accents, elegant lighting, rich textiles' },
  { id: 'scandi', label: 'Scandinavian', text: 'Scandinavian style, pale wood, white walls, soft textiles, plants, airy and bright' },
  { id: 'warm', label: 'Warm wood', text: 'warm natural style, walnut wood, travertine, linen, earthy tones, soft indirect lighting' },
  { id: 'industrial', label: 'Industrial', text: 'industrial loft style, exposed concrete, black steel, leather, Edison lighting' },
  { id: 'night', label: 'Evening light', text: 'at dusk with warm interior lights on, blue hour sky' },
]
export const RENDER_MODELS = [
  { id: 'google-4-3', label: 'High quality', tier: '2K', note: 'Nano Banana 2 · keeps the layout best' },
  { id: 'bytedance-seedream-5-0-flash', label: 'Fast', tier: '2K', note: 'Seedream 5.0 Flash · lower cost' },
]
export const VIDEO_MODEL = { id: 'bytedance-seedance-2-0-fast', tier: '720p', duration: 5 }

export function renderPrompt(b: Building, v: View, style: string) {
  const room = v.room ? b.rooms.find(r => r.id === v.room) : null
  const subject = v.kind === 'interior' && room ? `the ${room.name.toLowerCase()} interior` : v.kind === 'custom' ? 'this view of the building' : 'the exterior of this house'
  return `Turn this plain 3D model view into a photorealistic architectural photograph of ${subject}. ` +
    `Keep EXACTLY the same camera angle, room shape, wall positions, door and window openings, ceiling height and furniture layout as the reference image; only replace the flat colours with real materials, textures, lighting and small decor. ` +
    `Style: ${style || 'modern, tasteful, high-end finishes'}. ` +
    (v.kind === 'interior' ? 'Soft natural daylight from the windows, realistic shadows, ' : 'Landscaped garden, paving, clear sky, realistic shadows, ') +
    'professional architectural photography, 24mm lens, sharp, high dynamic range, no people, no text, no watermark.'
}
export const videoPrompt = (v: View) => v.kind === 'exterior'
  ? 'Slow smooth cinematic drone orbit around the house, steady camera, the architecture stays exactly the same, natural light, no people, no text.'
  : 'Slow smooth cinematic walkthrough: the camera glides gently forward into the room on a gimbal, the architecture and furniture stay exactly the same, soft daylight, no people, no text.'

/** Runs a generation on the shared studio and waits for the file. */
export async function generate(body: Record<string, unknown>, onTick?: (s: number) => void): Promise<string> {
  const r = await fetch('/api/generate', { method: 'POST', headers: await authHeaders(), body: JSON.stringify(body) })
  const out = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiError(out.error || `Request failed (${r.status})`, out.code, r.status)
  if (out.outputs?.[0]?.url) return out.outputs[0].url
  const started = Date.now()
  for (;;) {
    await new Promise(res => setTimeout(res, 4000))
    onTick?.(Math.round((Date.now() - started) / 1000))
    const s = await (await fetch(`/api/task/${out.taskUUID}`, { headers: await authHeaders() })).json().catch(() => ({ status: 'processing' }))
    if (s.status === 'success' && s.outputs?.[0]?.url) return s.outputs[0].url
    if (s.status === 'error') throw new ApiError(s.error || 'The render failed. You were not charged.')
    if (Date.now() - started > 15 * 60_000) throw new ApiError('This is taking too long. Please try again.')
  }
}

// ---- walkthrough film ----
const rank = (v: View, b: Building) => {
  if (v.id === 'ext-aerial') return 0
  if (v.id === 'ext-front') return 1
  if (v.id === 'ext-front2') return 2
  if (v.kind === 'interior') {
    const room = b.rooms.find(r => r.id === v.room)
    const lv = room ? levelOf(b, room.level) : null
    const name = (room?.name || v.label).toLowerCase()
    const pri = /entr|foyer|hall|lobby|majlis/.test(name) ? 0 : /living|lounge|family/.test(name) ? 1 : /dining/.test(name) ? 2 : /kitchen|pantry/.test(name) ? 3 : /bed|master|suite/.test(name) ? 5 : /bath|wc|toilet|powder|laundry|store|maid|utility/.test(name) ? 7 : 4
    return 10 + (lv?.elevation ?? 0) * 10 + pri
  }
  if (v.kind === 'custom') return 900
  return 1000 // rear view and other exteriors close the film
}
/** The order the camera visits the rendered views: drone in, front, through the house floor by floor, out the back. */
export function filmOrder(b: Building, views: View[], stills: Map<string, Render>): { view: View; still: Render }[] {
  return views.filter(v => stills.has(v.id)).sort((x, y) => rank(x, b) - rank(y, b)).map(v => ({ view: v, still: stills.get(v.id)! }))
}
export function transitionPrompt(a: View, b: View, style: string) {
  const inside = (v: View) => v.kind === 'interior'
  const move = !inside(a) && !inside(b)
    ? (a.id === 'ext-aerial' ? 'The camera descends smoothly like a drone from the aerial view down to eye level at the front of the house.' : 'The camera glides smoothly around the outside of the house at eye level, like a steadicam.')
    : !inside(a) && inside(b) ? `First-person view: the camera walks up to the front entrance, through the door and into the ${b.label.toLowerCase()}.`
    : inside(a) && !inside(b) ? 'First-person view: the camera walks out of the house into the garden and turns to look back at the building.'
    : `First-person view at eye height: the camera walks smoothly from the ${a.label.toLowerCase()} through the doorway into the ${b.label.toLowerCase()}.`
  return `Cinematic architectural walkthrough. ${move} Start exactly on the first frame and end exactly on the last frame. ` +
    `Smooth gimbal movement, no cuts, natural light, the architecture, materials and furniture stay exactly as shown${style ? ` (${style.slice(0, 120)})` : ''}. No people, no text, no watermark.`
}
export async function joinFilm(clips: string[], title: string, onStep?: (s: string) => void): Promise<{ id: string; url: string; seconds: number }> {
  const r = await fetch('/api/sketch/film', { method: 'POST', headers: await authHeaders(), body: JSON.stringify({ clips, title, subtitle: 'Walkthrough · made with Sketcheaze' }) })
  const out = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiError(out.error || `Request failed (${r.status})`, out.code, r.status)
  const started = Date.now()
  for (;;) {
    await new Promise(res => setTimeout(res, 2500))
    const s = await (await fetch(`/api/sketch/film/${out.id}`, { headers: await authHeaders() })).json().catch(() => ({ status: 'working' }))
    if (s.step) onStep?.(s.step)
    if (s.status === 'success') return { id: out.id, url: `${location.origin}/api/sketch/film/${out.id}?download=1`, seconds: s.seconds }
    if (s.status === 'error') throw new ApiError(s.error || "Couldn't join the film.")
    if (Date.now() - started > 20 * 60_000) throw new ApiError('Joining the film is taking too long. Please try again.')
  }
}
