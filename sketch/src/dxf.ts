// Writes the plan as an AutoCAD DXF (R12, metres) with one layer per kind of element.
import type { Building, Pt } from './model'
import type { Prim } from './plan2d'
import { planPrims } from './plan2d'

const LAYERS: Record<string, number> = { 'WALLS-EXT': 7, 'WALLS-INT': 8, DOORS: 3, WINDOWS: 5, ROOMS: 9, FURNITURE: 252, TEXT: 7, DIMS: 1, DETAILS: 8, SITE: 3 }
const f = (n: number) => (Math.round(n * 10000) / 10000).toString()

export function planDxf(b: Building): string {
  const out: string[] = []
  const g = (code: number, v: string | number) => out.push(String(code), String(v))
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSUNITS'); g(70, 6); g(0, 'ENDSEC')
  g(0, 'SECTION'); g(2, 'TABLES'); g(0, 'TABLE'); g(2, 'LAYER'); g(70, Object.keys(LAYERS).length + b.levels.length)
  for (const [name, col] of Object.entries(LAYERS)) { g(0, 'LAYER'); g(2, name); g(70, 0); g(62, col); g(6, 'CONTINUOUS') }
  g(0, 'ENDTAB'); g(0, 'ENDSEC')
  g(0, 'SECTION'); g(2, 'ENTITIES')
  // Each level is placed side by side, 10 m apart.
  let shift = 0
  for (const level of b.levels) {
    const prims = planPrims(b, level.id, { textScale: 0.1 })
    const xs = b.walls.filter(w => w.level === level.id).flatMap(w => [w.a[0], w.b[0]])
    const minX = xs.length ? Math.min(...xs) : 0, maxX = xs.length ? Math.max(...xs) : 10
    const dx = shift - minX
    const T = (p: Pt): Pt => [p[0] + dx, p[1]]
    for (const p of prims) write(p, T, g)
    const ys = b.walls.filter(w => w.level === level.id).flatMap(w => [w.a[1], w.b[1]])
    text(g, 'TEXT', T([minX, (ys.length ? Math.min(...ys) : 0) - 4]), `${level.name.toUpperCase()} PLAN  1:100`, 0.4)
    shift += maxX - minX + 10
  }
  g(0, 'ENDSEC'); g(0, 'EOF')
  return out.join('\r\n')
}

function text(g: (c: number, v: string | number) => void, layer: string, p: Pt, s: string, h: number, rot = 0, align = 0) {
  g(0, 'TEXT'); g(8, layer); g(10, f(p[0])); g(20, f(p[1])); g(30, 0); g(40, f(h)); g(1, s.replace(/×/g, 'x').replace(/²/g, '2').replace(/[^\x20-\x7e]/g, ''))
  if (rot) g(50, f(rot))
  if (align) { g(72, align); g(11, f(p[0])); g(21, f(p[1])); g(31, 0) }
}
function line(g: (c: number, v: string | number) => void, layer: string, a: Pt, b: Pt) {
  g(0, 'LINE'); g(8, layer); g(10, f(a[0])); g(20, f(a[1])); g(30, 0); g(11, f(b[0])); g(21, f(b[1])); g(31, 0)
}

function write(p: Prim, T: (p: Pt) => Pt, g: (c: number, v: string | number) => void) {
  switch (p.k) {
    case 'poly': {
      const pts = p.pts.map(T)
      if (p.layer.startsWith('WALLS') && pts.length === 4) { // filled wall
        g(0, 'SOLID'); g(8, p.layer)
        const order = [0, 1, 3, 2]
        order.forEach((i, j) => { g(10 + j, f(pts[i][0])); g(20 + j, f(pts[i][1])); g(30 + j, 0) })
      }
      g(0, 'POLYLINE'); g(8, p.layer); g(66, 1); g(70, 1)
      for (const q of pts) { g(0, 'VERTEX'); g(8, p.layer); g(10, f(q[0])); g(20, f(q[1])); g(30, 0) }
      g(0, 'SEQEND'); g(8, p.layer)
      return
    }
    case 'line': line(g, p.layer, T(p.a), T(p.b)); return
    case 'arc': {
      const c = T(p.c)
      if (p.a1 - p.a0 >= 359.9) { g(0, 'CIRCLE'); g(8, p.layer); g(10, f(c[0])); g(20, f(c[1])); g(30, 0); g(40, f(p.r)); return }
      g(0, 'ARC'); g(8, p.layer); g(10, f(c[0])); g(20, f(c[1])); g(30, 0); g(40, f(p.r)); g(50, f(p.a0)); g(51, f(p.a1)); return
    }
    case 'text': text(g, p.layer, T(p.p), p.text, p.size, p.rot ?? 0, p.anchor === 'middle' ? 1 : p.anchor === 'end' ? 2 : 0); return
    case 'dim': {
      const a = T(p.a), b = T(p.b), a2: Pt = [a[0] + p.off[0], a[1] + p.off[1]], b2: Pt = [b[0] + p.off[0], b[1] + p.off[1]]
      line(g, 'DIMS', a, a2); line(g, 'DIMS', b, b2); line(g, 'DIMS', a2, b2)
      const dx = b2[0] - a2[0], dy = b2[1] - a2[1], len = Math.hypot(dx, dy) || 1, tx = dx / len, ty = dy / len
      for (const q of [a2, b2]) line(g, 'DIMS', [q[0] - (tx + ty) * 0.08, q[1] - (ty - tx) * 0.08], [q[0] + (tx + ty) * 0.08, q[1] + (ty - tx) * 0.08])
      let ang = Math.atan2(dy, dx) * 180 / Math.PI
      if (ang > 90.5) ang -= 180
      if (ang <= -90.5) ang += 180
      const ol = Math.hypot(p.off[0], p.off[1]) || 1
      const m: Pt = [(a2[0] + b2[0]) / 2 + p.off[0] / ol * 0.14, (a2[1] + b2[1]) / 2 + p.off[1] / ol * 0.14]
      text(g, 'DIMS', m, p.text, 0.18, ang, 1)
    }
  }
}
