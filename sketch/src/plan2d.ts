// Turns the building model into drawing primitives for one level (model space, metres).
// The same primitives are rendered to SVG (screen, PDF) and DXF (AutoCAD).
import type { Building, Opening, Pt, Wall } from './model'
import { stairPlan, treadQuad } from './stairs'
import { area, bounds, fmt, isJoined, labelPoint, netPolygon, pointInPolygon, polygonArea, segDist, wallCorners, wallDir, wallLength, wallNormal } from './model'

export type Layer = 'WALLS-EXT' | 'WALLS-INT' | 'DOORS' | 'WINDOWS' | 'ROOMS' | 'FURNITURE' | 'TEXT' | 'DIMS' | 'DETAILS' | 'SITE'
export type Prim =
  | { k: 'poly'; pts: Pt[]; layer: Layer; fill?: string; stroke?: string; w?: number; ref?: string; closed?: boolean; dash?: boolean }
  | { k: 'line'; a: Pt; b: Pt; layer: Layer; w?: number; dash?: boolean; stroke?: string }
  | { k: 'arc'; c: Pt; r: number; a0: number; a1: number; layer: Layer; w?: number }
  | { k: 'text'; p: Pt; text: string; size: number; layer: Layer; weight?: number; rot?: number; anchor?: 'start' | 'middle' | 'end'; color?: string }
  | { k: 'dim'; a: Pt; b: Pt; off: Pt; text: string; layer: 'DIMS' }

const add = (p: Pt, q: Pt, s = 1): Pt => [p[0] + q[0] * s, p[1] + q[1] * s]
const round3 = (n: number) => Math.round(n * 1000) / 1000
const deg = (v: Pt) => Math.atan2(v[1], v[0]) * 180 / Math.PI

export const ROOM_TINTS = ['#eef2fa', '#eef5f2', '#f2f0f8', '#f6f3ee', '#ecf4f8', '#f6f1f3']

/** Gaps in a wall, sorted by position along it: [start, end] in metres from a. */
export function gaps(b: Building, w: Wall) {
  return b.openings.filter(o => o.wall === w.id).map(o => ({ o, s: o.at - o.width / 2, e: o.at + o.width / 2 })).sort((x, y) => x.s - y.s)
}

/** The side of an exterior wall that faces outdoors: +1 = left normal, -1 = right normal. */
export function outsideSign(b: Building, w: Wall) {
  const rooms = b.rooms.filter(r => r.level === w.level)
  const n = wallNormal(w), mid: Pt = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2], off = w.thickness / 2 + 0.25
  const inL = rooms.some(r => pointInPolygon(add(mid, n, off), r.polygon))
  const inR = rooms.some(r => pointInPolygon(add(mid, n, -off), r.polygon))
  if (inL !== inR) return inL ? -1 : 1
  const bb = bounds(b.walls.filter(x => x.level === w.level).flatMap(x => [x.a, x.b]))
  const c: Pt = [(bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2]
  return (c[0] - mid[0]) * n[0] + (c[1] - mid[1]) * n[1] > 0 ? -1 : 1
}

export function planPrims(b: Building, levelId: string, opts: { furniture?: boolean; dims?: boolean; tints?: boolean; textScale?: number } = {}) {
  const ts = opts.textScale ?? 0.1 // metres of text per paper millimetre (1:100 → 0.1)
  const prims: Prim[] = []
  const walls = b.walls.filter(w => w.level === levelId)
  const rooms = b.rooms.filter(r => r.level === levelId)

  // Rooms: soft fill under everything else.
  rooms.forEach((r, i) => prims.push({ k: 'poly', pts: netPolygon(b, r), layer: 'ROOMS', fill: opts.tints === false ? 'none' : ROOM_TINTS[i % ROOM_TINTS.length], ref: r.id }))

  // Site and architectural details: what is cut or seen from above on this level.
  prims.push(...detailPrims(b, levelId, ts))

  // Furniture symbols.
  if (opts.furniture !== false) for (const f of b.furniture.filter(f => f.level === levelId)) prims.push(...furnitureSymbol(f.type, f.x, f.y, f.w, f.d, f.rotation || 0))

  // Walls, cut at openings. Joined ends are extended by half a thickness so corners close.
  for (const w of walls) {
    const len = wallLength(w), d = wallDir(w), n = wallNormal(w), t = w.thickness / 2
    const ext0 = isJoined(b, w, w.a) ? t : 0, ext1 = isJoined(b, w, w.b) ? t : 0
    const g = gaps(b, w)
    const cuts: [number, number][] = []
    let s = -ext0
    for (const { s: gs, e: ge } of g) { if (gs > s + 0.001) cuts.push([s, gs]); s = Math.max(s, ge) }
    if (len + ext1 > s + 0.001) cuts.push([s, len + ext1])
    for (const [s0, s1] of cuts) {
      const p0 = add(w.a, d, s0), p1 = add(w.a, d, s1)
      prims.push({ k: 'poly', pts: [add(p0, n, t), add(p1, n, t), add(p1, n, -t), add(p0, n, -t)], layer: w.exterior ? 'WALLS-EXT' : 'WALLS-INT', fill: w.exterior ? '#2a2e35' : '#596069', ref: w.id })
    }
    for (const { o } of g) prims.push(...openingSymbol(w, o))
  }

  // Room labels: name, net area and inside dimensions.
  for (const r of rooms) {
    const net = netPolygon(b, r), c = labelPoint(net), bb = bounds(net)
    const small = Math.min(bb.maxX - bb.minX, bb.maxY - bb.minY) < 2.2
    const k = small ? 0.8 : 1
    prims.push({ k: 'text', p: [c[0], c[1] + 0.3 * ts * 10 * k], text: r.name.toUpperCase(), size: 2.6 * ts * k, weight: 700, layer: 'TEXT', anchor: 'middle', color: '#1d2027' })
    prims.push({ k: 'text', p: [c[0], c[1] - 0.12 * ts * 10 * k], text: area(Math.abs(polygonArea(net))), size: 2.1 * ts * k, layer: 'TEXT', anchor: 'middle', color: '#4a505a' })
    prims.push({ k: 'text', p: [c[0], c[1] - 0.5 * ts * 10 * k], text: `${fmt(bb.maxX - bb.minX)} × ${fmt(bb.maxY - bb.minY)}`, size: 1.9 * ts * k, layer: 'TEXT', anchor: 'middle', color: '#7a808a' })
  }

  if (opts.dims !== false && walls.length) prims.push(...dimensions(b, walls, ts))
  return prims
}

function openingSymbol(w: Wall, o: Opening): Prim[] {
  const out: Prim[] = []
  const d = wallDir(w), n = wallNormal(w), t = w.thickness / 2
  const s = o.at - o.width / 2, e = o.at + o.width / 2
  const P = (along: number, across = 0) => add(add(w.a, d, along), n, across)
  const swing = o.swing === 'right' ? -1 : 1
  if (o.type === 'window') {
    for (const off of [t, -t]) out.push({ k: 'line', a: P(s, off), b: P(e, off), layer: 'WINDOWS', w: 0.18 })
    for (const off of [0.035, -0.035]) out.push({ k: 'line', a: P(s, off), b: P(e, off), layer: 'WINDOWS', w: 0.13, stroke: '#2f7fb0' })
    out.push({ k: 'line', a: P(s, t), b: P(s, -t), layer: 'WINDOWS', w: 0.18 }, { k: 'line', a: P(e, t), b: P(e, -t), layer: 'WINDOWS', w: 0.18 })
    return out
  }
  if (o.type === 'opening') {
    for (const off of [t, -t]) out.push({ k: 'line', a: P(s, off), b: P(e, off), layer: 'DOORS', w: 0.13, dash: true })
    return out
  }
  if (o.type === 'garage-door') {
    out.push({ k: 'line', a: P(s, 0), b: P(e, 0), layer: 'DOORS', w: 0.25 })
    out.push({ k: 'poly', pts: [P(s, swing * t), P(e, swing * t), P(e, swing * (t + 2.2)), P(s, swing * (t + 2.2))], layer: 'DOORS', fill: 'none', w: 0.13, dash: true, closed: true })
    return out
  }
  if (o.type === 'sliding-door') {
    const m = o.width * 0.55
    out.push({ k: 'line', a: P(s, 0.03), b: P(s + m, 0.03), layer: 'DOORS', w: 0.3 }, { k: 'line', a: P(e - m, -0.03), b: P(e, -0.03), layer: 'DOORS', w: 0.3 })
    out.push({ k: 'line', a: P(s, t), b: P(s, -t), layer: 'DOORS', w: 0.13 }, { k: 'line', a: P(e, t), b: P(e, -t), layer: 'DOORS', w: 0.13 })
    return out
  }
  // Swing doors: leaf drawn open at 90° plus the swing arc.
  const leaves: { hinge: number; to: number }[] = o.type === 'double-door'
    ? [{ hinge: s, to: o.at }, { hinge: e, to: o.at }]
    : o.hinge === 'end' ? [{ hinge: e, to: s }] : [{ hinge: s, to: e }]
  for (const { hinge, to } of leaves) {
    const r = Math.abs(to - hinge)
    const h = P(hinge, swing * t)
    const open = add(h, n, swing * r)
    const closed = P(to, swing * t)
    out.push({ k: 'line', a: h, b: open, layer: 'DOORS', w: 0.25 })
    const a0 = deg([closed[0] - h[0], closed[1] - h[1]]), a1 = deg([open[0] - h[0], open[1] - h[1]])
    // Arc always drawn counter-clockwise from a0 to a1 over the short 90° way.
    let sa = a0, ea = a1
    if (((ea - sa) % 360 + 360) % 360 > 180) [sa, ea] = [ea, sa]
    out.push({ k: 'arc', c: h, r, a0: sa, a1: ea, layer: 'DOORS', w: 0.13 })
  }
  return out
}

function dimensions(b: Building, walls: Wall[], ts: number): Prim[] {
  const out: Prim[] = []
  const ext = walls.filter(w => w.exterior)
  const outline = bounds((ext.length ? ext : walls).flatMap(wallCorners))
  const gap = 0.75 * ts * 10
  // Overall size, outermost.
  out.push({ k: 'dim', a: [outline.minX, outline.maxY], b: [outline.maxX, outline.maxY], off: [0, gap * 3], text: fmt(outline.maxX - outline.minX), layer: 'DIMS' })
  out.push({ k: 'dim', a: [outline.minX, outline.minY], b: [outline.maxX, outline.minY], off: [0, -gap * 3], text: fmt(outline.maxX - outline.minX), layer: 'DIMS' })
  out.push({ k: 'dim', a: [outline.maxX, outline.minY], b: [outline.maxX, outline.maxY], off: [gap * 3, 0], text: fmt(outline.maxY - outline.minY), layer: 'DIMS' })
  out.push({ k: 'dim', a: [outline.minX, outline.minY], b: [outline.minX, outline.maxY], off: [-gap * 3, 0], text: fmt(outline.maxY - outline.minY), layer: 'DIMS' })
  // Second chain on each side: where inside walls and steps in the outline meet that face.
  const sides: { axis: 0 | 1; out: Pt; at: number; off: Pt }[] = [
    { axis: 0, out: [0, 1], at: outline.maxY, off: [0, gap * 2] }, { axis: 0, out: [0, -1], at: outline.minY, off: [0, -gap * 2] },
    { axis: 1, out: [1, 0], at: outline.maxX, off: [gap * 2, 0] }, { axis: 1, out: [-1, 0], at: outline.minX, off: [-gap * 2, 0] },
  ]
  for (const side of sides) {
    const faceWalls = ext.filter(w => { const n = wallNormal(w), sg = outsideSign(b, w); return n[0] * sg * side.out[0] + n[1] * sg * side.out[1] > 0.99 })
    if (!faceWalls.length) continue
    const vals = new Set<number>([side.axis === 0 ? outline.minX : outline.minY, side.axis === 0 ? outline.maxX : outline.maxY])
    for (const w of walls) {
      const d = wallDir(w)
      if (Math.abs(side.axis === 0 ? d[1] : d[0]) < 0.99) continue // must run perpendicular to this face
      const touches = [w.a, w.b].some(p => faceWalls.some(f => segDist(p, f.a, f.b) < f.thickness / 2 + 0.02))
      if (!touches) continue
      if (w.exterior) { const n = wallNormal(w), sg = outsideSign(b, w); vals.add(round3(w.a[side.axis] + n[side.axis] * sg * w.thickness / 2)) }
      else vals.add(round3(w.a[side.axis]))
    }
    const v = [...vals].sort((a, c) => a - c).filter((x, i, arr) => i === 0 || x - arr[i - 1] > 0.05)
    if (v.length < 3) continue
    for (let i = 0; i + 1 < v.length; i++) {
      const a: Pt = side.axis === 0 ? [v[i], side.at] : [side.at, v[i]]
      const c: Pt = side.axis === 0 ? [v[i + 1], side.at] : [side.at, v[i + 1]]
      out.push({ k: 'dim', a, b: c, off: side.off, text: fmt(v[i + 1] - v[i]), layer: 'DIMS' })
    }
  }
  // Inner chain on each exterior wall with openings: corner → opening edges → corner.
  for (const w of ext) {
    const g = gaps(b, w); if (!g.length) continue
    const sgn = outsideSign(b, w), n = wallNormal(w), d = wallDir(w), len = wallLength(w), t = w.thickness / 2
    const e0 = isJoined(b, w, w.a) ? t : 0, e1 = isJoined(b, w, w.b) ? t : 0
    const stops = [-e0, ...g.flatMap(x => [x.s, x.e]), len + e1]
    const face = (s: number) => add(add(w.a, d, s), n, sgn * t)
    for (let i = 0; i + 1 < stops.length; i++) {
      if (stops[i + 1] - stops[i] < 0.02) continue
      out.push({ k: 'dim', a: face(stops[i]), b: face(stops[i + 1]), off: [n[0] * sgn * gap, n[1] * sgn * gap], text: fmt(stops[i + 1] - stops[i]), layer: 'DIMS' })
    }
  }
  return out
}

/** Simple architectural plan symbols for furniture and fixtures, drawn in a local box then rotated. */
export function furnitureSymbol(type: string, x: number, y: number, w: number, d: number, rot: number): Prim[] {
  const a = rot * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a)
  const P = (u: number, v: number): Pt => [x + u * ca - v * sa, y + u * sa + v * ca] // u along width, v along depth (v+ = back)
  const R = (u0: number, v0: number, u1: number, v1: number, fill = 'none'): Prim => ({ k: 'poly', pts: [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)], layer: 'FURNITURE', fill, w: 0.13, closed: true })
  const L = (u0: number, v0: number, u1: number, v1: number): Prim => ({ k: 'line', a: P(u0, v0), b: P(u1, v1), layer: 'FURNITURE', w: 0.1 })
  const hw = w / 2, hd = d / 2
  const t = type.toLowerCase()
  const out: Prim[] = [R(-hw, -hd, hw, hd, '#ffffff')]
  if (/bed/.test(t)) {
    out.push(L(-hw, hd - 0.12, hw, hd - 0.12))
    const pw = w > 1.3 ? (w - 0.3) / 2 : w - 0.2
    if (w > 1.3) out.push(R(-hw + 0.1, hd - 0.6, -hw + 0.1 + pw, hd - 0.2), R(hw - 0.1 - pw, hd - 0.6, hw - 0.1, hd - 0.2))
    else out.push(R(-hw + 0.1, hd - 0.6, hw - 0.1, hd - 0.2))
    out.push(L(-hw, hd - 0.9, hw, -hd + 0.4))
  } else if (/sofa|couch/.test(t)) {
    out.push(R(-hw, hd - 0.2, hw, hd), R(-hw, -hd, -hw + 0.18, hd - 0.2), R(hw - 0.18, -hd, hw, hd - 0.2))
    const seats = Math.max(1, Math.round((w - 0.36) / 0.7))
    for (let i = 1; i < seats; i++) { const u = -hw + 0.18 + (w - 0.36) * i / seats; out.push(L(u, -hd, u, hd - 0.2)) }
  } else if (/dining/.test(t)) {
    const n = Math.max(1, Math.round(w / 0.65))
    for (let i = 0; i < n; i++) { const u = -hw + w * (i + 0.5) / n; out.push(R(u - 0.2, hd + 0.05, u + 0.2, hd + 0.45), R(u - 0.2, -hd - 0.45, u + 0.2, -hd - 0.05)) }
  } else if (/wc|toilet/.test(t)) {
    out.push(R(-hw, hd - 0.18, hw, hd))
    out.push({ k: 'arc', c: P(0, -hd * 0.1), r: Math.min(hw, hd) * 0.75, a0: 0, a1: 360, layer: 'FURNITURE', w: 0.1 })
  } else if (/bath(tub)?$|tub/.test(t)) {
    out.push(R(-hw + 0.08, -hd + 0.08, hw - 0.08, hd - 0.08))
  } else if (/shower/.test(t)) {
    out.push(L(-hw, -hd, hw, hd), L(-hw, hd, hw, -hd))
  } else if (/sink|basin|vanity/.test(t)) {
    out.push({ k: 'arc', c: P(0, 0), r: Math.min(hw, hd) * 0.6, a0: 0, a1: 360, layer: 'FURNITURE', w: 0.1 })
  } else if (/kitchen|counter|worktop/.test(t)) {
    out.push(L(-hw, -hd + 0.05, hw, -hd + 0.05))
    if (w > 1.6) out.push(R(-0.4, -0.2, 0.4, 0.2), { k: 'arc', c: P(0.9, 0), r: 0.18, a0: 0, a1: 360, layer: 'FURNITURE', w: 0.08 })
  } else if (/wardrobe|closet/.test(t)) {
    out.push(L(-hw, -hd + 0.05, hw, -hd + 0.05), L(-hw + 0.05, 0, hw - 0.05, 0))
  } else if (/car|parking/.test(t)) {
    out.push(R(-hw + 0.1, -hd + 0.6, hw - 0.1, -hd + 1.4), R(-hw + 0.1, hd - 1.1, hw - 0.1, hd - 0.4))
  } else if (/stair/.test(t)) {
    const n = Math.max(3, Math.round(d / 0.28))
    for (let i = 1; i < n; i++) { const v = -hd + d * i / n; out.push(L(-hw, v, hw, v)) }
    out.push(L(0, -hd + 0.2, 0, hd - 0.2), L(0, hd - 0.2, -0.12, hd - 0.4), L(0, hd - 0.2, 0.12, hd - 0.4))
  } else if (/plant|tree/.test(t)) {
    out.length = 0
    out.push({ k: 'arc', c: P(0, 0), r: Math.min(hw, hd), a0: 0, a1: 360, layer: 'FURNITURE', w: 0.1 })
  } else if (/pool/.test(t)) {
    out[0] = R(-hw, -hd, hw, hd, '#d6ecf5')
    out.push(R(-hw + 0.15, -hd + 0.15, hw - 0.15, hd - 0.15))
  } else if (/chair|armchair/.test(t)) {
    out.push(R(-hw, hd - 0.12, hw, hd))
  } else if (/desk|tv/.test(t)) {
    /* plain box */
  }
  return out
}

const SITE_TYPES = ['paving', 'lawn', 'pool', 'tree', 'palm', 'shrub', 'hedge', 'car', 'fence', 'gate']
/** Plan symbols for details: columns and steps are drawn solid, overhead canopies dashed, the site lightly. */
export function detailPrims(b: Building, levelId: string, ts = 0.1): Prim[] {
  const out: Prim[] = []
  const lowest = [...b.levels].sort((x, y) => x.elevation - y.elevation)[0]?.id
  const circle = (c: Pt, r: number, n = 20): Pt[] => Array.from({ length: n }, (_, i) => [c[0] + Math.cos(i / n * Math.PI * 2) * r, c[1] + Math.sin(i / n * Math.PI * 2) * r] as Pt)
  const rect = (c: Pt, w: number, d: number, rot = 0): Pt[] => { const a = rot * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a); return ([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as Pt[]).map(([u, v]) => [c[0] + u * ca - v * sa, c[1] + u * sa + v * ca] as Pt) }
  const strip = (a: Pt, c: Pt, w: number): Pt[] => { const l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, n: Pt = [-(c[1] - a[1]) / l * w / 2, (c[0] - a[0]) / l * w / 2]; return [add(a, n), add(c, n), add(c, n, -1), add(a, n, -1)] }
  // Site first so it sits under the building.
  const order = [...b.details].sort((x, y) => (SITE_TYPES.includes(y.type) ? 1 : 0) - (SITE_TYPES.includes(x.type) ? 1 : 0))
  for (const d of order) {
    if (d.type === 'stair') { out.push(...stairPrims(b, d, levelId, ts)); continue }
    const site = SITE_TYPES.includes(d.type)
    if (site ? levelId !== lowest : d.level !== levelId) continue
    switch (d.type) {
      case 'paving': out.push({ k: 'poly', pts: d.polygon!, layer: 'SITE', fill: '#f1efeb', stroke: '#d5d0c8', w: 0.18 }); break
      case 'lawn': out.push({ k: 'poly', pts: d.polygon!, layer: 'SITE', fill: '#eaf2e1', stroke: '#c7d8b4', w: 0.18 }); break
      case 'pool': out.push({ k: 'poly', pts: d.polygon!, layer: 'SITE', fill: '#d8eef6', stroke: '#6aa9c4', w: 0.35 }); break
      case 'tree': case 'palm': case 'shrub': out.push({ k: 'poly', pts: circle(d.at!, d.type === 'shrub' ? (d.radius ?? 0.5) : d.type === 'palm' ? 1.6 : (d.radius ?? (d.height ?? 5) * 0.33)), layer: 'SITE', fill: 'none', stroke: '#8fae6b', w: 0.25 }); break
      case 'hedge': out.push({ k: 'poly', pts: strip(d.a!, d.b!, d.thickness ?? 0.6), layer: 'SITE', fill: '#e1ebd5', stroke: '#8fae6b', w: 0.2 }); break
      case 'fence': out.push({ k: 'poly', pts: strip(d.a!, d.b!, d.thickness ?? 0.22), layer: 'SITE', fill: '#9aa0a8', stroke: 'none' }); break
      case 'gate': out.push({ k: 'line', a: d.a!, b: d.b!, layer: 'SITE', w: 0.35, dash: true, stroke: '#596069' }); break
      case 'car': out.push({ k: 'poly', pts: rect(d.at!, d.style === 'suv' ? 4.4 : 4.6, 1.85, d.rotation ?? 0), layer: 'SITE', fill: 'none', stroke: '#9aa0a8', w: 0.2, dash: true }); break
      case 'column': out.push(d.style?.includes('round') ? { k: 'poly', pts: circle(d.at!, (d.width ?? 0.3) / 2, 16), layer: 'DETAILS', fill: '#2a2e35', stroke: 'none' } : { k: 'poly', pts: rect(d.at!, d.width ?? 0.3, d.width ?? 0.3), layer: 'DETAILS', fill: '#2a2e35', stroke: 'none' }); break
      case 'balcony': { const pts = d.polygon ?? (d.a && d.b ? null : null); if (pts) out.push({ k: 'poly', pts, layer: 'DETAILS', fill: '#f7f6f3', stroke: '#3a3f47', w: 0.3 }); break }
      case 'slab': case 'pergola': if (d.polygon) out.push({ k: 'poly', pts: d.polygon, layer: 'DETAILS', fill: 'none', stroke: '#7a8089', w: 0.25, dash: true }); break
      case 'steps': {
        const a = d.a!, c = d.b!, l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, dir: Pt = [(c[0] - a[0]) / l, (c[1] - a[1]) / l]
        const bb = bounds(b.walls.flatMap(w => [w.a, w.b])), m: Pt = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], nL: Pt = [-dir[1], dir[0]]
        const sgn = d.side === 'left' ? 1 : d.side === 'right' ? -1 : (((bb.minX + bb.maxX) / 2 - m[0]) * nL[0] + ((bb.minY + bb.maxY) / 2 - m[1]) * nL[1] >= 0 ? -1 : 1)
        const n = d.count ?? Math.max(1, Math.round((d.rise ?? 0.45) / 0.15)), t = d.depth ?? 0.3
        out.push({ k: 'poly', pts: [a, c, add(c, nL, sgn * n * t), add(a, nL, sgn * n * t)], layer: 'DETAILS', fill: '#fbfaf8', stroke: '#3a3f47', w: 0.25 })
        for (let i = 1; i < n; i++) out.push({ k: 'line', a: add(a, nL, sgn * i * t), b: add(c, nL, sgn * i * t), layer: 'DETAILS', w: 0.18 })
        break
      }
      case 'cladding': out.push({ k: 'line', a: d.a!, b: d.b!, layer: 'DETAILS', w: 0.5, stroke: '#a89a86' }); break
      case 'box': if (d.polygon) out.push({ k: 'poly', pts: d.polygon, layer: 'DETAILS', fill: 'none', stroke: '#7a8089', w: 0.2 }); else if (d.at) out.push({ k: 'poly', pts: rect(d.at, d.width ?? 1, d.depth ?? d.width ?? 1, d.rotation ?? 0), layer: 'DETAILS', fill: 'none', stroke: '#7a8089', w: 0.2 }); break
      case 'cylinder': out.push({ k: 'poly', pts: circle(d.at!, d.radius ?? 0.3, 18), layer: 'DETAILS', fill: 'none', stroke: '#7a8089', w: 0.2 }); break
    }
  }
  return out
}

/** Stair symbol: every tread, the landing and an arrow marked UP on the lower floor and DN on the upper one. */
function stairPrims(b: Building, d: import('./model').Detail, levelId: string, ts: number): Prim[] {
  const sp = stairPlan(b, d); if (!sp) return []
  const lower = sp.bottom === levelId, upper = sp.top === levelId
  if (!lower && !upper) return []
  const out: Prim[] = []
  out.push({ k: 'poly', pts: sp.footprint, layer: 'DETAILS', fill: upper ? '#f4f6fa' : '#fbfaf8', stroke: '#3a3f47', w: 0.3, ref: d.id })
  for (const f of sp.flights) for (let k = 1; k <= f.treads; k++) { const q = treadQuad(f, k, sp.tread); out.push({ k: 'line', a: q[1], b: q[2], layer: 'DETAILS', w: 0.16 }) }
  if (sp.landing) out.push({ k: 'poly', pts: sp.landing, layer: 'DETAILS', fill: 'none', stroke: '#3a3f47', w: 0.22 })
  // Walking line along the flights, with the arrow at the top.
  const pts: Pt[] = []
  for (const f of sp.flights) { pts.push(f.from); pts.push([f.from[0] + f.dir[0] * f.treads * sp.tread, f.from[1] + f.dir[1] * f.treads * sp.tread]) }
  if (sp.landing && pts.length >= 4) { const c = sp.landing.reduce((a, p) => [a[0] + p[0] / sp.landing!.length, a[1] + p[1] / sp.landing!.length] as Pt, [0, 0] as Pt); pts.splice(2, 0, c) }
  for (let i = 0; i < pts.length - 1; i++) out.push({ k: 'line', a: pts[i], b: pts[i + 1], layer: 'DETAILS', w: 0.2 })
  const e = pts[pts.length - 1], pr = pts[pts.length - 2], l = Math.hypot(e[0] - pr[0], e[1] - pr[1]) || 1, u: Pt = [(e[0] - pr[0]) / l, (e[1] - pr[1]) / l], n: Pt = [-u[1], u[0]]
  out.push({ k: 'line', a: e, b: [e[0] - u[0] * 0.3 + n[0] * 0.15, e[1] - u[1] * 0.3 + n[1] * 0.15], layer: 'DETAILS', w: 0.2 }, { k: 'line', a: e, b: [e[0] - u[0] * 0.3 - n[0] * 0.15, e[1] - u[1] * 0.3 - n[1] * 0.15], layer: 'DETAILS', w: 0.2 })
  const s0 = pts[0]
  out.push({ k: 'text', p: [s0[0] - sp.flights[0].dir[0] * 0.3, s0[1] - sp.flights[0].dir[1] * 0.3], text: lower ? 'UP' : 'DN', size: 2.2 * ts, layer: 'TEXT', weight: 700, anchor: 'middle' })
  if (lower) out.push({ k: 'text', p: [s0[0] - sp.flights[0].dir[0] * 0.6, s0[1] - sp.flights[0].dir[1] * 0.6], text: `${sp.risers} R × ${Math.round(sp.riser * 1000)} · T ${Math.round(sp.tread * 1000)}`, size: 1.6 * ts, layer: 'TEXT', anchor: 'middle', color: '#596069' })
  return out
}
