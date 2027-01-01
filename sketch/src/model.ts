// The building model: the single source of truth for the 2D plan, the 3D view and every export.
// Units are metres. Plan coordinates: x to the east (right), y to the north (up on the drawing).

export type Pt = [number, number]

export interface Level { id: string; name: string; elevation: number; height: number }
export interface Wall {
  id: string; level: string; a: Pt; b: Pt; thickness: number; height?: number
  exterior?: boolean; material?: string
  /** Surface finish from the finish library, e.g. "stone" for a clad wall. */
  finish?: Finish
}
export type OpeningType = 'door' | 'double-door' | 'sliding-door' | 'garage-door' | 'window' | 'opening'
export interface Opening {
  id: string; wall: string; type: OpeningType
  /** Distance along the wall from point a to the centre of the opening. */
  at: number; width: number; height: number; sill: number
  /** Which side of the wall (looking from a to b) the door leaf swings into. */
  swing?: 'left' | 'right'
  /** Which end of the opening the hinge is on: the end nearer a ("start") or b ("end"). */
  hinge?: 'start' | 'end'
  /** Round-arched head (the arch is part of the height). */
  arch?: boolean
  /** Vertical glazing bars and a horizontal bar, for realistic windows. */
  mullions?: number; transom?: boolean
}
export const CEILING_STYLES = ['flat', 'cove', 'tray', 'coffered', 'beams', 'panel', 'dome'] as const
export type CeilingStyle = typeof CEILING_STYLES[number]
/** Designed ceiling: a dropped gypsum border with hidden LED (cove), stepped trays, coffers, beams or a framed feature panel. */
export interface Ceiling {
  style: CeilingStyle
  /** How far the dropped part hangs below the slab (m). */
  drop?: number
  /** Width of the dropped border around the room (m). */
  border?: number
  /** Ceiling paint colour, and the finish/colour of the feature part (coffer beams, beams, inner panel, trims). */
  color?: string; accent?: Finish; accentColor?: string
  /** Hidden LED strips glowing in the coves. */
  led?: boolean
}
export interface Room { id: string; level: string; name: string; polygon: Pt[]; floor?: string; finish?: Finish; wall?: string; ceiling?: Ceiling; skirting?: Finish; skirtingColor?: string }
export interface Furniture { id: string; level: string; type: string; x: number; y: number; w: number; d: number; h?: number; rotation?: number; color?: string; finish?: Finish }
export interface Roof { type: 'flat' | 'gable' | 'hip' | 'none'; pitch: number; overhang: number; ridge?: 'x' | 'y'; material?: string; outline?: Pt[] }
export interface Materials { exteriorWall: string; interiorWall: string; floor: string; roof: string; frame: string; glass: string; door: string; ground: string }
/** Surface finishes the 3D view draws with real texture. Colours tint them. */
export const FINISHES = ['plaster', 'smooth', 'stone', 'stone-clean', 'brick', 'wood', 'walnut', 'granite', 'marble', 'concrete', 'tile', 'charcoal', 'metal', 'gold', 'glass', 'roof-tile', 'metal-roof', 'shingle', 'pavers', 'pavers-dark', 'herringbone', 'gravel', 'grass', 'water', 'deck', 'led', 'oak', 'fabric', 'velvet', 'leather', 'linen', 'rug', 'lacquer'] as const
export type Finish = typeof FINISHES[number]

/** Architectural and site details on top of walls and rooms: what makes the 3D look like the real building. */
export const DETAIL_TYPES = ['stair', 'column', 'band', 'arch', 'gable', 'balcony', 'railing', 'slab', 'pergola', 'steps', 'cladding', 'fence', 'gate', 'paving', 'lawn', 'pool', 'tree', 'palm', 'shrub', 'hedge', 'car', 'light', 'box', 'cylinder'] as const
export type DetailType = typeof DETAIL_TYPES[number]
export interface Detail {
  id: string; type: DetailType; name?: string
  /** Heights (z) count from this level's floor; site details sit on the ground level. */
  level: string
  at?: Pt; a?: Pt; b?: Pt; polygon?: Pt[]
  z?: number; height?: number; width?: number; depth?: number; rise?: number; thickness?: number; radius?: number
  count?: number; rotation?: number
  side?: 'left' | 'right'
  style?: string
  finish?: Finish; color?: string
  /** Gable: radius of the arched recess in its face. */
  arch?: number
  light?: boolean
  /** Car: link to the user's own 3D model file (GLB) in the account storage, shown instead of the built-in car. */
  model?: string
}
/** Only model files kept in this app's own storage are loaded. */
export const isModelUrl = (u: unknown): u is string => typeof u === 'string' && u.length < 400 && /^https:\/\/[a-z0-9.-]+\/storage\/v1\/object\/public\/sketch-media\/[\w./-]+\.glb$/i.test(u) && !u.includes('..')
export interface Finishes { exteriorWall?: Finish; interiorWall?: Finish; roof?: Finish; floor?: Finish; ground?: Finish; frame?: Finish }

export interface Building {
  name: string; client?: string; address?: string; notes?: string[]
  levels: Level[]; walls: Wall[]; openings: Opening[]; rooms: Room[]; furniture: Furniture[]
  roof: Roof; materials: Materials
  details: Detail[]; finishes: Finishes
}

export const DEFAULT_MATERIALS: Materials = {
  exteriorWall: '#ece7df', interiorWall: '#f6f4f0', floor: '#c9a27c', roof: '#4a4f57',
  frame: '#2b2f36', glass: '#9fc4d8', door: '#8a5a3b', ground: '#8fae6b',
}

const num = (v: unknown, d: number, lo = -1e4, hi = 1e4) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d }
const str = (v: unknown, d = '') => typeof v === 'string' ? v.slice(0, 120) : d
const color = (v: unknown, d: string) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d
const pt = (v: unknown): Pt | null => Array.isArray(v) && v.length >= 2 && v.every(n => Number.isFinite(Number(n))) ? [round(num(v[0], 0)), round(num(v[1], 0))] : null
export const round = (n: number, p = 1000) => Math.round(n * p) / p

const OPENING_TYPES: OpeningType[] = ['door', 'double-door', 'sliding-door', 'garage-door', 'window', 'opening']

/** Makes any model (from Claude or a saved file) safe and complete. */
export function normalize(input: unknown): Building {
  const m = (input && typeof input === 'object' ? input : {}) as Record<string, any>
  const ids = new Set<string>()
  const uid = (v: unknown, prefix: string) => {
    let id = typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : ''
    if (!id || ids.has(id)) { let i = ids.size + 1; while (ids.has(`${prefix}${i}`)) i++; id = `${prefix}${i}` }
    ids.add(id); return id
  }
  let levels: Level[] = (Array.isArray(m.levels) ? m.levels : []).slice(0, 8).map((l: any, i: number) => ({
    id: uid(l?.id, 'L'), name: str(l?.name, i === 0 ? 'Ground Floor' : `Level ${i + 1}`),
    elevation: num(l?.elevation, i * 3.2, -10, 100), height: num(l?.height, 3, 2.2, 10),
  }))
  if (!levels.length) levels = [{ id: uid('L1', 'L'), name: 'Ground Floor', elevation: 0, height: 3 }]
  const levelIds = new Set(levels.map(l => l.id))
  const lvl = (v: unknown) => typeof v === 'string' && levelIds.has(v) ? v : levels[0].id

  const walls: Wall[] = []
  for (const w of (Array.isArray(m.walls) ? m.walls : []).slice(0, 2000)) {
    const a = pt(w?.a), b = pt(w?.b)
    if (!a || !b || Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.05) continue
    walls.push({
      id: uid(w?.id, 'W'), level: lvl(w?.level), a, b, thickness: round(num(w?.thickness, 0.15, 0.05, 1.5)),
      height: w?.height == null ? undefined : num(w.height, 3, 0.3, 12), exterior: !!w?.exterior,
      material: w?.material ? color(w.material, '') || undefined : undefined,
      finish: finish(w?.finish),
    })
  }
  const wallById = new Map(walls.map(w => [w.id, w]))
  const openings: Opening[] = []
  for (const o of (Array.isArray(m.openings) ? m.openings : []).slice(0, 2000)) {
    const w = wallById.get(o?.wall); if (!w) continue
    const len = wallLength(w)
    const type: OpeningType = OPENING_TYPES.includes(o?.type) ? o.type : 'door'
    const isWin = type === 'window'
    const width = num(o?.width, isWin ? 1.2 : 0.9, 0.3, Math.max(0.3, len - 0.1))
    const height = num(o?.height, isWin ? 1.3 : 2.1, 0.3, 6)
    const sill = isWin ? num(o?.sill, 0.9, 0, 5) : 0
    const at = num(o?.at, len / 2, width / 2, Math.max(width / 2, len - width / 2))
    openings.push({
      id: uid(o?.id, 'O'), wall: w.id, type, at: round(at), width: round(width), height: round(height), sill: round(sill),
      swing: o?.swing === 'right' ? 'right' : 'left', hinge: o?.hinge === 'end' ? 'end' : 'start',
      arch: o?.arch ? true : undefined, mullions: o?.mullions ? Math.round(num(o.mullions, 0, 0, 8)) || undefined : undefined, transom: o?.transom ? true : undefined,
    })
  }
  const rooms: Room[] = []
  for (const r of (Array.isArray(m.rooms) ? m.rooms : []).slice(0, 300)) {
    const poly = (Array.isArray(r?.polygon) ? r.polygon : []).map(pt).filter(Boolean) as Pt[]
    if (poly.length < 3) continue
    const room: Room = { id: uid(r?.id, 'R'), level: lvl(r?.level), name: str(r?.name, 'Room'), polygon: poly, floor: r?.floor ? color(r.floor, '') || undefined : undefined, finish: finish(r?.finish), wall: r?.wall ? color(r.wall, '') || undefined : undefined }
    const c = typeof r?.ceiling === 'string' ? { style: r.ceiling } : r?.ceiling
    if (c && CEILING_STYLES.includes(c.style)) {
      const ce: Ceiling = { style: c.style }
      if (c.drop != null) ce.drop = round(num(c.drop, 0.3, 0.05, 1.2))
      if (c.border != null) ce.border = round(num(c.border, 0.6, 0.2, 3))
      if (c.color) { const v = color(c.color, ''); if (v) ce.color = v }
      const af = finish(c.accent); if (af) ce.accent = af
      if (c.accentColor) { const v = color(c.accentColor, ''); if (v) ce.accentColor = v }
      if (c.led != null) ce.led = !!c.led
      room.ceiling = ce
    }
    const sk = finish(r?.skirting); if (sk) room.skirting = sk
    if (r?.skirtingColor) { const v = color(r.skirtingColor, ''); if (v) room.skirtingColor = v }
    rooms.push(room)
  }
  const furniture: Furniture[] = []
  for (const f of (Array.isArray(m.furniture) ? m.furniture : []).slice(0, 1000)) {
    furniture.push({
      id: uid(f?.id, 'F'), level: lvl(f?.level), type: str(f?.type, 'box').toLowerCase(),
      x: round(num(f?.x, 0)), y: round(num(f?.y, 0)), w: round(num(f?.w, 1, 0.1, 30)), d: round(num(f?.d, 1, 0.1, 30)),
      h: f?.h == null ? undefined : round(num(f.h, 0.8, 0.02, 10)), rotation: round(num(f?.rotation, 0, -360, 360)),
      color: f?.color ? color(f.color, '') || undefined : undefined, finish: finish(f?.finish),
    })
  }
  const details: Detail[] = []
  for (const d of (Array.isArray(m.details) ? m.details : []).slice(0, 1500)) {
    const type = DETAIL_TYPES.includes(d?.type) ? d.type as DetailType : null
    if (!type) continue
    const poly = (Array.isArray(d?.polygon) ? d.polygon : []).map(pt).filter(Boolean) as Pt[]
    const o: Detail = { id: uid(d?.id, 'D'), type, level: lvl(d?.level) }
    if (d?.name) o.name = str(d.name)
    const at = pt(d?.at), a = pt(d?.a), b = pt(d?.b)
    if (at) o.at = at
    if (a && b) { o.a = a; o.b = b }
    if (poly.length >= 3) o.polygon = poly.slice(0, 200)
    for (const k of ['z', 'height', 'width', 'depth', 'rise', 'thickness', 'radius', 'rotation', 'arch'] as const) if (d?.[k] != null && Number.isFinite(Number(d[k]))) o[k] = round(num(d[k], 0, k === 'rotation' ? -360 : k === 'z' ? -20 : 0, k === 'rotation' ? 360 : 200))
    if (d?.count != null) o.count = Math.round(num(d.count, 1, 1, 200))
    if (d?.side === 'left' || d?.side === 'right') o.side = d.side
    if (d?.style) o.style = str(d.style).toLowerCase().slice(0, 30)
    const f = finish(d?.finish); if (f) o.finish = f
    const c = d?.color ? color(d.color, '') : ''; if (c) o.color = c
    if (d?.light) o.light = true
    if (type === 'car' && isModelUrl(d?.model)) o.model = d.model
    // Drop details that lack the geometry their kind needs.
    const needs = { point: ['column', 'tree', 'palm', 'shrub', 'car', 'light', 'cylinder'], line: ['stair', 'band', 'arch', 'gable', 'railing', 'steps', 'cladding', 'fence', 'gate', 'hedge'], area: ['slab', 'pergola', 'paving', 'lawn', 'pool'] }
    if (needs.point.includes(type) && !o.at) continue
    if (needs.line.includes(type) && !o.a) continue
    if (needs.area.includes(type) && !o.polygon) continue
    if ((type === 'balcony' || type === 'box') && !o.polygon && !o.a && !o.at) continue
    details.push(o)
  }
  upgradeLegacyStairs(levels, furniture, details, uid)
  const fin = m.finishes || {}
  const finishes: Finishes = {}
  for (const k of ['exteriorWall', 'interiorWall', 'roof', 'floor', 'ground', 'frame'] as const) { const f = finish(fin[k]); if (f) finishes[k] = f }
  const r = m.roof || {}
  const roofType = ['flat', 'gable', 'hip', 'none'].includes(r.type) ? r.type : 'flat'
  const outline = (Array.isArray(r.outline) ? r.outline : []).map(pt).filter(Boolean) as Pt[]
  const mats = m.materials || {}
  return {
    name: str(m.name, 'Untitled project'), client: str(m.client) || undefined, address: str(m.address) || undefined,
    notes: (Array.isArray(m.notes) ? m.notes : []).filter((n: unknown) => typeof n === 'string').slice(0, 20).map((n: string) => n.slice(0, 300)),
    levels, walls, openings, rooms, furniture,
    roof: { type: roofType, pitch: num(r.pitch, roofType === 'flat' ? 0 : 30, 0, 60), overhang: num(r.overhang, roofType === 'flat' ? 0.3 : 0.6, 0, 3), ridge: r.ridge === 'y' ? 'y' : r.ridge === 'x' ? 'x' : undefined, material: r.material ? color(r.material, '') || undefined : undefined, outline: outline.length >= 3 ? outline : undefined },
    materials: Object.fromEntries(Object.entries(DEFAULT_MATERIALS).map(([k, d]) => [k, color(mats[k], d)])) as unknown as Materials,
    details, finishes,
  }
}
/**
 * Older projects drew an indoor staircase as a pile of solid "step" boxes (each one taller than the last).
 * Turn such a pile into one proper stair detail, so it gets real treads, a landing, a railing and a
 * hole in the floor above, and drop the leftover "stairs" box that marked the opening upstairs.
 */
function upgradeLegacyStairs(levels: Level[], furniture: Furniture[], details: Detail[], uid: (v: unknown, p: string) => string) {
  const drop = new Set<Furniture>()
  for (const lv of levels) {
    if (details.some(d => d.type === 'stair' && d.level === lv.id)) continue
    const pile = furniture.filter(f => f.level === lv.id && /^steps?$/.test(f.type) && f.h != null).sort((p, q) => q.h! - p.h!)
    if (!pile.length || pile[0].h! < 1.4) continue
    // Follow the run down from the tallest step, keeping only steps next to the previous one
    // (entrance steps elsewhere on the plot stay as they are).
    const steps: Furniture[] = [pile[0]]
    for (const s of pile.slice(1)) { const p = steps[steps.length - 1]; if (Math.hypot(s.x - p.x, s.y - p.y) < 1.6) steps.push(s) }
    steps.reverse()
    if (steps.length < 6) continue
    // Split the pile into flights wherever the walking direction turns.
    const flights: Furniture[][] = [[steps[0]]]
    let dir: Pt | null = null
    for (let i = 1; i < steps.length; i++) {
      const p = steps[i - 1], q = steps[i]
      const dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy)
      if (l < 0.05 || l > 2.5) { flights[flights.length - 1].push(q); continue }
      const nd: Pt = [dx / l, dy / l]
      if (dir && nd[0] * dir[0] + nd[1] * dir[1] < 0.7) flights.push([q])
      else flights[flights.length - 1].push(q)
      dir = nd
    }
    for (let i = flights.length - 2; i > 0; i--) if (flights[i].length < 2) { flights[i + 1].unshift(...flights[i]); flights.splice(i, 1) }
    const f1 = flights[0]
    if (f1.length < 2) continue
    const s0 = f1[0], s1 = f1[f1.length - 1]
    const l = Math.hypot(s1.x - s0.x, s1.y - s0.y) || 1
    const u: Pt = [(s1.x - s0.x) / l, (s1.y - s0.y) / l]
    const tread = Math.min(0.32, Math.max(0.25, s0.d))
    const width = Math.min(2, Math.max(0.9, Math.max(...f1.map(s => s.w))))
    const a: Pt = [round(s0.x - u[0] * s0.d / 2), round(s0.y - u[1] * s0.d / 2)]
    let shape = 'straight', side: 'left' | 'right' | undefined
    const last = flights[flights.length - 1]
    if (flights.length > 1 && last.length) {
      const c = last.reduce((acc, s) => [acc[0] + s.x / last.length, acc[1] + s.y / last.length] as Pt, [0, 0] as Pt)
      const off: Pt = [c[0] - s0.x, c[1] - s0.y]
      side = u[0] * off[1] - u[1] * off[0] > 0 ? 'left' : 'right'
      let ld: Pt = u
      if (last.length >= 2) { const m2 = Math.hypot(last[last.length - 1].x - last[0].x, last[last.length - 1].y - last[0].y) || 1; ld = [(last[last.length - 1].x - last[0].x) / m2, (last[last.length - 1].y - last[0].y) / m2] }
      shape = ld[0] * u[0] + ld[1] * u[1] < -0.5 ? 'u' : 'l'
    }
    details.push({ id: uid('d_stair_' + lv.id, 'D'), type: 'stair', level: lv.id, a, b: [round(a[0] + u[0]), round(a[1] + u[1])], width: round(width), depth: round(tread), style: `${shape} metal`, side, finish: 'marble' })
    for (const s of steps) drop.add(s)
    // The floor above now gets a real opening, so the old "stairs" marker there goes too.
    const above = [...levels].sort((x, y) => x.elevation - y.elevation).find(o => o.elevation > lv.elevation + 0.5)
    if (above) for (const f of furniture) if (f.level === above.id && /stair/.test(f.type) && Math.hypot(f.x - s0.x, f.y - s0.y) < 5) drop.add(f)
  }
  if (drop.size) { const keep = furniture.filter(f => !drop.has(f)); furniture.length = 0; furniture.push(...keep) }
}
const finish = (v: unknown): Finish | undefined => typeof v === 'string' && (FINISHES as readonly string[]).includes(v.toLowerCase()) ? v.toLowerCase() as Finish : undefined

// ---- geometry ----
export const wallLength = (w: Wall) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])
export const wallDir = (w: Wall): Pt => { const l = wallLength(w) || 1; return [(w.b[0] - w.a[0]) / l, (w.b[1] - w.a[1]) / l] }
/** Unit normal pointing to the left of a→b. */
export const wallNormal = (w: Wall): Pt => { const [dx, dy] = wallDir(w); return [-dy, dx] }
export const levelOf = (b: Building, id: string) => b.levels.find(l => l.id === id) || b.levels[0]
export const wallHeight = (b: Building, w: Wall) => w.height ?? levelOf(b, w.level).height

export function polygonArea(p: Pt[]) {
  let s = 0
  for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; s += x1 * y2 - x2 * y1 }
  return s / 2
}
export function centroid(p: Pt[]): Pt {
  const a = polygonArea(p)
  if (Math.abs(a) < 1e-9) return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length]
  let cx = 0, cy = 0
  for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; const f = x1 * y2 - x2 * y1; cx += (x1 + x2) * f; cy += (y1 + y2) * f }
  return [cx / (6 * a), cy / (6 * a)]
}
export function pointInPolygon([x, y]: Pt, p: Pt[]) {
  let inside = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** A point inside the polygon that is good for a label (centroid, or the best interior sample). */
export function labelPoint(p: Pt[]): Pt {
  const c = centroid(p)
  if (pointInPolygon(c, p)) return c
  const xs = p.map(q => q[0]), ys = p.map(q => q[1])
  let best: Pt = c, bestD = -1
  for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) {
    const q: Pt = [Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * i / 12, Math.min(...ys) + (Math.max(...ys) - Math.min(...ys)) * j / 12]
    if (!pointInPolygon(q, p)) continue
    const d = Math.min(...p.map((a, k) => segDist(q, a, p[(k + 1) % p.length])))
    if (d > bestD) { bestD = d; best = q }
  }
  return best
}
export function segDist(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}
const near = (a: Pt, b: Pt, e = 0.02) => Math.abs(a[0] - b[0]) < e && Math.abs(a[1] - b[1]) < e

/** True when another wall on the same level touches this point (end or middle). */
export function isJoined(b: Building, w: Wall, p: Pt) {
  return b.walls.some(o => o !== w && o.level === w.level && (near(o.a, p) || near(o.b, p) || segDist(p, o.a, o.b) < o.thickness / 2 + 0.01))
}

/** Net (inside-face) polygon of a room: each edge moves inward by half the thickness of the wall it runs along. */
export function netPolygon(b: Building, room: Room): Pt[] {
  const p = polygonArea(room.polygon) < 0 ? [...room.polygon].reverse() : room.polygon // counter-clockwise
  const walls = b.walls.filter(w => w.level === room.level)
  const n = p.length
  const lines: { p: Pt; d: Pt }[] = []
  for (let i = 0; i < n; i++) {
    const a = p[i], c = p[(i + 1) % n]
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1
    const d: Pt = [(c[0] - a[0]) / len, (c[1] - a[1]) / len]
    const inward: Pt = [-d[1], d[0]] // left of a CCW edge is inside
    const mid: Pt = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2]
    let t = 0
    for (const w of walls) {
      const wd = wallDir(w)
      if (Math.abs(wd[0] * d[1] - wd[1] * d[0]) > 0.05) continue
      if (segDist(mid, w.a, w.b) < 0.05) { t = Math.max(t, w.thickness / 2) }
    }
    lines.push({ p: [a[0] + inward[0] * t, a[1] + inward[1] * t], d })
  }
  const out: Pt[] = []
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i + n - 1) % n], l2 = lines[i]
    const den = l1.d[0] * l2.d[1] - l1.d[1] * l2.d[0]
    if (Math.abs(den) < 1e-6) { out.push(l2.p); continue }
    const s = ((l2.p[0] - l1.p[0]) * l2.d[1] - (l2.p[1] - l1.p[1]) * l2.d[0]) / den
    out.push([l1.p[0] + l1.d[0] * s, l1.p[1] + l1.d[1] * s])
  }
  return out
}

/** Moves every edge of a counter-clockwise polygon inward by d. Returns null if the polygon is too small for that. */
export function insetPolygon(p: Pt[], d: number): Pt[] | null {
  const poly = polygonArea(p) < 0 ? [...p].reverse() : p, n = poly.length
  if (n < 3) return null
  const lines = poly.map((a, i) => {
    const c = poly[(i + 1) % n], len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1
    const dir: Pt = [(c[0] - a[0]) / len, (c[1] - a[1]) / len]
    return { p: [a[0] - dir[1] * d, a[1] + dir[0] * d] as Pt, d: dir }
  })
  const out: Pt[] = []
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i + n - 1) % n], l2 = lines[i]
    const den = l1.d[0] * l2.d[1] - l1.d[1] * l2.d[0]
    if (Math.abs(den) < 1e-6) { out.push(l2.p); continue }
    const s = ((l2.p[0] - l1.p[0]) * l2.d[1] - (l2.p[1] - l1.p[1]) * l2.d[0]) / den
    out.push([l1.p[0] + l1.d[0] * s, l1.p[1] + l1.d[1] * s])
  }
  // Reject flipped or collapsed results: every inset point must lie inside the original, and the edges keep their direction.
  const a0 = polygonArea(poly), a1 = polygonArea(out)
  if (a1 <= 0.25 || a1 >= a0) return null
  for (let i = 0; i < n; i++) {
    const a = out[i], c = out[(i + 1) % n], e: Pt = [c[0] - a[0], c[1] - a[1]]
    if (e[0] * lines[i].d[0] + e[1] * lines[i].d[1] < 0.05) return null
  }
  return out
}

export function bounds(pts: Pt[]) {
  if (!pts.length) return { minX: 0, minY: 0, maxX: 10, maxY: 10 }
  return { minX: Math.min(...pts.map(p => p[0])), minY: Math.min(...pts.map(p => p[1])), maxX: Math.max(...pts.map(p => p[0])), maxY: Math.max(...pts.map(p => p[1])) }
}
export function wallCorners(w: Wall): Pt[] {
  const [nx, ny] = wallNormal(w), t = w.thickness / 2
  return [[w.a[0] + nx * t, w.a[1] + ny * t], [w.b[0] + nx * t, w.b[1] + ny * t], [w.b[0] - nx * t, w.b[1] - ny * t], [w.a[0] - nx * t, w.a[1] - ny * t]]
}
export function buildingBounds(b: Building, level?: string) {
  const walls = b.walls.filter(w => !level || w.level === level)
  return bounds(walls.flatMap(wallCorners))
}

/** Change a wall's length by moving its b end, dragging every wall joined at that end along with it. */
export function setWallLength(b: Building, wallId: string, length: number): Building {
  const w = b.walls.find(x => x.id === wallId); if (!w || length < 0.2) return b
  const d = wallDir(w)
  const nb: Pt = [round(w.a[0] + d[0] * length), round(w.a[1] + d[1] * length)]
  const dx = nb[0] - w.b[0], dy = nb[1] - w.b[1]
  const old = w.b
  // Everything on the far side of the moved end shifts with it, so rooms and parallel walls stay square.
  const axis = Math.abs(d[0]) > Math.abs(d[1]) ? 0 : 1
  const cut = old[axis], dir = Math.sign(axis === 0 ? d[0] : d[1]) || 1
  const beyond = (p: Pt) => (p[axis] - cut) * dir > -0.01
  const axisAligned = Math.abs(d[0]) < 0.001 || Math.abs(d[1]) < 0.001
  const move = (p: Pt): Pt => [round(p[0] + dx), round(p[1] + dy)]
  const shift = (p: Pt): Pt => axisAligned ? (beyond(p) ? move(p) : p) : (near(p, old) ? move(p) : p)
  const walls = b.walls.map(x => x.level !== w.level ? x : x.id === w.id ? { ...x, b: nb } : { ...x, a: shift(x.a), b: shift(x.b) })
  const rooms = b.rooms.map(r => r.level !== w.level ? r : { ...r, polygon: r.polygon.map(shift) })
  const furniture = axisAligned ? b.furniture.map(f => f.level !== w.level ? f : beyond([f.x, f.y]) ? { ...f, x: round(f.x + dx), y: round(f.y + dy) } : f) : b.furniture
  const roof = b.roof.outline ? { ...b.roof, outline: b.roof.outline.map(shift) } : b.roof
  // Keep openings at the same distance from each wall's start.
  return clampOpenings({ ...b, walls, rooms, furniture, roof })
}
export function clampOpenings(b: Building): Building {
  const byId = new Map(b.walls.map(w => [w.id, w]))
  return { ...b, openings: b.openings.filter(o => byId.has(o.wall)).map(o => {
    const len = wallLength(byId.get(o.wall)!)
    const width = Math.min(o.width, Math.max(0.3, len - 0.1))
    return { ...o, width, at: round(Math.min(Math.max(o.at, width / 2), len - width / 2)) }
  }) }
}

export const fmt = (m: number) => m.toFixed(2)
export const area = (m2: number) => `${m2.toFixed(1)} m²`
