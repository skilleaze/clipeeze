// Direct editing of the model, SketchUp style: pick an object, then move, rotate, resize, copy or delete it.
// Every function returns a new Building (the old one goes to Undo).
import type { Building, Detail, Pt } from './model'
import { levelOf, wallDir, wallLength } from './model'

export type SelKind = 'furniture' | 'detail' | 'opening' | 'wall'
export interface Sel { kind: SelKind; id: string }

const r3 = (v: number) => Math.round(v * 1000) / 1000
const newId = (p: string) => `${p}${Math.random().toString(36).slice(2, 8)}`
const mv = (p: Pt, dx: number, dy: number): Pt => [r3(p[0] + dx), r3(p[1] + dy)]
const rot = (p: Pt, c: Pt, a: number): Pt => { const cs = Math.cos(a), sn = Math.sin(a), x = p[0] - c[0], y = p[1] - c[1]; return [r3(c[0] + x * cs - y * sn), r3(c[1] + x * sn + y * cs)] }

/** A readable name for what is selected, for the edit bar. */
export function selName(b: Building, s: Sel): string {
  if (s.kind === 'furniture') { const f = b.furniture.find(x => x.id === s.id); return f ? cap(f.type) : 'Item' }
  if (s.kind === 'detail') { const d = b.details.find(x => x.id === s.id); return d ? d.name || cap(d.type === 'stair' ? 'staircase' : d.type) : 'Detail' }
  if (s.kind === 'opening') { const o = b.openings.find(x => x.id === s.id); return o ? cap(o.type.replace('-', ' ')) : 'Opening' }
  return 'Wall'
}
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

export function exists(b: Building, s: Sel) {
  return s.kind === 'furniture' ? b.furniture.some(x => x.id === s.id) : s.kind === 'detail' ? b.details.some(x => x.id === s.id) : s.kind === 'opening' ? b.openings.some(x => x.id === s.id) : b.walls.some(x => x.id === s.id)
}

function detailCentre(d: Detail): Pt {
  if (d.at) return d.at
  if (d.a && d.b) return [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2]
  if (d.polygon?.length) return [d.polygon.reduce((s, p) => s + p[0], 0) / d.polygon.length, d.polygon.reduce((s, p) => s + p[1], 0) / d.polygon.length]
  return [0, 0]
}

/** Floor height (absolute) of the level the selection stands on: drags slide on this plane. */
export function selFloor(b: Building, s: Sel): number {
  const lvId = s.kind === 'furniture' ? b.furniture.find(x => x.id === s.id)?.level : s.kind === 'detail' ? b.details.find(x => x.id === s.id)?.level
    : s.kind === 'wall' ? b.walls.find(x => x.id === s.id)?.level : b.walls.find(w => w.id === b.openings.find(o => o.id === s.id)?.wall)?.level
  return lvId ? levelOf(b, lvId).elevation : 0
}

/** Move by dx, dy metres in plan. Doors and windows slide along their wall. */
export function moveSel(b: Building, s: Sel, dx: number, dy: number): Building {
  if (s.kind === 'furniture') return { ...b, furniture: b.furniture.map(f => f.id === s.id ? { ...f, x: r3(f.x + dx), y: r3(f.y + dy) } : f) }
  if (s.kind === 'detail') return { ...b, details: b.details.map(d => d.id !== s.id ? d : { ...d, at: d.at && mv(d.at, dx, dy), a: d.a && mv(d.a, dx, dy), b: d.b && mv(d.b, dx, dy), polygon: d.polygon?.map(p => mv(p, dx, dy)) }) }
  if (s.kind === 'wall') return { ...b, walls: b.walls.map(w => w.id === s.id ? { ...w, a: mv(w.a, dx, dy), b: mv(w.b, dx, dy) } : w) }
  return { ...b, openings: b.openings.map(o => {
    if (o.id !== s.id) return o
    const w = b.walls.find(x => x.id === o.wall); if (!w) return o
    const d = wallDir(w), L = wallLength(w), along = dx * d[0] + dy * d[1]
    return { ...o, at: r3(Math.max(o.width / 2 + 0.05, Math.min(L - o.width / 2 - 0.05, o.at + along))) }
  }) }
}

/** Turn by deg degrees (anticlockwise on the plan) about the object's own centre. */
export function rotateSel(b: Building, s: Sel, deg: number): Building {
  const a = deg * Math.PI / 180
  if (s.kind === 'furniture') return { ...b, furniture: b.furniture.map(f => f.id === s.id ? { ...f, rotation: (((f.rotation ?? 0) + deg) % 360 + 360) % 360 } : f) }
  if (s.kind === 'detail') return { ...b, details: b.details.map(d => {
    if (d.id !== s.id) return d
    const c = detailCentre(d)
    return { ...d, rotation: d.at ? (((d.rotation ?? 0) + deg) % 360 + 360) % 360 : d.rotation, a: d.a && rot(d.a, c, a), b: d.b && rot(d.b, c, a), polygon: d.polygon?.map(p => rot(p, c, a)) }
  }) }
  if (s.kind === 'wall') return { ...b, walls: b.walls.map(w => { if (w.id !== s.id) return w; const c: Pt = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2]; return { ...w, a: rot(w.a, c, a), b: rot(w.b, c, a) } }) }
  // A door: turning it flips which way it swings.
  return { ...b, openings: b.openings.map(o => o.id === s.id ? { ...o, swing: o.swing === 'right' ? 'left' : 'right' } : o) }
}

export interface Size { w?: number; d?: number; h?: number }
/** Current size of the selection in metres (width, depth, height), as the edit bar shows it. */
export function sizeOf(b: Building, s: Sel): Size {
  if (s.kind === 'furniture') { const f = b.furniture.find(x => x.id === s.id); return f ? { w: f.w, d: f.d, h: f.h } : {} }
  if (s.kind === 'detail') { const d = b.details.find(x => x.id === s.id); return d ? { w: d.width, d: d.depth, h: d.height } : {} }
  if (s.kind === 'opening') { const o = b.openings.find(x => x.id === s.id); return o ? { w: o.width, h: o.height } : {} }
  const w = b.walls.find(x => x.id === s.id); return w ? { w: r3(wallLength(w)), d: w.thickness, h: w.height } : {}
}
export function resizeSel(b: Building, s: Sel, z: Size): Building {
  const pos = (v: number | undefined, lo: number, hi: number) => v == null || !Number.isFinite(v) ? undefined : r3(Math.max(lo, Math.min(hi, v)))
  if (s.kind === 'furniture') return { ...b, furniture: b.furniture.map(f => f.id !== s.id ? f : { ...f, w: pos(z.w, 0.05, 30) ?? f.w, d: pos(z.d, 0.05, 30) ?? f.d, h: pos(z.h, 0.02, 10) ?? f.h }) }
  if (s.kind === 'detail') return { ...b, details: b.details.map(d => d.id !== s.id ? d : { ...d, width: pos(z.w, 0.05, 60) ?? d.width, depth: pos(z.d, 0.05, 60) ?? d.depth, height: pos(z.h, 0.02, 40) ?? d.height }) }
  if (s.kind === 'opening') return { ...b, openings: b.openings.map(o => o.id !== s.id ? o : { ...o, width: pos(z.w, 0.3, 12) ?? o.width, height: pos(z.h, 0.3, 6) ?? o.height }) }
  return { ...b, walls: b.walls.map(w => {
    if (w.id !== s.id) return w
    const L = wallLength(w), nl = pos(z.w, 0.2, 200) ?? L, d = wallDir(w)
    return { ...w, b: [r3(w.a[0] + d[0] * nl), r3(w.a[1] + d[1] * nl)] as Pt, thickness: pos(z.d, 0.05, 1) ?? w.thickness, height: pos(z.h, 0.3, 12) ?? w.height }
  }) }
}

export function deleteSel(b: Building, s: Sel): Building {
  if (s.kind === 'furniture') return { ...b, furniture: b.furniture.filter(f => f.id !== s.id) }
  if (s.kind === 'detail') return { ...b, details: b.details.filter(d => d.id !== s.id) }
  if (s.kind === 'opening') return { ...b, openings: b.openings.filter(o => o.id !== s.id) }
  return { ...b, walls: b.walls.filter(w => w.id !== s.id), openings: b.openings.filter(o => o.wall !== s.id) }
}

/** A copy 0.6 m along; returns the new building and the copy's selection. */
export function copySel(b: Building, s: Sel): [Building, Sel] {
  if (s.kind === 'furniture') { const f = b.furniture.find(x => x.id === s.id); if (!f) return [b, s]; const c = { ...f, id: newId('f'), x: r3(f.x + 0.6), y: r3(f.y + 0.6) }; return [{ ...b, furniture: [...b.furniture, c] }, { kind: 'furniture', id: c.id }] }
  if (s.kind === 'detail') { const d = b.details.find(x => x.id === s.id); if (!d) return [b, s]; const c: Detail = { ...d, id: newId('d'), at: d.at && mv(d.at, 0.6, 0.6), a: d.a && mv(d.a, 0.6, 0.6), b: d.b && mv(d.b, 0.6, 0.6), polygon: d.polygon?.map(p => mv(p, 0.6, 0.6)) }; return [{ ...b, details: [...b.details, c] }, { kind: 'detail', id: c.id }] }
  if (s.kind === 'opening') {
    const o = b.openings.find(x => x.id === s.id), w = o && b.walls.find(x => x.id === o.wall); if (!o || !w) return [b, s]
    const L = wallLength(w), at = o.at + o.width + 0.4 <= L - o.width / 2 ? o.at + o.width + 0.4 : o.at - o.width - 0.4
    if (at < o.width / 2) return [b, s]
    const c = { ...o, id: newId('o'), at: r3(at) }; return [{ ...b, openings: [...b.openings, c] }, { kind: 'opening', id: c.id }]
  }
  const w = b.walls.find(x => x.id === s.id); if (!w) return [b, s]
  const d = wallDir(w), off: Pt = [-d[1] * 1, d[0] * 1]
  const c = { ...w, id: newId('w'), a: mv(w.a, off[0], off[1]), b: mv(w.b, off[0], off[1]) }; return [{ ...b, walls: [...b.walls, c] }, { kind: 'wall', id: c.id }]
}
