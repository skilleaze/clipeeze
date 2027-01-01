// Colour schedule: every colour used in the design, its code, its material and exactly where it is used.
import type { Building, Detail, Finish, Pt } from './model'
import { buildingBounds, levelOf, pointInPolygon } from './model'
import { finishTint } from './finishes'

export interface ColourUse { hex: string; rgb: string; finishes: string[]; places: { area: string; items: string[] }[]; uses: number; outside: boolean }

const FINISH_NAME: Partial<Record<Finish, string>> = { smooth: 'smooth paint', plaster: 'plaster', 'stone-clean': 'dressed stone', 'metal-roof': 'metal roofing', lacquer: 'lacquer', herringbone: 'herringbone pavers', led: 'LED light', charcoal: 'charcoal metal' }
const DETAIL_NAME: Record<string, string> = { stair: 'staircase', column: 'columns', band: 'bands and fascia', arch: 'arches', gable: 'gable', balcony: 'balcony', railing: 'railings', slab: 'canopy / slab', pergola: 'pergola', steps: 'steps', cladding: 'wall cladding', fence: 'boundary and garden walls', gate: 'gate', paving: 'paving', lawn: 'lawn', pool: 'pool', tree: 'trees', palm: 'palms', shrub: 'shrubs', hedge: 'hedges', car: 'car', box: 'trims and boxes', cylinder: 'pots and round parts' }
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const norm = (c?: string) => { const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((c ?? '').trim()); if (!m) return null; const h = m[1].length === 3 ? [...m[1]].map(x => x + x).join('') : m[1]; return ('#' + h).toUpperCase() }
export const rgbOf = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))

export function colourSchedule(b: Building): ColourUse[] {
  const all = new Map<string, { fin: Set<string>; places: Map<string, Set<string>>; uses: number }>()
  const use = (c: string | undefined, fin: Finish | undefined, area: string, item: string) => {
    const hex = norm(c ?? (fin ? finishTint(fin) : undefined)); if (!hex) return
    const e = all.get(hex) ?? { fin: new Set<string>(), places: new Map<string, Set<string>>(), uses: 0 }; all.set(hex, e)
    if (fin) e.fin.add(FINISH_NAME[fin] ?? fin)
    const p = e.places.get(area) ?? new Set<string>(); e.places.set(area, p); p.add(cap(item)); e.uses++
  }
  const several = b.levels.length > 1, areaOf = (level: string, name: string) => several ? `${levelOf(b, level).name}: ${name}` : name
  const roomAt = (p: Pt, level: string) => b.rooms.find(r => r.level === level && pointInPolygon(p, r.polygon))
  const OUT = 'Outside', M = b.materials, F = b.finishes
  use(M.exteriorWall, F.exteriorWall, OUT, 'outside walls')
  if (b.roof.type !== 'none') use(b.roof.material ?? M.roof, F.roof, OUT, 'main roof')
  use(M.frame, F.frame, OUT, 'window and door frames'); use(M.door, undefined, OUT, 'doors')
  for (const w of b.walls) if (w.material || w.finish) use(w.material, w.finish, w.exterior ? OUT : `${levelOf(b, w.level).name}: walls`, w.exterior ? 'outside walls' : 'inside walls')
  for (const r of b.rooms) {
    const area = areaOf(r.level, r.name)
    use(r.floor ?? M.floor, r.finish ?? F.floor, area, 'floor'); use(r.wall ?? M.interiorWall, F.interiorWall, area, 'walls')
    if (r.ceiling) { use(r.ceiling.color ?? '#fbfaf7', undefined, area, 'ceiling'); if (r.ceiling.accent) use(r.ceiling.accentColor, r.ceiling.accent, area, 'ceiling feature') }
    if (r.skirting) use(r.skirtingColor, r.skirting, area, 'skirting')
  }
  for (const f of b.furniture) {
    if (!f.color && !f.finish) continue
    const r = roomAt([f.x, f.y], f.level); use(f.color, f.finish, r ? areaOf(f.level, r.name) : OUT, f.type === 'art' ? 'framed art' : f.type)
  }
  const bb = buildingBounds(b)
  const spot = (d: Detail): Pt | null => {
    if (d.a && d.b) {
      const m: Pt = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2], L = Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) || 1
      // Something fixed to a wall belongs to the room on the side it faces.
      const s = d.side === 'left' ? 1 : d.side === 'right' ? -1 : 0; return [m[0] - (d.b[1] - d.a[1]) / L * 0.35 * s, m[1] + (d.b[0] - d.a[0]) / L * 0.35 * s]
    }
    if (d.at) return d.at
    return d.polygon ? [d.polygon.reduce((t, p) => t + p[0], 0) / d.polygon.length, d.polygon.reduce((t, p) => t + p[1], 0) / d.polygon.length] : null
  }
  const site = new Set(['paving', 'lawn', 'pool', 'hedge', 'car', 'fence', 'gate', 'pergola', 'gable', 'steps', 'band', 'tree', 'palm', 'shrub'])
  for (const d of b.details) {
    if (!d.color && !d.finish) continue
    const p = spot(d), inBox = !!p && p[0] > bb.minX && p[0] < bb.maxX && p[1] > bb.minY && p[1] < bb.maxY
    const r = p && inBox && !site.has(d.type) ? roomAt(p, d.level) : undefined
    use(d.color, d.finish, r ? areaOf(d.level, r.name) : OUT, d.name && !/^(detail|box)\b/i.test(d.name) ? d.name : d.type === 'cladding' && /slab/.test(d.style ?? '') ? 'stone slab walls' : d.type === 'cladding' && /flut|slat|panel/.test(d.style ?? '') ? 'wall panelling' : DETAIL_NAME[d.type] ?? d.type)
  }
  return [...all].map(([hex, e]) => ({
    hex, rgb: rgbOf(hex).join(', '), finishes: [...e.fin], uses: e.uses, outside: e.places.has(OUT),
    places: [...e.places].map(([area, items]) => ({ area, items: [...items] })).sort((x, y) => Number(y.area === OUT) - Number(x.area === OUT)),
  })).sort((x, y) => y.uses - x.uses)
}

export function coloursCsv(b: Building) {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`
  return '\ufeff' + ['Colour code,RGB,Material,Area,Used for', ...colourSchedule(b).flatMap(c => c.places.map(p => [c.hex, c.rgb, c.finishes.join(' / '), p.area, p.items.join(', ')].map(q).join(',')))].join('\r\n')
}
