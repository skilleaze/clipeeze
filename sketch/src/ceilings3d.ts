// Designed ceilings and skirting for interiors (walk mode and interior renders).
// Plan (x, y) and height h map to three.js (x, h, -y).
import * as THREE from 'three'
import type { Building, Finish, Pt, Room } from './model'
import { insetPolygon, levelOf, netPolygon, pointInPolygon, polygonArea, wallLength } from './model'
import { finishMaterial } from './finishes'

type Light = { p: THREE.Vector3; kind: string }
const shape = (outer: Pt[], holes: Pt[][] = []) => {
  const s = new THREE.Shape(outer.map(p => new THREE.Vector2(p[0], p[1])))
  for (const h of holes) s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], p[1]))))
  return s
}
/** A flat slab of the given plan shape from y0 to y0 + t. */
function slab(s: THREE.Shape, y0: number, t: number, m: THREE.Material, name: string) {
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false })
  g.rotateX(-Math.PI / 2); g.translate(0, y0, 0)
  const mesh = new THREE.Mesh(g, m); mesh.name = name; mesh.receiveShadow = true
  return mesh
}
/** A thin vertical strip along a polygon's edges (cove lips, LED strips, skirting), sitting inside by `inset`. */
function edgeStrips(poly: Pt[], y0: number, h: number, t: number, m: THREE.Material, name: string, skip?: (a: Pt, b: Pt) => [number, number][]) {
  const g = new THREE.Group(); g.name = name
  const p = polygonArea(poly) < 0 ? [...poly].reverse() : poly
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], L = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (L < 0.05) continue
    const d: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n: Pt = [-d[1], d[0]] // inward for CCW
    const spans = skip ? skip(a, b) : [[0, L] as [number, number]]
    for (const [s0, s1] of spans) {
      if (s1 - s0 < 0.04) continue
      const box = new THREE.Mesh(new THREE.BoxGeometry(s1 - s0, h, t), m)
      const c = (s0 + s1) / 2
      box.position.set(a[0] + d[0] * c + n[0] * t / 2, y0 + h / 2, -(a[1] + d[1] * c + n[1] * t / 2))
      box.rotation.y = Math.atan2(d[1], d[0])
      box.castShadow = false; box.receiveShadow = true
      g.add(box)
    }
  }
  return g
}

/** Spans along edge a→b that are not blocked by a door or opening in a wall running along that edge. */
function doorGaps(b: Building, room: Room) {
  const walls = b.walls.filter(w => w.level === room.level)
  const doors = b.openings.filter(o => o.type !== 'window').map(o => {
    const w = walls.find(x => x.id === o.wall); if (!w) return null
    const L = wallLength(w), d: Pt = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L]
    return [[w.a[0] + d[0] * (o.at - o.width / 2), w.a[1] + d[1] * (o.at - o.width / 2)], [w.a[0] + d[0] * (o.at + o.width / 2), w.a[1] + d[1] * (o.at + o.width / 2)], w.thickness] as [Pt, Pt, number]
  }).filter(Boolean) as [Pt, Pt, number][]
  return (a: Pt, c: Pt): [number, number][] => {
    const L = Math.hypot(c[0] - a[0], c[1] - a[1]), d: Pt = [(c[0] - a[0]) / L, (c[1] - a[1]) / L]
    const cuts: [number, number][] = []
    for (const [p, q, t] of doors) {
      const off = (x: Pt) => Math.abs((x[0] - a[0]) * d[1] - (x[1] - a[1]) * d[0])
      if (off(p) > t / 2 + 0.1 || off(q) > t / 2 + 0.1) continue
      const s0 = (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1], s1 = (q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1]
      const lo = Math.max(0, Math.min(s0, s1) - 0.02), hi = Math.min(L, Math.max(s0, s1) + 0.02)
      if (hi > lo) cuts.push([lo, hi])
    }
    cuts.sort((x, y) => x[0] - y[0])
    const out: [number, number][] = []; let s = 0
    for (const [lo, hi] of cuts) { if (lo > s) out.push([s, lo]); s = Math.max(s, hi) }
    if (s < L) out.push([s, L])
    return out
  }
}

/** Inset that works for this room: the requested border, or a narrower one if the room is small or oddly shaped. */
function ring(net: Pt[], border: number) {
  for (const k of [1, 0.7, 0.45]) { const p = insetPolygon(net, border * k); if (p) return p }
  return null
}

export function buildCeiling(b: Building, r: Room, root: THREE.Group, lights: Light[], holes: Pt[][]) {
  const lv = levelOf(b, r.level), top = lv.elevation + lv.height
  const net = netPolygon(b, r)
  const c = r.ceiling ?? { style: 'flat' as const }
  const paint = finishMaterial('smooth', c.color || '#fbfaf7', { side: THREE.DoubleSide })
  const accent = (f: Finish | undefined, fallback: Finish, col?: string) => finishMaterial(f ?? fallback, col ?? c.accentColor)
  const led = finishMaterial('led', '#fff2d6')
  const g = new THREE.Group(); g.name = `Ceiling ${r.name}`
  // The slab soffit over the whole room (the raised centre of coves and trays shows it).
  const base = new THREE.Mesh(new THREE.ShapeGeometry(shape(net, holes.filter(h => h.every(p => pointInPolygon(p, net))))), paint)
  base.geometry.rotateX(-Math.PI / 2); base.position.y = top - 0.01; base.name = `Ceiling ${r.name}`
  g.add(base)
  const drop = c.drop ?? (c.style === 'coffered' || c.style === 'beams' ? 0.2 : c.style === 'dome' ? 0.45 : 0.3)
  const hasLed = c.led ?? ['cove', 'tray', 'coffered', 'dome', 'panel'].includes(c.style)
  const area = Math.abs(polygonArea(net))
  const strip = (poly: Pt[], y: number) => {
    // LED tape on top of the dropped board, just behind its upturned lip, washing the ceiling above with light.
    g.add(edgeStrips(poly, y, 0.015, 0.03, led, 'Cove LED'))
    const p = polygonArea(poly) < 0 ? [...poly].reverse() : poly
    for (let i = 0; i < p.length; i++) {
      const a = p[i], q = p[(i + 1) % p.length], L = Math.hypot(q[0] - a[0], q[1] - a[1])
      if (L < 1.5) continue
      for (let k = 0; k < Math.max(1, Math.round(L / 3.5)); k++) {
        const t = (k + 0.5) / Math.max(1, Math.round(L / 3.5))
        lights.push({ p: new THREE.Vector3(a[0] + (q[0] - a[0]) * t, y + 0.08, -(a[1] + (q[1] - a[1]) * t)), kind: 'cove' })
      }
    }
  }
  const style = area < 2.5 && c.style !== 'flat' ? 'flat' : c.style
  if (style === 'cove' || style === 'tray' || style === 'dome') {
    const border = c.border ?? Math.min(0.75, Math.max(0.45, Math.sqrt(area) * 0.12))
    const inner = ring(net, border)
    if (inner) {
      g.add(slab(shape(net, [inner]), top - drop, 0.06, paint, 'Ceiling border'))
      g.add(edgeStrips(inner, top - drop + 0.06, 0.09, 0.025, paint, 'Cove lip'))
      if (hasLed) strip(insetPolygon(inner, -0.06) ?? inner, top - drop + 0.06)
      if (style === 'tray') {
        // A second, higher step inside the first.
        const inner2 = ring(inner, Math.max(0.25, border * 0.5))
        if (inner2) {
          g.add(slab(shape(inner, [inner2]), top - drop / 2, 0.05, paint, 'Tray step'))
          g.add(edgeStrips(inner2, top - drop / 2 + 0.05, 0.07, 0.025, paint, 'Tray lip'))
          if (hasLed) strip(insetPolygon(inner2, -0.05) ?? inner2, top - drop / 2 + 0.05)
          if (c.accent) g.add(slab(shape(insetPolygon(inner2, 0.12) ?? inner2), top - 0.02, 0.01, accent(c.accent, 'wood'), 'Tray panel'))
        }
      }
      if (style === 'dome') {
        // A shallow dome or oval over the middle of the room, lit around its rim.
        const xs = inner.map(p => p[0]), ys = inner.map(p => p[1])
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
        const R = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 - 0.1
        if (R > 0.6 && pointInPolygon([cx, cy], inner)) {
          // Upper half of a sphere seen from below, squashed to sit inside the drop: rim at the border, crown just under the slab.
          const dome = new THREE.Mesh(new THREE.SphereGeometry(R, 48, 14, 0, Math.PI * 2, 0, Math.PI / 2), finishMaterial(c.accent ?? 'smooth', c.accentColor ?? c.color ?? '#fbfaf7', { side: THREE.BackSide }))
          dome.scale.set(1, Math.max(0.1, drop - 0.03) / R, 1); dome.position.set(cx, top - drop, -cy); dome.name = 'Dome'
          g.add(dome)
        }
      }
      if (c.accent && style === 'cove') g.add(slab(shape(insetPolygon(inner, 0.15) ?? inner), top - 0.02, 0.01, accent(c.accent, 'wood'), 'Ceiling feature'))
    }
  } else if (style === 'coffered' || style === 'beams') {
    const m = accent(c.accent, style === 'beams' ? 'walnut' : 'smooth', c.accentColor ?? (c.accent ? undefined : c.color || '#f7f4ee'))
    const inner = ring(net, 0.12) ?? net
    const xs = inner.map(p => p[0]), ys = inner.map(p => p[1])
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    const spacing = style === 'beams' ? 0.9 : 1.3, w = style === 'beams' ? 0.16 : 0.14
    // Coffers: beams both ways; exposed beams: across the shorter span only.
    const across = style === 'beams' ? [(x1 - x0) < (y1 - y0) ? 'y' : 'x'] : ['x', 'y']
    const nx = Math.max(1, Math.round((x1 - x0) / spacing)), ny = Math.max(1, Math.round((y1 - y0) / spacing))
    const addBeam = (a: Pt, q: Pt) => {
      const mid: Pt = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2]
      if (!pointInPolygon(mid, inner)) return
      const L = Math.hypot(q[0] - a[0], q[1] - a[1])
      const beam = new THREE.Mesh(new THREE.BoxGeometry(L + w, drop, w), m)
      beam.position.set(mid[0], top - drop / 2, -mid[1]); beam.rotation.y = Math.atan2(q[1] - a[1], q[0] - a[0]); beam.castShadow = true; beam.name = style === 'beams' ? 'Beam' : 'Coffer beam'
      g.add(beam)
    }
    if (across.includes('x')) for (let i = 1; i < nx; i++) { const x = x0 + (x1 - x0) * i / nx; for (let j = 0; j < (style === 'beams' ? 1 : ny); j++) { const ya = style === 'beams' ? y0 : y0 + (y1 - y0) * j / ny, yb = style === 'beams' ? y1 : y0 + (y1 - y0) * (j + 1) / ny; addBeam([x, ya], [x, yb]) } }
    if (across.includes('y')) for (let j = 1; j < ny; j++) { const y = y0 + (y1 - y0) * j / ny; for (let i = 0; i < (style === 'beams' ? 1 : nx); i++) { const xa = style === 'beams' ? x0 : x0 + (x1 - x0) * i / nx, xb = style === 'beams' ? x1 : x0 + (x1 - x0) * (i + 1) / nx; addBeam([xa, y], [xb, y]) } }
    if (style === 'coffered') {
      g.add(edgeStrips(net, top - drop, drop, 0.14, m, 'Coffer edge'))
      if (hasLed) for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
        const p: Pt = [x0 + (x1 - x0) * (i + 0.5) / nx, y0 + (y1 - y0) * (j + 0.5) / ny]
        if (!pointInPolygon(p, inner)) continue
        const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.01, 16), led); puck.position.set(p[0], top - 0.012, -p[1]); puck.name = 'Downlight'; g.add(puck)
        if ((i + j) % 2 === 0) lights.push({ p: new THREE.Vector3(p[0], top - 0.2, -p[1]), kind: 'down' })
      }
    }
  } else if (style === 'panel') {
    // A framed feature panel (wood, marble or lacquer) with a slim gold or bronze trim and a moulding round the room.
    const inner = ring(net, c.border ?? Math.min(0.7, Math.max(0.4, Math.sqrt(area) * 0.13)))
    g.add(edgeStrips(net, top - 0.09, 0.08, 0.05, paint, 'Crown moulding'))
    if (inner) {
      g.add(slab(shape(inner), top - 0.035, 0.025, accent(c.accent, 'wood'), 'Ceiling panel'))
      g.add(edgeStrips(insetPolygon(inner, -0.03) ?? inner, top - 0.05, 0.04, 0.03, finishMaterial('gold', '#b8925a'), 'Panel trim'))
      if (hasLed) strip(insetPolygon(inner, -0.06) ?? inner, top - 0.06)
    }
  }
  root.add(g)
  return style
}

/** Skirting boards along the room's walls, broken at doorways. */
export function buildSkirting(b: Building, r: Room, root: THREE.Group) {
  const lv = levelOf(b, r.level)
  const m = finishMaterial(r.skirting ?? 'smooth', r.skirtingColor)
  const g = edgeStrips(netPolygon(b, r), lv.elevation + 0.005, 0.12, 0.015, m, `Skirting ${r.name}`, doorGaps(b, r))
  root.add(g)
}

/** Where downlights go: along the middle of the dropped border of coves, trays and domes; in a grid on flat and panel ceilings. */
export function downlightZone(b: Building, r: Room): { z: number; path?: Pt[] } {
  const lv = levelOf(b, r.level), top = lv.elevation + lv.height, c = r.ceiling
  if (!c || !['cove', 'tray', 'dome'].includes(c.style)) return { z: top - (c?.style === 'panel' ? 0.035 : 0) }
  const net = netPolygon(b, r), area = Math.abs(polygonArea(net))
  if (area < 2.5) return { z: top }
  const border = c.border ?? Math.min(0.75, Math.max(0.45, Math.sqrt(area) * 0.12))
  const path = ring(net, border / 2)
  return { z: top - (c.drop ?? (c.style === 'dome' ? 0.45 : 0.3)), path: path ?? undefined }
}
