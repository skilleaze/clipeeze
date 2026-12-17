// Builds a three.js scene graph from the building model.
// Plan (x, y) and height h map to three.js (x, h, -y).
import * as THREE from 'three'
import type { Building, Furniture, Opening, Pt, Wall } from './model'
import { buildingBounds, isJoined, levelOf, netPolygon, wallDir, wallHeight, wallLength } from './model'
import { gaps, outsideSign } from './plan2d'
import { finishMaterial, worldUVs } from './finishes'
import { buildDetails, openingShape } from './details3d'

export interface BuildOpts { roof?: boolean; furniture?: boolean; maxLevel?: number; ceilings?: boolean }

const matCache = new Map<string, THREE.MeshStandardMaterial>()
export function mat(color: string, opts: { opacity?: number; rough?: number; metal?: number; name?: string } = {}) {
  const key = `${color}|${opts.opacity ?? 1}|${opts.rough ?? 0.85}|${opts.metal ?? 0}`
  let m = matCache.get(key)
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: opts.rough ?? 0.85, metalness: opts.metal ?? 0, transparent: (opts.opacity ?? 1) < 1, opacity: opts.opacity ?? 1, side: (opts.opacity ?? 1) < 1 ? THREE.DoubleSide : THREE.FrontSide })
    m.name = opts.name ?? `c${color.slice(1)}`
    matCache.set(key, m)
  }
  return m
}

/** A box in plan terms: centred at plan point c, length along dir, depth across, from z0 to z1. */
function planBox(c: Pt, dir: Pt, length: number, depth: number, z0: number, z1: number, material: THREE.Material | THREE.Material[], name: string) {
  const g = new THREE.BoxGeometry(Math.max(0.001, length), Math.max(0.001, z1 - z0), Math.max(0.001, depth))
  const m = new THREE.Mesh(g, material)
  m.position.set(c[0], (z0 + z1) / 2, -c[1])
  m.rotation.y = Math.atan2(dir[1], dir[0])
  m.castShadow = true; m.receiveShadow = true
  m.name = name
  return m
}

const CEILING = new THREE.MeshStandardMaterial({ color: '#fbfaf7', roughness: 1, side: THREE.DoubleSide })
CEILING.name = 'Ceiling'

export interface WallSolid { a: Pt; b: Pt; t: number; level: string }

export function buildScene(b: Building, opts: BuildOpts = {}) {
  const root = new THREE.Group(); root.name = b.name || 'Building'
  const solids: WallSolid[] = [] // for walk-mode collisions
  const M = b.materials
  const levels = [...b.levels].sort((x, y) => x.elevation - y.elevation).filter((_, i) => opts.maxLevel == null || i <= opts.maxLevel)
  const levelIds = new Set(levels.map(l => l.id))

  for (const w of b.walls.filter(w => levelIds.has(w.level))) root.add(buildWall(b, w, solids))
  for (const r of b.rooms.filter(r => levelIds.has(r.level))) {
    const lv = levelOf(b, r.level)
    const shape = new THREE.Shape(r.polygon.map(p => new THREE.Vector2(p[0], p[1])))
    const floor = new THREE.Mesh(new THREE.ShapeGeometry(shape), finishMaterial(b.finishes.floor ?? 'wood', r.floor || M.floor))
    floor.geometry.rotateX(-Math.PI / 2)
    floor.position.y = lv.elevation + 0.005
    floor.receiveShadow = true; floor.name = `Floor ${r.name}`
    root.add(floor)
    if (opts.ceilings) {
      const net = netPolygon(b, r)
      const cs = new THREE.Shape(net.map(p => new THREE.Vector2(p[0], p[1])))
      const ceil = new THREE.Mesh(new THREE.ShapeGeometry(cs), CEILING)
      ceil.geometry.rotateX(-Math.PI / 2)
      ceil.position.y = lv.elevation + lv.height - 0.01
      ceil.name = `Ceiling ${r.name}`
      root.add(ceil)
    }
  }
  // Slabs between levels and a plinth under the ground floor.
  for (const [i, lv] of levels.entries()) {
    const bb = buildingBounds(b, lv.id)
    if (!isFinite(bb.minX)) continue
    const slab = planBox([(bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2], [1, 0], bb.maxX - bb.minX + (i ? 0.1 : 0.4), bb.maxY - bb.minY + (i ? 0.1 : 0.4), i ? lv.elevation - 0.25 : Math.min(lv.elevation - 0.35, -0.02), lv.elevation, i ? finishMaterial('smooth', '#f4f1ea') : finishMaterial('granite', '#8b8781'), i ? `Slab ${lv.name}` : 'Plinth')
    slab.castShadow = false
    root.add(slab)
  }
  if (opts.furniture !== false) for (const f of b.furniture.filter(f => levelIds.has(f.level))) root.add(buildFurniture(b, f))
  if (opts.roof !== false && b.roof.type !== 'none' && (opts.maxLevel == null || opts.maxLevel >= b.levels.length - 1)) {
    const roof = buildRoof(b); if (roof) root.add(roof)
  }
  if (b.details?.length) buildDetails(b, root, levelIds, opts.roof !== false)
  worldUVs(root)
  return { root, solids }
}

function buildWall(b: Building, w: Wall, solids: WallSolid[]) {
  const g = new THREE.Group(); g.name = `Wall ${w.id}`
  const lv = levelOf(b, w.level), z0 = lv.elevation, H = wallHeight(b, w)
  const d = wallDir(w), len = wallLength(w), t = w.thickness, ht = t / 2
  const ext0 = isJoined(b, w, w.a) ? ht : 0, ext1 = isJoined(b, w, w.b) ? ht : 0
  const M = b.materials
  const inner = finishMaterial('smooth', M.interiorWall)
  const outFinish = w.finish ?? b.finishes.exteriorWall ?? 'plaster'
  let materials: THREE.Material | THREE.Material[] = w.exterior ? finishMaterial(outFinish, w.material || (w.finish ? undefined : M.exteriorWall)) : finishMaterial(w.finish ?? 'smooth', w.material || M.interiorWall)
  if (w.exterior) {
    const outer = materials as THREE.Material
    // Box faces: +x, -x, +y, -y, +z, -z. Local -z is the plan's left normal.
    const outLeft = outsideSign(b, w) > 0
    materials = [outer, outer, outer, outer, outLeft ? inner : outer, outLeft ? outer : inner]
  }
  const at = (s: number): Pt => [w.a[0] + d[0] * s, w.a[1] + d[1] * s]
  const piece = (s0: number, s1: number, h0: number, h1: number, solid: boolean) => {
    if (s1 - s0 < 0.002 || h1 - h0 < 0.002) return
    g.add(planBox(at((s0 + s1) / 2), d, s1 - s0, t, z0 + h0, z0 + h1, materials, `Wall ${w.id}`))
    if (solid) solids.push({ a: at(s0), b: at(s1), t, level: w.level })
  }
  let s = -ext0
  for (const { o, s: gs, e: ge } of gaps(b, w)) {
    piece(s, gs, 0, H, true)
    if (o.type === 'window') { piece(gs, ge, 0, o.sill, true); piece(gs, ge, o.sill + o.height, H, false) }
    else piece(gs, ge, o.height, H, false)
    if (o.arch) g.add(archFill(w, o, z0, materials))
    if (o.type === 'window' || o.type === 'garage-door') solids.push({ a: at(gs), b: at(ge), t, level: w.level })
    g.add(buildOpening(b, w, o, z0))
    s = Math.max(s, ge)
  }
  piece(s, len + ext1, 0, H, true)
  return g
}

/** Local frame on a wall: u along a→b from a, v absolute height, n across (left normal). */
function wallFrame(w: Wall) {
  const d = wallDir(w)
  const ex = new THREE.Vector3(d[0], 0, -d[1]), ey = new THREE.Vector3(0, 1, 0), ez = new THREE.Vector3().crossVectors(ex, ey)
  const m = new THREE.Matrix4().makeBasis(ex, ey, ez); m.setPosition(w.a[0], 0, -w.a[1])
  // ez is the plan's right normal: across = −(left-normal offset).
  return m
}
function shapeMesh(shape: THREE.Shape, depth: number, material: THREE.Material | THREE.Material[], m: THREE.Matrix4, u: number, v: number, n: number, name: string) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 24 })
  geo.translate(u, v, n)
  const mesh = new THREE.Mesh(geo, material); mesh.applyMatrix4(m); mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = name
  return mesh
}
/** Wall between the arched head and the square top of an arched opening. */
function archFill(w: Wall, o: Opening, z0: number, material: THREE.Material | THREE.Material[]) {
  const r = o.width / 2, top = z0 + o.sill + o.height, spring = top - r
  const s = new THREE.Shape(); s.moveTo(-r, 0); s.lineTo(-r, r); s.lineTo(r, r); s.lineTo(r, 0); s.absarc(0, 0, r, 0, Math.PI, false)
  return shapeMesh(s, w.thickness, material, wallFrame(w), o.at, spring, -w.thickness / 2, `Wall ${w.id} arch`)
}

function buildOpening(b: Building, w: Wall, o: Opening, z0: number) {
  const g = new THREE.Group(); g.name = `${o.type} ${o.id}`
  const d = wallDir(w), n: Pt = [-d[1], d[0]], t = w.thickness
  const M = b.materials
  const frameMat = finishMaterial(b.finishes.frame ?? (/^#[0-5]/.test(M.frame) ? 'charcoal' : 'smooth'), M.frame)
  const glass = finishMaterial('glass')
  const s = o.at - o.width / 2, e = o.at + o.width / 2
  const P = (along: number, across = 0): Pt => [w.a[0] + d[0] * along + n[0] * across, w.a[1] + d[1] * along + n[1] * across]
  const fw = 0.06 // frame width
  const bot = z0 + o.sill, top = z0 + o.sill + o.height
  const wf = wallFrame(w)
  const outN = w.exterior ? -outsideSign(b, w) : 0 // across axis of wallFrame is the right normal
  if (o.type === 'opening') return g
  // Frame (follows a round head when arched) and, outside, a light surround and a sill.
  const ring = openingShape(o.width, o.height, !!o.arch, 0); ring.holes.push(openingShape(o.width, o.height, !!o.arch, fw))
  g.add(shapeMesh(ring, 0.09, frameMat, wf, o.at, bot, -0.045, `${g.name} frame`))
  if (w.exterior) {
    const sur = openingShape(o.width + 0.28, o.height + 0.14, !!o.arch, 0); sur.holes.push(openingShape(o.width, o.height, !!o.arch, 0))
    const face = outN * (t / 2) + (outN > 0 ? 0 : -0.03)
    g.add(shapeMesh(sur, 0.03, finishMaterial('smooth', '#f7f4ee'), wf, o.at, bot - (o.type === 'window' ? 0.07 : 0), face, `${g.name} surround`))
    if (o.type === 'window') g.add(planBox(P(o.at, -outN * (t / 2)), d, o.width + 0.2, 0.16, bot - 0.06, bot, finishMaterial('charcoal'), `${g.name} sill`))
  }
  if (o.type === 'window') {
    g.add(shapeMesh(openingShape(o.width, o.height, !!o.arch, fw), 0.02, glass, wf, o.at, bot, -0.01, `${g.name} glass`))
    const spring = o.arch ? o.height - o.width / 2 : o.height - fw
    const nm = o.mullions ?? (o.width > 1.3 ? Math.round(o.width / 0.8) - 1 : 0)
    for (let k = 1; k <= nm; k++) { const u = s + k * o.width / (nm + 1); g.add(planBox(P(u), d, 0.04, 0.07, bot + fw, top - (o.arch ? fw : fw), frameMat, `${g.name} mullion`)) }
    if (o.transom || o.arch) g.add(planBox(P(o.at), d, o.width - fw * 2, 0.07, bot + spring - 0.02, bot + spring + 0.02, frameMat, `${g.name} transom`))
    return g
  }
  if (o.arch) g.add(shapeMesh((() => { const r = o.width / 2 - fw, sh = new THREE.Shape(); sh.moveTo(r, 0); sh.absarc(0, 0, r, 0, Math.PI, false); sh.lineTo(r, 0); return sh })(), 0.02, glass, wf, o.at, top - o.width / 2, -0.01, `${g.name} fanlight`))
  const doorTop = o.arch ? top - o.width / 2 : top - fw
  if (o.type === 'sliding-door') {
    const m = o.width * 0.55
    g.add(planBox(P(s + m / 2, 0.03), d, m, 0.03, bot, doorTop, glass, g.name), planBox(P(e - m / 2, -0.03), d, m, 0.03, bot, doorTop, glass, g.name))
    for (const [c, off] of [[s + m - 0.025, 0.03], [e - m + 0.025, -0.03]] as const) g.add(planBox(P(c, off), d, 0.05, 0.05, bot, doorTop, frameMat, g.name))
    return g
  }
  if (o.type === 'garage-door') {
    for (let v = bot + 0.02; v < doorTop - 0.05; v += 0.5) g.add(planBox(P(o.at), d, o.width - fw * 2, 0.05, v, Math.min(doorTop, v + 0.48), finishMaterial('metal', '#c9ccd1'), g.name))
    return g
  }
  // Swing doors, shown open at 90° as on the plan.
  const sw = o.swing === 'right' ? -1 : 1
  const leaves: { hinge: number; dirSign: number }[] = o.type === 'double-door' ? [{ hinge: s + fw, dirSign: 1 }, { hinge: e - fw, dirSign: -1 }] : o.hinge === 'end' ? [{ hinge: e - fw, dirSign: -1 }] : [{ hinge: s + fw, dirSign: 1 }]
  const leafW = o.type === 'double-door' ? (o.width - fw * 2) / 2 : o.width - fw * 2
  const doorMat = finishMaterial('wood', M.door)
  for (const { hinge } of leaves) {
    const h = P(hinge, sw * (t / 2))
    const c: Pt = [h[0] + n[0] * sw * leafW / 2, h[1] + n[1] * sw * leafW / 2]
    g.add(planBox(c, n, leafW, 0.045, bot, doorTop, doorMat, g.name))
    const handle = planBox([c[0] + n[0] * sw * (leafW / 2 - 0.08), c[1] + n[1] * sw * (leafW / 2 - 0.08)], n, 0.12, 0.08, bot + 1.0, bot + 1.03, finishMaterial('metal'), g.name)
    g.add(handle)
  }
  return g
}

function buildRoof(b: Building) {
  const top = [...b.levels].sort((x, y) => y.elevation - x.elevation)[0]
  const walls = b.walls.filter(w => w.level === top.id)
  if (!walls.length) return null
  const z = top.elevation + Math.max(...walls.map(w => wallHeight(b, w)))
  const roofMat = finishMaterial(b.finishes.roof ?? (b.roof.type === 'flat' ? 'concrete' : 'roof-tile'), b.roof.material || b.materials.roof)
  const ov = b.roof.overhang
  const bb = buildingBounds(b, top.id)
  const outline: Pt[] = b.roof.outline ?? [[bb.minX, bb.minY], [bb.maxX, bb.minY], [bb.maxX, bb.maxY], [bb.minX, bb.maxY]]
  const g = new THREE.Group(); g.name = 'Roof'
  const isRect = outline.length === 4 && outline.every((p, i) => { const q = outline[(i + 1) % 4]; return Math.abs(p[0] - q[0]) < 0.01 || Math.abs(p[1] - q[1]) < 0.01 })
  if (b.roof.type === 'flat' || !isRect) {
    // Flat slab following the outline, pushed out by the overhang, with a low parapet.
    const grown = growPolygon(outline, ov)
    const shape = new THREE.Shape(grown.map(p => new THREE.Vector2(p[0], p[1])))
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.3, bevelEnabled: false })
    geo.rotateX(-Math.PI / 2)
    const slab = new THREE.Mesh(geo, finishMaterial('smooth', '#f2efe8'))
    slab.position.y = z; slab.castShadow = true; slab.receiveShadow = true; slab.name = 'Roof'
    g.add(slab)
    for (let i = 0; i < grown.length; i++) {
      const a = grown[i], c = grown[(i + 1) % grown.length], len = Math.hypot(c[0] - a[0], c[1] - a[1])
      if (len < 0.05) continue
      const dir: Pt = [(c[0] - a[0]) / len, (c[1] - a[1]) / len]
      g.add(planBox([(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], dir, len + 0.15, 0.15, z + 0.3, z + 0.75, finishMaterial(b.finishes.exteriorWall ?? 'plaster', b.materials.exteriorWall), 'Roof parapet'))
      g.add(planBox([(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], dir, len + 0.2, 0.2, z + 0.75, z + 0.8, finishMaterial('charcoal'), 'Parapet coping'))
    }
    return g
  }
  const xs = outline.map(p => p[0]), ys = outline.map(p => p[1])
  const x0 = Math.min(...xs) - ov, x1 = Math.max(...xs) + ov, y0 = Math.min(...ys) - ov, y1 = Math.max(...ys) + ov
  const alongX = b.roof.ridge ? b.roof.ridge === 'x' : (x1 - x0) >= (y1 - y0)
  const span = alongX ? (y1 - y0) / 2 : (x1 - x0) / 2
  const rise = Math.tan(b.roof.pitch * Math.PI / 180) * span
  const V = (x: number, y: number, h: number) => new THREE.Vector3(x, h, -y)
  const tris: THREE.Vector3[] = []
  const quad = (a: THREE.Vector3, b2: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => tris.push(a, b2, c, a, c, d)
  const z1 = z + rise
  if (b.roof.type === 'gable') {
    if (alongX) {
      const ym = (y0 + y1) / 2
      quad(V(x0, y0, z), V(x1, y0, z), V(x1, ym, z1), V(x0, ym, z1))
      quad(V(x1, y1, z), V(x0, y1, z), V(x0, ym, z1), V(x1, ym, z1))
      tris.push(V(x0, y1, z), V(x0, y0, z), V(x0, ym, z1), V(x1, y0, z), V(x1, y1, z), V(x1, ym, z1))
    } else {
      const xm = (x0 + x1) / 2
      quad(V(x1, y0, z), V(x1, y1, z), V(xm, y1, z1), V(xm, y0, z1))
      quad(V(x0, y1, z), V(x0, y0, z), V(xm, y0, z1), V(xm, y1, z1))
      tris.push(V(x0, y0, z), V(x1, y0, z), V(xm, y0, z1), V(x1, y1, z), V(x0, y1, z), V(xm, y1, z1))
    }
  } else { // hip
    if (alongX) {
      const ym = (y0 + y1) / 2, ra = x0 + span, rb = x1 - span
      const [l, r] = ra < rb ? [ra, rb] : [(x0 + x1) / 2, (x0 + x1) / 2]
      quad(V(x0, y0, z), V(x1, y0, z), V(r, ym, z1), V(l, ym, z1))
      quad(V(x1, y1, z), V(x0, y1, z), V(l, ym, z1), V(r, ym, z1))
      tris.push(V(x0, y1, z), V(x0, y0, z), V(l, ym, z1), V(x1, y0, z), V(x1, y1, z), V(r, ym, z1))
    } else {
      const xm = (x0 + x1) / 2, ra = y0 + span, rb = y1 - span
      const [l, r] = ra < rb ? [ra, rb] : [(y0 + y1) / 2, (y0 + y1) / 2]
      quad(V(x1, y0, z), V(x1, y1, z), V(xm, r, z1), V(xm, l, z1))
      quad(V(x0, y1, z), V(x0, y0, z), V(xm, l, z1), V(xm, r, z1))
      tris.push(V(x0, y0, z), V(x1, y0, z), V(xm, l, z1), V(x1, y1, z), V(x0, y1, z), V(xm, r, z1))
    }
  }
  const geo = new THREE.BufferGeometry().setFromPoints(tris)
  geo.computeVertexNormals()
  const mesh = new THREE.Mesh(geo, roofMat); mesh.castShadow = true; mesh.name = 'Roof'
  g.add(mesh)
  // Soffit closing the underside of the overhang.
  const soffit = planBox([(x0 + x1) / 2, (y0 + y1) / 2], [1, 0], x1 - x0, y1 - y0, z - 0.05, z, finishMaterial('smooth', '#f1efea'), 'Roof soffit')
  g.add(soffit)
  return g
}

/** Pushes every edge of a polygon outward by d (works for convex and right-angled outlines). */
export function growPolygon(p: Pt[], d: number): Pt[] {
  if (!d) return p
  let area = 0
  for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; area += a[0] * c[1] - c[0] * a[1] }
  const ccw = area > 0 ? 1 : -1, n = p.length
  const lines = p.map((a, i) => {
    const c = p[(i + 1) % n], len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1
    const dir: Pt = [(c[0] - a[0]) / len, (c[1] - a[1]) / len]
    const out: Pt = [dir[1] * ccw, -dir[0] * ccw]
    return { p: [a[0] + out[0] * d, a[1] + out[1] * d] as Pt, d: dir }
  })
  return lines.map((l2, i) => {
    const l1 = lines[(i + n - 1) % n]
    const den = l1.d[0] * l2.d[1] - l1.d[1] * l2.d[0]
    if (Math.abs(den) < 1e-6) return l2.p
    const s = ((l2.p[0] - l1.p[0]) * l2.d[1] - (l2.p[1] - l1.p[1]) * l2.d[0]) / den
    return [l1.p[0] + l1.d[0] * s, l1.p[1] + l1.d[1] * s] as Pt
  })
}

// ---- furniture ----
const WOOD = '#9b6b45', LIGHTWOOD = '#c8a27a', FABRIC = '#8d939c', LINEN = '#eeeae3', WHITE = '#f7f7f5', DARK = '#2f3237', STONE = '#d9d4cc', METAL = '#b8bcc2'
function buildFurniture(b: Building, f: Furniture) {
  const lv = levelOf(b, f.level), z = lv.elevation
  const g = new THREE.Group(); g.name = `${f.type} ${f.id}`
  const a = (f.rotation || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a)
  const dirU: Pt = [ca, sa]
  const P = (u: number, v: number): Pt => [f.x + u * ca - v * sa, f.y + u * sa + v * ca]
  // Box from local (u0..u1, v0..v1, h0..h1).
  const B = (u0: number, v0: number, u1: number, v1: number, h0: number, h1: number, color: string, o: { rough?: number; metal?: number; opacity?: number } = {}) =>
    g.add(planBox(P((u0 + u1) / 2, (v0 + v1) / 2), dirU, u1 - u0, v1 - v0, z + h0, z + h1, mat(color, o), g.name))
  const hw = f.w / 2, hd = f.d / 2, t = f.type
  const legs = (h: number, inset = 0.05, s = 0.05, color = WOOD) => { for (const [u, v] of [[-hw + inset, -hd + inset], [hw - inset, -hd + inset], [hw - inset, hd - inset], [-hw + inset, hd - inset]]) B(u - s / 2, v - s / 2, u + s / 2, v + s / 2, 0, h, color) }
  if (/bed/.test(t)) {
    B(-hw, -hd, hw, hd, 0.1, 0.32, WOOD); B(-hw + 0.03, -hd + 0.03, hw - 0.03, hd - 0.08, 0.32, 0.55, LINEN)
    B(-hw, hd - 0.08, hw, hd, 0.1, 1.1, WOOD)
    const pw = f.w > 1.3 ? (f.w - 0.3) / 2 : f.w - 0.2
    if (f.w > 1.3) { B(-hw + 0.1, hd - 0.6, -hw + 0.1 + pw, hd - 0.15, 0.55, 0.68, WHITE); B(hw - 0.1 - pw, hd - 0.6, hw - 0.1, hd - 0.15, 0.55, 0.68, WHITE) }
    else B(-hw + 0.1, hd - 0.6, hw - 0.1, hd - 0.15, 0.55, 0.68, WHITE)
    B(-hw + 0.02, -hd + 0.02, hw - 0.02, hd - 0.9, 0.55, 0.6, '#b9c4cf')
  } else if (/sofa|couch/.test(t)) {
    B(-hw, -hd, hw, hd, 0.08, 0.42, FABRIC); B(-hw, hd - 0.2, hw, hd, 0.42, 0.82, FABRIC)
    B(-hw, -hd, -hw + 0.18, hd, 0.42, 0.62, FABRIC); B(hw - 0.18, -hd, hw, hd, 0.42, 0.62, FABRIC)
  } else if (/armchair/.test(t)) {
    B(-hw, -hd, hw, hd, 0.08, 0.42, FABRIC); B(-hw, hd - 0.15, hw, hd, 0.42, 0.85, FABRIC)
  } else if (/chair/.test(t)) {
    B(-hw, -hd, hw, hd, 0.42, 0.46, WOOD); B(-hw, hd - 0.04, hw, hd, 0.46, 0.9, WOOD); legs(0.42, 0.03, 0.035)
  } else if (/dining/.test(t)) {
    B(-hw, -hd, hw, hd, 0.71, 0.75, LIGHTWOOD); legs(0.71, 0.08, 0.06)
    const n = Math.max(1, Math.round(f.w / 0.65))
    for (let i = 0; i < n; i++) {
      const u = -hw + f.w * (i + 0.5) / n
      for (const side of [1, -1]) {
        const v0 = side > 0 ? hd + 0.05 : -hd - 0.45, v1 = v0 + 0.4
        B(u - 0.2, v0, u + 0.2, v1, 0.42, 0.46, WOOD)
        const back = side > 0 ? [v1 - 0.04, v1] : [v0, v0 + 0.04]
        B(u - 0.2, back[0], u + 0.2, back[1], 0.46, 0.88, WOOD)
      }
    }
  } else if (/coffee/.test(t)) {
    B(-hw, -hd, hw, hd, 0.32, 0.4, LIGHTWOOD); legs(0.32, 0.05, 0.04, DARK)
  } else if (/desk|table/.test(t)) {
    B(-hw, -hd, hw, hd, 0.72, 0.75, LIGHTWOOD); legs(0.72, 0.04, 0.04, DARK)
  } else if (/wardrobe|closet/.test(t)) {
    B(-hw, -hd, hw, hd, 0, f.h ?? 2.3, '#e8e2d8', { rough: 0.6 })
    const n = Math.max(2, Math.round(f.w / 0.5))
    for (let i = 1; i < n; i++) { const u = -hw + f.w * i / n; B(u - 0.005, -hd - 0.005, u + 0.005, -hd, 0.05, (f.h ?? 2.3) - 0.05, '#bdb5a8') }
  } else if (/kitchen|counter|worktop|island/.test(t)) {
    B(-hw, -hd, hw, hd, 0.1, 0.87, '#f2f0ec', { rough: 0.5 }); B(-hw, -hd, hw, hd, 0, 0.1, DARK)
    B(-hw - 0.01, -hd - 0.02, hw + 0.01, hd, 0.87, 0.91, STONE, { rough: 0.3 })
    if (!/island/.test(t) && f.w > 1.6) {
      B(-hw, hd - 0.35, hw, hd, 1.45, 2.2, '#f2f0ec', { rough: 0.5 })
      B(0.6, -0.15, 1.1, 0.15, 0.91, 0.915, DARK, { metal: 0.6, rough: 0.3 })
      B(-0.8, -0.18, -0.3, 0.18, 0.88, 0.91, METAL, { metal: 0.8, rough: 0.2 })
    }
  } else if (/wc|toilet/.test(t)) {
    B(-hw * 0.7, -hd, hw * 0.7, hd - 0.18, 0, 0.4, WHITE, { rough: 0.2 }); B(-hw, hd - 0.18, hw, hd, 0, 0.8, WHITE, { rough: 0.2 })
  } else if (/tub/.test(t) || /^bath$/.test(t) || /bathtub/.test(t)) {
    B(-hw, -hd, hw, hd, 0, 0.55, WHITE, { rough: 0.2 }); B(-hw + 0.08, -hd + 0.08, hw - 0.08, hd - 0.08, 0.55, 0.56, '#bfdbe6', { rough: 0.1 })
  } else if (/shower/.test(t)) {
    B(-hw, -hd, hw, hd, 0, 0.05, WHITE, { rough: 0.3 }); B(-hw, -hd, hw, -hd + 0.01, 0.05, 2.0, '#cfe3ea', { opacity: 0.3, rough: 0.05 })
    B(-0.08, hd - 0.05, 0.08, hd, 1.9, 2.0, METAL, { metal: 0.8 })
  } else if (/sink|basin|vanity/.test(t)) {
    B(-hw, -hd, hw, hd, 0.25, 0.82, LIGHTWOOD); B(-hw, -hd, hw, hd, 0.82, 0.86, WHITE, { rough: 0.2 })
    B(-hw + 0.01, hd - 0.02, hw - 0.01, hd, 1.1, 1.8, '#dfe9ee', { rough: 0.05, metal: 0.6 })
  } else if (/tv/.test(t)) {
    B(-hw, -hd, hw, hd, 0.05, 0.5, DARK); B(-Math.min(hw, 0.75), -0.03, Math.min(hw, 0.75), 0.0, 0.7, 1.55, '#111214', { rough: 0.2 })
  } else if (/plant|tree/.test(t)) {
    const big = /tree/.test(t)
    B(-0.18, -0.18, 0.18, 0.18, 0, 0.4, '#a56f4d')
    const s = new THREE.Mesh(new THREE.SphereGeometry(Math.min(hw, hd) * (big ? 1 : 0.9), 14, 10), mat('#5f8f4e'))
    const c = P(0, 0); s.position.set(c[0], z + (big ? 2.6 : 0.9), -c[1]); s.castShadow = true; s.name = g.name; g.add(s)
    if (big) B(-0.08, -0.08, 0.08, 0.08, 0.4, 2.2, '#6b4a33')
  } else if (/car/.test(t)) {
    if (/parking/.test(t)) B(-hw, -hd, hw, hd, 0, 0.02, '#bdbab4')
    else { B(-hw + 0.05, -hd, hw - 0.05, hd, 0.25, 0.85, '#4b6a88', { rough: 0.3, metal: 0.5 }); B(-hw + 0.15, -hd + 0.9, hw - 0.15, hd - 1.2, 0.85, 1.4, '#22303d', { rough: 0.1, metal: 0.3 }) }
  } else if (/stair/.test(t)) {
    const n = Math.max(3, Math.round(f.d / 0.28)), rise = (f.h ?? lv.height) / n
    for (let i = 0; i < n; i++) B(-hw, -hd + f.d * i / n, hw, -hd + f.d * (i + 1) / n, 0, rise * (i + 1), STONE)
  } else if (/pool/.test(t)) {
    B(-hw, -hd, hw, hd, -0.02, 0.02, '#4fb3d9', { rough: 0.05, metal: 0.1 })
    B(-hw - 0.3, -hd - 0.3, hw + 0.3, -hd, 0, 0.05, STONE); B(-hw - 0.3, hd, hw + 0.3, hd + 0.3, 0, 0.05, STONE)
  } else if (/rug|carpet/.test(t)) {
    B(-hw, -hd, hw, hd, 0.005, 0.02, '#c7bba8')
  } else {
    B(-hw, -hd, hw, hd, 0, f.h ?? 0.8, LIGHTWOOD)
  }
  return g
}
