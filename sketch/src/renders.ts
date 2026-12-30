// Photoreal renders: Sketcheaze places cameras in every room and around the outside,
// captures a plain 3D "clay" image of each, and an image model turns it into a photo.
import * as THREE from 'three'
import type { Building, Pt } from './model'
import { buildingBounds, levelOf, netPolygon, pointInPolygon, polygonArea, wallDir } from './model'
import { buildScene } from './build3d'
import { Studio } from './studio'
import { SITE } from './details3d'
import type { LightMode } from './studio'
import { outsideSign } from './plan2d'
import { ApiError, authHeaders } from './api'

export interface View { id: string; label: string; kind: 'interior' | 'exterior' | 'custom'; room?: string; pos: [number, number, number]; target: [number, number, number]; fov: number; image?: string; interior?: boolean; ortho?: boolean }
export interface Render { id: string; viewId: string; label: string; kind: 'image' | 'video'; url: string; prompt: string; at: number; film?: boolean; expires?: number; seconds?: number }

/** Direction the front of the house faces (plan), from its main entrance; south if unknown. */
export function frontOf(b: Building): Pt {
  const main = b.openings.find(o => o.type === 'double-door' && b.walls.find(w => w.id === o.wall)?.exterior) ?? b.openings.find(o => /door/.test(o.type) && b.walls.find(w => w.id === o.wall)?.exterior)
  const mw = main && b.walls.find(w => w.id === main.wall)
  if (!mw) return [0, -1]
  const d = wallDir(mw), s = outsideSign(b, mw); return [-d[1] * s, d[0] * s]
}

/** Cameras for every room (from a corner, looking across) and four outside views. */
export function autoViews(b: Building): View[] {
  const views: View[] = []
  const bb = buildingBounds(b)
  const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2
  const size = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY)
  const topH = Math.max(...b.levels.map(l => l.elevation + l.height))
  const front = frontOf(b)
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
  // True (orthographic) elevations of all four sides.
  const elev = (id: string, label: string, dx: number, dy: number) => views.push({ id, label, kind: 'exterior', ortho: true, pos: [cx + dx * (size + 30), cy + dy * (size + 30), topH * 0.45], target: [cx, cy, topH * 0.45], fov: 30 })
  elev('elev-front', 'Front elevation', front[0], front[1]); elev('elev-rear', 'Rear elevation', -front[0], -front[1])
  elev('elev-left', 'Left elevation', side[0], side[1]); elev('elev-right', 'Right elevation', -side[0], -side[1])
  for (const r of b.rooms) {
    const net = netPolygon(b, r)
    const a = Math.abs(polygonArea(net))
    if (a < 3) continue
    const lv = levelOf(b, r.level)
    const xs = net.map(p => p[0]), ys = net.map(p => p[1])
    const rc: Pt = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
    const narrow = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < 2.2
    // Four photographer's positions: one in each corner of the room (the furthest point of the room in each
    // quarter around its middle), a little way in, each looking across the room. Same design, four angles.
    const corners: Pt[] = []
    for (const [qx, qy] of [[-1, -1], [1, 1], [1, -1], [-1, 1]] as const) {
      const inQ = net.filter(p => (p[0] - rc[0]) * qx >= -1e-6 && (p[1] - rc[1]) * qy >= -1e-6)
      const best = (inQ.length ? inQ : net).reduce((m, p) => Math.hypot(p[0] - rc[0], p[1] - rc[1]) > Math.hypot(m[0] - rc[0], m[1] - rc[1]) ? p : m)
      if (!corners.some(c => Math.hypot(c[0] - best[0], c[1] - best[1]) < 0.8)) corners.push(best)
    }
    // A room with fewer than four distinct corners still gets four views: add points along its long axis.
    for (let i = 0; corners.length < 4 && i < net.length; i++) {
      const p0 = net[i], p1 = net[(i + 1) % net.length], m: Pt = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2]
      if (!corners.some(c => Math.hypot(c[0] - m[0], c[1] - m[1]) < 0.8)) corners.push(m)
    }
    const blocks = blockers(b, r.level)
    corners.slice(0, 4).forEach((corner, i) => {
      const dx = rc[0] - corner[0], dy = rc[1] - corner[1], dl = Math.hypot(dx, dy) || 1
      const target: Pt = [rc[0] + dx / dl * dl * 0.6, rc[1] + dy / dl * dl * 0.6]
      // Step in from the corner (and a little to each side) until the camera stands clear: inside the room,
      // not in or right behind furniture or under a stair, with no wall between it and what it looks at.
      let pos: Pt = [corner[0] + dx / dl * Math.min(0.45, dl * 0.25), corner[1] + dy / dl * Math.min(0.45, dl * 0.25)], best = -Infinity
      for (let inset = Math.min(0.45, dl * 0.25); inset < dl * 0.75; inset += 0.15) for (const side of [0, 0.35, -0.35, 0.7, -0.7]) {
        const c: Pt = [corner[0] + dx / dl * inset - dy / dl * side, corner[1] + dy / dl * inset + dx / dl * side]
        if (!pointInPolygon(c, net)) continue
        const score = clearance(c, target, blocks) - inset * 0.25 - Math.abs(side) * 0.15
        if (score > best) { best = score; pos = c }
      }
      views.push({ id: i ? `room-${r.id}-${i + 1}` : `room-${r.id}`, label: `${r.name} · view ${i + 1}`, kind: 'interior', room: r.id, pos: [pos[0], pos[1], lv.elevation + 1.45], target: [target[0], target[1], lv.elevation + 1.2], fov: narrow ? 80 : 70 })
    })
  }
  return views
}

/** What a camera must keep clear of on a level: furniture (footprints), stair flights and walls. */
function blockers(b: Building, level: string) {
  const SOFT = /^(rug|curtain|art|pendant|chandelier|mirror)$/
  const boxes: Pt[][] = []
  for (const f of b.furniture) {
    if (f.level !== level || SOFT.test(f.type)) continue
    const t = (f.rotation ?? 0) * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), hw = f.w / 2, hd = f.d / 2
    boxes.push([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [f.x + u * c - v * s, f.y + u * s + v * c] as Pt))
  }
  for (const d of b.details) {
    if (d.type !== 'stair' || d.level !== level || !d.a || !d.b) continue
    const lv = levelOf(b, level), dx = d.b[0] - d.a[0], dy = d.b[1] - d.a[1], dl = Math.hypot(dx, dy) || 1
    const ux = dx / dl, uy = dy / dl, w = (d.width ?? 1.1) * (d.style === 'straight' || !d.style ? 0.5 : 1.6) + 0.4, run = 0.28 * Math.max(4, lv.height / 0.17 - 1) * (d.style === 'straight' || !d.style ? 1 : 0.6) + 1
    boxes.push([[d.a[0] - uy * w, d.a[1] + ux * w], [d.a[0] + uy * w, d.a[1] - ux * w], [d.a[0] + uy * w + ux * run, d.a[1] - ux * w + uy * run], [d.a[0] - uy * w + ux * run, d.a[1] + ux * w + uy * run]])
  }
  // The square a door leaf swings through, on both sides of the wall.
  for (const o of b.openings) {
    const w = b.walls.find(x => x.id === o.wall)
    if (!w || w.level !== level || !/door/.test(o.type) || /garage|sliding/.test(o.type)) continue
    const d = wallDir(w), c: Pt = [w.a[0] + d[0] * o.at, w.a[1] + d[1] * o.at], h = o.width / 2, n: Pt = [-d[1], d[0]], r = o.width
    boxes.push([[c[0] - d[0] * h - n[0] * r, c[1] - d[1] * h - n[1] * r], [c[0] + d[0] * h - n[0] * r, c[1] + d[1] * h - n[1] * r], [c[0] + d[0] * h + n[0] * r, c[1] + d[1] * h + n[1] * r], [c[0] - d[0] * h + n[0] * r, c[1] - d[1] * h + n[1] * r]])
  }
  const walls = b.walls.filter(w => w.level === level).map(w => [w.a, w.b] as [Pt, Pt])
  return { boxes, walls }
}
const cross = (a: Pt, b: Pt, c: Pt, d: Pt) => {
  const o = (p: Pt, q: Pt, r: Pt) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0
}
const segDist = (p: Pt, a: Pt, b: Pt) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) }
/** How good a camera spot is: open space in front of the lens across the whole picture, and distance from walls.
 * Very negative when a wall stands between the camera and what it looks at, or the camera is inside furniture. */
function clearance(p: Pt, target: Pt, k: ReturnType<typeof blockers>) {
  if (k.walls.some(([a, b]) => cross(p, target, a, b))) return -100
  if (k.boxes.some(box => pointInPolygon(p, box))) return -50
  let wallGap = 9
  for (const [a, b] of k.walls) wallGap = Math.min(wallGap, segDist(p, a, b))
  const boxEdges: [Pt, Pt][] = k.boxes.flatMap(bx => bx.map((a, i) => [a, bx[(i + 1) % bx.length]] as [Pt, Pt]))
  const dx = target[0] - p[0], dy = target[1] - p[1], dl = Math.hypot(dx, dy) || 1
  const free: number[] = []
  // Rays across the whole picture (about 100° wide in 16:9). Furniture and door leaves count anywhere in it;
  // walls only in the middle, since walls at the edges of a room photo are normal.
  for (const deg of [-50, -38, -25, -12, 0, 12, 25, 38, 50]) {
    const t = deg * Math.PI / 180, ux = (dx * Math.cos(t) - dy * Math.sin(t)) / dl, uy = (dx * Math.sin(t) + dy * Math.cos(t)) / dl
    const edges = Math.abs(deg) <= 25 ? [...boxEdges, ...k.walls] : boxEdges
    let f = 3
    for (const len of [0.4, 0.7, 1.0, 1.5, 2.0, 3.0]) { const q: Pt = [p[0] + ux * len, p[1] + uy * len]; if (edges.some(([a, b]) => cross(p, q, a, b))) { f = len - 0.3; break } }
    free.push(f)
  }
  const mean = free.reduce((x, y) => x + y, 0) / free.length
  return mean + Math.min(...free) * 0.7 + Math.min(0, wallGap - 0.8) * 4
}

/** Draws each view with the realistic studio (textures, sky light, shadows, ambient occlusion) and returns JPEG data URLs. */
export function captureViews(b: Building, views: View[], w = 1536, h = 864, light: LightMode = 'day', quality = true): Record<string, string> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(1); renderer.setSize(w, h, false)
  const studio = new Studio(renderer, { shadow: quality ? 4096 : 2048, quality })
  const out: Record<string, string> = {}
  const siteIds = new Set(b.details.filter(d => SITE.includes(d.type)).map(d => d.id))
  for (const interior of [false, true]) {
    const list = views.filter(v => (v.kind === 'interior' || !!v.interior) === interior)
    if (!list.length) continue
    const { root } = buildScene(b, { roof: !interior, ceilings: interior, furniture: true })
    studio.place(root, b)
    studio.setLight(light, interior)
    for (const v of list) {
      let cam: THREE.PerspectiveCamera | THREE.OrthographicCamera
      if (v.ortho) {
        // Frame the building (not the site) with a little margin.
        const bb = buildingBounds(b), topH = Math.max(...b.levels.map(l => l.elevation + l.height)) + 2.5
        const dx = v.target[0] - v.pos[0], dy = v.target[1] - v.pos[1], dl = Math.hypot(dx, dy) || 1
        const right: Pt = [dy / dl, -dx / dl]
        const xs = [bb.minX, bb.maxX], ys = [bb.minY, bb.maxY], c: Pt = [(bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2]
        let hw = 0; for (const x of xs) for (const y of ys) hw = Math.max(hw, Math.abs((x - c[0]) * right[0] + (y - c[1]) * right[1]))
        hw = hw * 1.15 + 1; let hh = topH * 0.62
        if (hw / hh > w / h) hh = hw / (w / h); else hw = hh * (w / h)
        cam = new THREE.OrthographicCamera(-hw, hw, hh, -hh, 0.1, 2000)
        cam.position.set(v.pos[0], topH * 0.42, -v.pos[1]); cam.lookAt(v.target[0], topH * 0.42, -v.target[1])
      } else {
        cam = new THREE.PerspectiveCamera(v.fov, w / h, 0.05, 2000)
        cam.position.set(v.pos[0], v.pos[2], -v.pos[1])
        cam.lookAt(v.target[0], v.target[2], -v.target[1])
      }
      // Elevations show the building alone: hide the compound wall, trees and cars in front.
      const hide = v.ortho ? root.children.filter(ch => siteIds.has(ch.userData.detail)) : []
      for (const o of hide) o.visible = false
      out[v.id] = studio.still(cam, w, h)
      for (const o of hide) o.visible = true
    }
    studio.scene.remove(root)
  }
  studio.dispose(); renderer.dispose(); renderer.forceContextLoss()
  return out
}

export const STYLES = [
  { id: 'luxury', label: 'Luxury villa', text: 'ultra-luxury contemporary villa interior and architecture: book-matched Calacatta marble, polished stone floors, walnut and champagne-bronze details, cove-lit gypsum ceilings with warm hidden LED, statement crystal chandeliers, velvet and boucle upholstery, silk curtains, layered warm lighting, curated art and decor' },
  { id: 'penthouse', label: 'Penthouse', text: 'high-end penthouse style: floor-to-ceiling glazing, dark nero marble and smoked oak, brushed brass, sculptural designer furniture, linear LED coves, dramatic warm accent lighting, city-view mood' },
  { id: 'hotel', label: 'Five-star hotel', text: 'five-star hotel suite and lobby style: warm ivory and taupe palette, fluted wood wall panels, marble inlay floors, tray ceilings with gold trims, plush carpets, tailored upholstery, sconces and table lamps glowing' },
  { id: 'classic', label: 'Classic palace', text: 'neoclassical luxury: moulded wall panels with gold leaf trims, coffered and domed ceilings, crystal chandeliers, marble floors with inlays, damask and velvet, carved furniture' },
  { id: 'modern', label: 'Modern minimal', text: 'refined modern minimal luxury: white and warm grey, light oak, large-format porcelain, seamless cove lighting, clean lines, designer furniture' },
  { id: 'warm', label: 'Warm wood', text: 'warm natural luxury: walnut wood, travertine, linen and boucle, earthy tones, soft indirect lighting' },
  { id: 'night', label: 'Evening light', text: 'ultra-luxury interior at dusk with every warm light on: chandeliers, coves and lamps glowing, blue hour sky' },
]
export const RENDER_MODELS = [
  { id: 'google-4-3', label: 'High quality · 2K', tier: '2K', note: 'Nano Banana 2 · keeps the layout best' },
  { id: 'google-4-3', label: 'Ultra · 4K', tier: '4K', note: 'Nano Banana 2 at 3840 px · presentations and print' },
  { id: 'bytedance-seedream-5-0-pro', label: 'Seedream Pro · 2K', tier: '2K', note: 'Seedream 5.0 Pro · rich materials and light' },
  { id: 'bytedance-seedream-5-0-flash', label: 'Fast · 2K', tier: '2K', note: 'Seedream 5.0 Flash · lower cost' },
]
export const VIDEO_MODEL = { id: 'bytedance-seedance-2-0-fast', tier: '720p', duration: 5 }

/** extra.match: an approved render of the same room from another angle follows the originals; extra.refs: how many of the
 * user's own design reference images come after that. */
export function renderPrompt(b: Building, v: View, style: string, withOriginal = false, extra: { match?: boolean; refs?: number } = {}) {
  const room = v.room ? b.rooms.find(r => r.id === v.room) : null
  const inside = v.kind === 'interior' || !!v.interior
  const subject = inside && room ? `the ${room.name.toLowerCase()} interior` : inside ? 'this interior' : v.ortho ? 'this architectural elevation of the house' : v.kind === 'custom' ? 'this view of the building' : 'the exterior of this house'
  const night = /dusk|night|evening|blue hour/i.test(style)
  // A preset is a look the user picked; anything else they typed is an instruction, and is followed word for word.
  const preset = STYLES.some(x => x.text === style.trim())
  const own = style.trim() && !preset ? style.trim() : ''
  return [
    `Image 1 is an accurate 3D model view. Turn it into a photorealistic, professional architectural visualisation of ${subject}, with the quality of a V-Ray or Corona render by a top visualisation studio.`,
    'GEOMETRY IS FIXED: keep exactly the same camera position, lens and framing, and exactly the same architecture: the same number of floors, the same walls, roof shape, gables, columns, arches, balconies, railings, stairs, every door and window in the same place and size, and the same furniture and objects in the same places. Do not add, remove, move or resize anything; do not add floors, windows, rooms, furniture, decor, plants, people or objects that are not in image 1. ' + (extra.refs ? 'The colours, materials and finishes come from the user\'s reference images below.' : 'Keep the colours and materials of image 1. Only make it real.'),
    own ? `THE USER'S INSTRUCTIONS, follow them exactly and completely, change nothing else and add no ideas of your own: "${own}"` : '',
    withOriginal ? 'Image 2 is the user\'s original photo of the real design: match its facade materials, colours, textures and finishes wherever they are visible, while keeping the geometry of image 1.' : '',
    extra.match ? `Image ${withOriginal ? 3 : 2} is the approved render of this same room from another camera angle: this is the same room with the same design, so use exactly the same wall, ceiling and floor finishes, furniture, fabrics, colours, materials, lighting and decor as image ${withOriginal ? 3 : 2}, seen from the camera of image 1. Do not change, add or drop anything.` : '',
    extra.refs ? (() => { const first = 2 + (withOriginal ? 1 : 0) + (extra.match ? 1 : 0), last = first + extra.refs - 1; return `${first === last ? `Image ${first} is` : `Images ${first}–${last} are`} the user's own design reference${first === last ? '' : 's'}: follow ${first === last ? 'it' : 'them'} exactly for the design style, furniture, materials, colours, textures, lighting and overall look, applied to the room and layout of image 1. Do not use your own design ideas.` })() : '',
    v.ortho ? 'Keep it a straight orthographic elevation with no perspective, every vertical and horizontal line straight, the building centred, a soft daylight and a light, clean background.' : '',
    `Materials and light: physically based materials (real stone, plaster, timber grain, brushed metal, reflective glass with subtle reflections, marble veining, fabric texture), global illumination, soft area-light shadows, ambient occlusion in corners, correct scale of every texture.${preset ? ` Look: ${style.trim()}, applied to the materials and light already in the model.` : ''}`,
    inside
      ? `Interior photography: ${night ? 'warm interior lighting on, lamps and downlights glowing, dark blue sky outside the windows' : 'soft natural daylight from the windows balanced with warm accent lighting'}.`
      : `Exterior photography: ${night ? 'blue-hour sky, warm light glowing from every window and the garden lights' : 'clear sky with soft clouds, late-morning sun'}, landscaping and paving exactly as in the model, two-point perspective with vertical lines kept vertical.`,
    'Sharp, high dynamic range, natural colours, realistic depth of field only where a photographer would use it. No people, no text, no watermark, no borders.',
  ].filter(Boolean).join(' ')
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
  return views.filter(v => stills.has(v.id) && !v.ortho).sort((x, y) => rank(x, b) - rank(y, b)).map(v => ({ view: v, still: stills.get(v.id)! }))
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

/** True for a photo (colourful, textured), false for a drawing or plan (mostly white paper). */
export function looksLikePhoto(data: string): Promise<boolean> {
  if (!data.startsWith('data:image')) return Promise.resolve(false)
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64
      const g = c.getContext('2d')!; g.drawImage(img, 0, 0, 64, 64)
      const px = g.getImageData(0, 0, 64, 64).data
      let white = 0, sat = 0
      for (let i = 0; i < px.length; i += 4) { const r = px[i], gg = px[i + 1], bb = px[i + 2], mx = Math.max(r, gg, bb), mn = Math.min(r, gg, bb); if (mn > 215) white++; sat += mx ? (mx - mn) / mx : 0 }
      const n = px.length / 4
      resolve(white / n < 0.45 && sat / n > 0.12)
    }
    img.onerror = () => resolve(false)
    img.src = data
  })
}
