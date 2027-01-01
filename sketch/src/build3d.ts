// Builds a three.js scene graph from the building model.
// Plan (x, y) and height h map to three.js (x, h, -y).
import * as THREE from 'three'
import type { Building, Opening, Pt, Room, Wall } from './model'
import { centroid, pointInPolygon } from './model'
import { buildingBounds, isJoined, levelOf, wallDir, wallHeight, wallLength } from './model'
import { gaps, outsideSign } from './plan2d'
import { finishMaterial, worldUVs } from './finishes'
import { buildDetails, openingShape } from './details3d'
import { stairPlan, stairVoids } from './stairs'
import { buildFurniture, downlights } from './furniture3d'
import { buildCeiling, buildSkirting } from './ceilings3d'
import { DEFAULT_MATERIALS } from './model'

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


/** door: the opening id of a door leaf, which only blocks the walker while that door is closed.
 * slide: a sliding door, which starts closed (swing doors start open, as on the plan). */
export interface WallSolid { a: Pt; b: Pt; t: number; level: string; door?: string; slide?: boolean; /** Height of the wall's top above its floor. */ top?: number }

/** Panels of a sliding door along its opening: [from, to, track, travel]. Travel 0 = fixed glass.
 * Wide doors part in the middle; narrower ones slide one panel over the other. */
function slidingPanels(width: number): [number, number, number, number][] {
  if (width > 3) { const q = width / 4, lap = 0.05; return [[0, q + lap, 1, 0], [q, 2 * q, -1, -q], [2 * q, 3 * q, -1, q], [3 * q - lap, width, 1, 0]] }
  return [[0, width * 0.55, 1, 0], [width * 0.45, width, -1, -width * 0.45]]
}

export function buildScene(b: Building, opts: BuildOpts = {}) {
  const root = new THREE.Group(); root.name = b.name || 'Building'
  const solids: WallSolid[] = [] // for walk-mode collisions
  const M = b.materials
  const levels = [...b.levels].sort((x, y) => x.elevation - y.elevation).filter((_, i) => opts.maxLevel == null || i <= opts.maxLevel)
  const levelIds = new Set(levels.map(l => l.id))
  root.userData.lights = []

  for (const w of b.walls.filter(w => levelIds.has(w.level))) root.add(buildWall(b, w, solids))
  // Openings for staircases: cut from the floor they arrive on and from the ceiling below.
  const holesIn = (poly: Pt[], voids: Pt[][]) => voids.filter(v => v.every(p => pointInPolygon(p, poly))).map(v => new THREE.Path(v.map(p => new THREE.Vector2(p[0], p[1]))))
  const voidsBelow = (levelId: string) => b.details.filter(d => d.type === 'stair' && d.level === levelId).map(d => stairPlan(b, d)).filter(sp => sp?.top).map(sp => sp!.footprint)
  // A staircase built in parts (a flight to a landing, then another from it) climbs through an open well wider than its flights:
  // there the floor above is drawn from its rooms and walls, not as one plate across the whole house.
  const plans = b.details.filter(d => d.type === 'stair').map(d => stairPlan(b, d)).filter(sp => !!sp).map(sp => sp!)
  const inParts = (sp: typeof plans[number]) => !sp.reaches || sp.z0 > 0.3
  const wellAbove = (levelId: string) => plans.some(sp => sp.top === levelId && inParts(sp))
  const openTo = (r: Room) => plans.some(sp => sp.bottom === r.level && inParts(sp) && sp.footprint.some((p, i, a) => { const q = a[(i + 2) % a.length]; return pointInPolygon([p[0] * 0.8 + q[0] * 0.2, p[1] * 0.8 + q[1] * 0.2], r.polygon) }))
    || (plans.some(sp => sp.bottom === r.level && inParts(sp)) && b.details.some(d => d.type === 'slab' && d.level === r.level && d.polygon && (d.z ?? 0) > 1.8 && (d.z ?? 0) < levelOf(b, r.level).height && pointInPolygon(centroid(r.polygon), d.polygon)))
  for (const r of b.rooms.filter(r => levelIds.has(r.level))) {
    const lv = levelOf(b, r.level)
    const shape = new THREE.Shape(r.polygon.map(p => new THREE.Vector2(p[0], p[1])))
    shape.holes.push(...holesIn(r.polygon, stairVoids(b, r.level)))
    const ff = r.finish ?? b.finishes.floor ?? 'wood'
    const floor = new THREE.Mesh(new THREE.ShapeGeometry(shape), finishMaterial(ff, r.floor || (M.floor !== DEFAULT_MATERIALS.floor || ff === 'wood' ? M.floor : undefined)))
    floor.geometry.rotateX(-Math.PI / 2)
    floor.position.y = lv.elevation + 0.005
    floor.receiveShadow = true; floor.name = `Floor ${r.name}`
    root.add(floor)
    if (opts.ceilings && !openTo(r)) buildCeiling(b, r, root, root.userData.lights, voidsBelow(r.level))
    if (r.skirting) buildSkirting(b, r, root)
  }
  // Inside views hide the roof, and an open stairwell belongs to no room: close it above with a plain ceiling, or the sky shows.
  const topLevel = levels[levels.length - 1]
  if (opts.ceilings && topLevel && levels.length > 1 && wellAbove(topLevel.id)) {
    const bb = buildingBounds(b, topLevel.id), h = topLevel.elevation + topLevel.height
    if (isFinite(bb.minX)) { const c = planBox([(bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2], [1, 0], bb.maxX - bb.minX, bb.maxY - bb.minY, h, h + 0.05, finishMaterial('smooth', '#fbfaf7'), 'Ceiling stairwell'); c.castShadow = false; root.add(c) }
  }
  // Slabs between levels and a plinth under the ground floor.
  for (const [i, lv] of levels.entries()) {
    const bb = buildingBounds(b, lv.id)
    if (!isFinite(bb.minX)) continue
    const voids = i ? stairVoids(b, lv.id) : []
    if (i && wellAbove(lv.id) && b.rooms.some(r => r.level === lv.id)) {
      const mat = finishMaterial('smooth', '#f4f1ea')
      const add = (m: THREE.Mesh) => { m.name = `Slab ${lv.name}`; m.castShadow = false; root.add(m) }
      for (const r of b.rooms.filter(r => r.level === lv.id)) {
        const sh = new THREE.Shape(r.polygon.map(p => new THREE.Vector2(p[0], p[1]))); sh.holes.push(...holesIn(r.polygon, voids))
        const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.25, bevelEnabled: false }); geo.rotateX(-Math.PI / 2); geo.translate(0, lv.elevation - 0.25, 0)
        add(new THREE.Mesh(geo, mat))
      }
      for (const w of b.walls.filter(w => w.level === lv.id)) { const L = wallLength(w); add(planBox([(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2], wallDir(w), L + w.thickness, w.thickness + 0.02, lv.elevation - 0.3, lv.elevation + 0.002, mat, 'Slab')) }
      continue
    }
    let slab: THREE.Mesh
    if (voids.length) {
      const g = 0.05, rect: Pt[] = [[bb.minX - g, bb.minY - g], [bb.maxX + g, bb.minY - g], [bb.maxX + g, bb.maxY + g], [bb.minX - g, bb.maxY + g]]
      const sh = new THREE.Shape(rect.map(p => new THREE.Vector2(p[0], p[1]))); sh.holes.push(...holesIn(rect, voids))
      const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.25, bevelEnabled: false }); geo.rotateX(-Math.PI / 2); geo.translate(0, lv.elevation - 0.25, 0)
      slab = new THREE.Mesh(geo, finishMaterial('smooth', '#f4f1ea')); slab.name = `Slab ${lv.name}`
    } else slab = planBox([(bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2], [1, 0], bb.maxX - bb.minX + (i ? 0.1 : 0.4), bb.maxY - bb.minY + (i ? 0.1 : 0.4), i ? lv.elevation - 0.25 : Math.min(lv.elevation - 0.35, -0.02), lv.elevation, i ? finishMaterial('smooth', '#f4f1ea') : finishMaterial('granite', '#8b8781'), i ? `Slab ${lv.name}` : 'Plinth')
    slab.castShadow = false
    root.add(slab)
  }
  if (opts.furniture !== false) for (const f of b.furniture.filter(f => levelIds.has(f.level))) root.add(buildFurniture(b, f, root.userData.lights))
  if (opts.ceilings) downlights(b, levelIds, root)
  if (opts.roof !== false && b.roof.type !== 'none' && (opts.maxLevel == null || opts.maxLevel >= b.levels.length - 1)) {
    const roof = buildRoof(b); if (roof) root.add(roof)
  }
  // What stands on the roof (tanks, solar panels, fascia) goes away with it, and is not left floating over a single floor.
  const roofOff = (opts.roof === false && !opts.ceilings) || (opts.maxLevel != null && opts.maxLevel < b.levels.length - 1)
  if (b.details?.length) buildDetails(b, root, levelIds, opts.roof !== false, roofOff ? roofBase(b) : Infinity)
  worldUVs(root)
  return { root, solids }
}

function buildWall(b: Building, w: Wall, solids: WallSolid[]) {
  const g = new THREE.Group(); g.name = `Wall ${w.id}`; g.userData.wall = w.id
  const lv = levelOf(b, w.level), z0 = lv.elevation, H = wallHeight(b, w)
  const d = wallDir(w), len = wallLength(w), t = w.thickness, ht = t / 2
  const ext0 = isJoined(b, w, w.a) ? ht : 0, ext1 = isJoined(b, w, w.b) ? ht : 0
  const M = b.materials
  const inner = finishMaterial(b.finishes.interiorWall ?? 'smooth', M.interiorWall)
  const outFinish = w.finish ?? b.finishes.exteriorWall ?? 'plaster'
  let materials: THREE.Material | THREE.Material[] = w.exterior ? finishMaterial(outFinish, w.material || (w.finish ? undefined : M.exteriorWall)) : finishMaterial(w.finish ?? b.finishes.interiorWall ?? 'smooth', w.material || M.interiorWall)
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
    if (solid) solids.push({ a: at(s0), b: at(s1), t, level: w.level, top: H })
  }
  let s = -ext0
  for (const { o, s: gs, e: ge } of gaps(b, w)) {
    piece(s, gs, 0, H, true)
    if (o.type === 'window') { piece(gs, ge, 0, o.sill, true); piece(gs, ge, o.sill + o.height, H, false) }
    else piece(gs, ge, o.height, H, false)
    if (o.arch) g.add(archFill(w, o, z0, materials))
    if (o.type === 'window' || o.type === 'garage-door') solids.push({ a: at(gs), b: at(ge), t, level: w.level, top: H })
    else if (o.type === 'sliding-door') {
      // Fixed glass always blocks; the moving panels block only while the door is closed.
      const o0 = o.at - o.width / 2
      for (const [p0, p1, , travel] of slidingPanels(o.width)) solids.push({ a: at(o0 + p0), b: at(o0 + p1), t: 0.06, level: w.level, top: H, ...(travel ? { door: o.id, slide: true } : {}) })
    } else if (o.type !== 'opening') solids.push({ a: at(gs), b: at(ge), t, level: w.level, top: H, door: o.id })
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
  const g = new THREE.Group(); g.name = `${o.type} ${o.id}`; g.userData.opening = o.id
  const d = wallDir(w), n: Pt = [-d[1], d[0]], t = w.thickness
  const M = b.materials
  const frameMat = finishMaterial(b.finishes.frame ?? (/^#[0-5]/.test(M.frame) ? 'charcoal' : 'smooth'), M.frame)
  const glass = finishMaterial('glass', '#6f8791', { opacity: 0.4 }) // clear enough to see the rooms behind it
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
    for (const [p0, p1, track, travel] of slidingPanels(o.width)) {
      const off = track * 0.03, pw = p1 - p0
      const panel = new THREE.Group(); panel.name = `${g.name} panel`
      panel.add(planBox(P(s + (p0 + p1) / 2, off), d, pw, 0.03, bot, doorTop, glass, g.name))
      for (const c of [p0 + 0.025, p1 - 0.025]) panel.add(planBox(P(s + c, off), d, 0.05, 0.05, bot, doorTop, frameMat, g.name))
      // A click anywhere on the door slides the moving panels along the track and back.
      panel.userData.door = { id: o.id, slide: new THREE.Vector3(d[0] * travel, 0, -d[1] * travel) }
      g.add(panel)
    }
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
  for (const { hinge, dirSign } of leaves) {
    const h = P(hinge, sw * (t / 2))
    const c: Pt = [h[0] + n[0] * sw * leafW / 2, h[1] + n[1] * sw * leafW / 2]
    // Each leaf hangs on a pivot at its hinge, so a click can swing it shut and open again.
    const pivot = new THREE.Group(); pivot.name = `${g.name} leaf`; pivot.position.set(h[0], 0, -h[1])
    const leaf = planBox(c, n, leafW, 0.045, bot, doorTop, doorMat, g.name)
    const handle = planBox([c[0] + n[0] * sw * (leafW / 2 - 0.08), c[1] + n[1] * sw * (leafW / 2 - 0.08)], n, 0.12, 0.08, bot + 1.0, bot + 1.03, finishMaterial('metal'), g.name)
    for (const m of [leaf, handle]) { m.position.sub(pivot.position); pivot.add(m) }
    const open = new THREE.Vector3(n[0] * sw, 0, -n[1] * sw), shut = new THREE.Vector3(d[0] * dirSign, 0, -d[1] * dirSign)
    pivot.userData.door = { id: o.id, shut: new THREE.Quaternion().setFromUnitVectors(open, shut) }
    g.add(pivot)
  }
  return g
}

/** Height where the roof sits: the top of the highest floor's walls. */
function roofBase(b: Building): number {
  const top = [...b.levels].sort((x, y) => y.elevation - x.elevation)[0], walls = b.walls.filter(w => w.level === top?.id)
  return walls.length ? top.elevation + Math.max(...walls.map(w => wallHeight(b, w))) : Infinity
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
  // A pitched roof over a house with a small step or notch keeps its slopes and is cut along the outline.
  const clip = !isRect && (b.roof.type === 'hip' || b.roof.type === 'gable') && notched(outline) ? growPolygon(outline, ov) : null
  if (b.roof.type === 'flat' || (!isRect && !clip)) {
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
  const geo = new THREE.BufferGeometry().setFromPoints(clip ? clipTriangles(tris, clip) : tris)
  geo.computeVertexNormals()
  const mesh = new THREE.Mesh(geo, roofMat); mesh.castShadow = true; mesh.name = 'Roof'
  g.add(mesh)
  if (clip) {
    const trim = finishMaterial('smooth', '#f1efea')
    const under = new THREE.ExtrudeGeometry(new THREE.Shape(clip.map(p => new THREE.Vector2(p[0], p[1]))), { depth: 0.05, bevelEnabled: false })
    under.rotateX(-Math.PI / 2)
    const s = new THREE.Mesh(under, trim); s.position.y = z - 0.05; s.name = 'Roof soffit'; g.add(s)
    // Close the cut edges between the soffit and the slope.
    const k = Math.tan(b.roof.pitch * Math.PI / 180), hip = b.roof.type === 'hip'
    const height = (p: Pt) => k * Math.max(0, Math.min(...(hip || !alongX ? [p[0] - x0, x1 - p[0]] : []), ...(hip || alongX ? [p[1] - y0, y1 - p[1]] : [])))
    const face: THREE.Vector3[] = []
    for (let i = 0; i < clip.length; i++) {
      const a = clip[i], c = clip[(i + 1) % clip.length], n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 0.1))
      // The outer sides are already closed by the slopes or the gable ends.
      if ([x0, x1].some(x => Math.abs(a[0] - x) < 0.01 && Math.abs(c[0] - x) < 0.01) || [y0, y1].some(y => Math.abs(a[1] - y) < 0.01 && Math.abs(c[1] - y) < 0.01)) continue
      for (let j = 0; j < n; j++) {
        const at = (t: number): Pt => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t], p = at(j / n), q = at((j + 1) / n), hp = height(p), hq = height(q)
        if (hp < 0.005 && hq < 0.005) continue
        face.push(V(p[0], p[1], z), V(q[0], q[1], z), V(q[0], q[1], z + hq), V(p[0], p[1], z), V(q[0], q[1], z + hq), V(p[0], p[1], z + hp))
      }
    }
    if (face.length) {
      const fg = new THREE.BufferGeometry().setFromPoints(face); fg.computeVertexNormals()
      const m = new THREE.Mesh(fg, finishMaterial('smooth', '#f1efea', { side: THREE.DoubleSide })); m.castShadow = true; m.name = 'Roof edge'; g.add(m)
    }
    return g
  }
  // Soffit closing the underside of the overhang.
  const soffit = planBox([(x0 + x1) / 2, (y0 + y1) / 2], [1, 0], x1 - x0, y1 - y0, z - 0.05, z, finishMaterial('smooth', '#f1efea'), 'Roof soffit')
  g.add(soffit)
  return g
}

/** True when an outline is its bounding rectangle with only a small part (under a quarter) missing. */
function notched(p: Pt[]): boolean {
  let area = 0
  for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; area += a[0] * c[1] - c[0] * a[1] }
  const xs = p.map(q => q[0]), ys = p.map(q => q[1])
  const box = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))
  return p.length > 4 && box > 0 && Math.abs(area) / 2 / box > 0.75
}

/** Keeps only the parts of the triangles that lie inside a plan polygon (heights follow the slopes). */
function clipTriangles(tris: THREE.Vector3[], poly: Pt[]): THREE.Vector3[] {
  const pts = poly.map(p => new THREE.Vector2(p[0], p[1]))
  const cells = THREE.ShapeUtils.triangulateShape(pts, []).map(t => {
    const c = t.map(i => pts[i])
    return (c[1].x - c[0].x) * (c[2].y - c[0].y) - (c[1].y - c[0].y) * (c[2].x - c[0].x) < 0 ? c.reverse() : c
  })
  const out: THREE.Vector3[] = []
  for (let i = 0; i < tris.length; i += 3) for (const c of cells) {
    let part = [tris[i], tris[i + 1], tris[i + 2]]
    for (let e = 0; e < 3 && part.length; e++) {
      const a = c[e], d = c[(e + 1) % 3], side = (v: THREE.Vector3) => (d.x - a.x) * (-v.z - a.y) - (d.y - a.y) * (v.x - a.x)
      const next: THREE.Vector3[] = []
      part.forEach((v, j) => {
        const w = part[(j + 1) % part.length], sv = side(v), sw = side(w)
        if (sv >= 0) next.push(v)
        if ((sv > 0 && sw < 0) || (sv < 0 && sw > 0)) next.push(v.clone().lerp(w, sv / (sv - sw)))
      })
      part = next
    }
    for (let j = 1; j + 1 < part.length; j++) out.push(part[0], part[j], part[j + 1])
  }
  return out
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

