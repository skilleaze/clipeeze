// Builds the architectural and site details (columns, arches, gables, balconies, steps, compound
// walls, paving, trees, cars, lights…) as real geometry. Plan (x, y) and height h map to three (x, h, -y).
import * as THREE from 'three'
import type { Building, Detail, Finish, Pt } from './model'
import { buildingBounds, levelOf, polygonArea, wallDir, wallLength } from './model'
import { finishMaterial } from './finishes'
import { stairPlan, treadQuad } from './stairs'

const V3 = (p: Pt, h: number) => new THREE.Vector3(p[0], h, -p[1])
const len = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1])
const dirOf = (a: Pt, b: Pt): Pt => { const l = len(a, b) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] }
const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]

/** Place a local frame: u along `dir`, v up, n across towards `toward` (+1 = left of dir, −1 = right). Shapes built here must be symmetric in u. */
function frame(origin: Pt, z: number, dir: Pt, toward: 1 | -1) {
  const n: Pt = [-dir[1] * toward, dir[0] * toward]
  // three.js vectors; keep the basis right-handed by flipping u when needed (shapes are symmetric).
  let ex = new THREE.Vector3(dir[0], 0, -dir[1]); const ey = new THREE.Vector3(0, 1, 0), ez = new THREE.Vector3(n[0], 0, -n[1])
  if (new THREE.Vector3().crossVectors(ex, ey).dot(ez) < 0) ex = ex.negate()
  const m = new THREE.Matrix4().makeBasis(ex, ey, ez); m.setPosition(origin[0], z, -origin[1])
  return m
}
function placed(geo: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], m: THREE.Matrix4, name: string) {
  const mesh = new THREE.Mesh(geo, material); mesh.applyMatrix4(m); mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = name; return mesh
}
/** Axis box in a local frame: u0..u1 along, v0..v1 up, n0..n1 across. */
function lbox(m: THREE.Matrix4, u0: number, u1: number, v0: number, v1: number, n0: number, n1: number, material: THREE.Material | THREE.Material[], name: string) {
  const g = new THREE.BoxGeometry(Math.max(0.002, Math.abs(u1 - u0)), Math.max(0.002, Math.abs(v1 - v0)), Math.max(0.002, Math.abs(n1 - n0)))
  g.translate((u0 + u1) / 2, (v0 + v1) / 2, (n0 + n1) / 2)
  return placed(g, material, m, name)
}
const extrude = (shape: THREE.Shape, depth: number) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 28 })
/** Opening outline (rectangle or round-arched), inset by i. */
export function openingShape(w: number, h: number, arched: boolean, i = 0) {
  const s = new THREE.Shape(), hw = w / 2 - i, top = arched ? h - w / 2 : h - i
  s.moveTo(-hw, i); s.lineTo(hw, i); s.lineTo(hw, top)
  if (arched) s.absarc(0, top, hw, 0, Math.PI, false); else s.lineTo(-hw, top)
  s.lineTo(-hw, i); return s
}

export const SITE: string[] = ['paving', 'lawn', 'pool', 'tree', 'palm', 'shrub', 'hedge', 'car', 'fence', 'gate']
const C = { trim: '#f7f4ee', charcoal: '#2f3033', grey: '#cfcbc4' }

export function buildDetails(b: Building, root: THREE.Group, levelIds: Set<string>, roof = true) {
  const bb = buildingBounds(b)
  const centre: Pt = [(bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2]
  const lights: { p: THREE.Vector3; kind: string }[] = root.userData.lights ?? (root.userData.lights = [])
  const F = (d: Detail, def: Finish, tint?: string) => finishMaterial(d.finish ?? def, d.color ?? (d.finish ? undefined : tint))
  /** +1 if the left side of a→b faces the building centre. */
  const towardCentre = (a: Pt, bpt: Pt): 1 | -1 => { const d = dirOf(a, bpt), m = mid(a, bpt), n: Pt = [-d[1], d[0]]; return ((centre[0] - m[0]) * n[0] + (centre[1] - m[1]) * n[1]) >= 0 ? 1 : -1 }
  const sideOr = (d: Detail, fallback: 1 | -1): 1 | -1 => d.side === 'left' ? 1 : d.side === 'right' ? -1 : fallback

  for (const d of b.details) {
    if (d.type === 'gable' && !roof) continue
    if (!levelIds.has(d.level) && !SITE.includes(d.type)) continue
    // Site details measure height from the ground; building details from their level's floor.
    const site = SITE.includes(d.type), e = site ? 0 : levelOf(b, d.level).elevation, z = e + (d.z ?? 0)
    const g = new THREE.Group(); g.name = d.name || `${d.type} ${d.id}`; g.userData.detail = d.id
    switch (d.type) {
      case 'column': {
        const H = d.height ?? levelOf(b, d.level).height - (d.z ?? 0), w = d.width ?? 0.3, base = d.rise ?? 0
        const m = frame(d.at!, z, [1, 0], 1), round = d.style?.includes('round'), plain = d.style?.includes('plain')
        const shaft = F(d, 'smooth', C.trim)
        if (base > 0) g.add(lbox(m, -w / 2 - 0.1, w / 2 + 0.1, 0, base, -w / 2 - 0.1, w / 2 + 0.1, finishMaterial('stone-clean'), 'Column base'))
        const top = H - (plain ? 0 : 0.14)
        if (round) { const c = new THREE.CylinderGeometry(w / 2 * (d.style!.includes('taper') ? 0.85 : 1), w / 2, top - base, 24); c.translate(0, (base + top) / 2, 0); g.add(placed(c, shaft, m, 'Column')) }
        else g.add(lbox(m, -w / 2, w / 2, base, top, -w / 2, w / 2, shaft, 'Column'))
        if (!plain) g.add(lbox(m, -w / 2 - 0.08, w / 2 + 0.08, top, H, -w / 2 - 0.08, w / 2 + 0.08, finishMaterial('smooth', C.trim), 'Column capital'))
        break
      }
      case 'band': {
        const dir = dirOf(d.a!, d.b!), L = len(d.a!, d.b!), dep = d.depth ?? 0.12, h = d.height ?? 0.15
        const s = d.side ? sideOr(d, 1) : 1, m = frame(mid(d.a!, d.b!), z, dir, s)
        g.add(lbox(m, -L / 2, L / 2, 0, h, d.side ? 0 : -dep / 2, d.side ? dep : dep / 2, F(d, 'smooth', C.trim), 'Band'))
        if (d.light || d.finish === 'led') lights.push({ p: V3(mid(d.a!, d.b!), z), kind: 'strip' })
        break
      }
      case 'arch': {
        const dir = dirOf(d.a!, d.b!), L = len(d.a!, d.b!), hw = L / 2, rise = Math.min(d.rise ?? Math.min(hw, 0.7), 3), dep = d.depth ?? 0.2
        const m = frame(mid(d.a!, d.b!), z - rise, dir, 1)
        const s = new THREE.Shape(); s.moveTo(-hw, 0); s.lineTo(-hw, rise); s.lineTo(hw, rise); s.lineTo(hw, 0)
        s.absellipse(0, 0, hw, Math.max(0.05, rise - 0.1), 0, Math.PI, false)
        const geo = extrude(s, dep); geo.translate(0, 0, -dep / 2)
        g.add(placed(geo, F(d, 'smooth', C.trim), m, 'Arch'))
        break
      }
      case 'gable': {
        const dir = dirOf(d.a!, d.b!), W = len(d.a!, d.b!), back = sideOr(d, towardCentre(d.a!, d.b!))
        const rise = d.rise ?? W / 2 * Math.tan(30 * Math.PI / 180), ov = d.thickness ?? 0.25, D = Math.max(0.3, d.depth ?? 3)
        const m = frame(mid(d.a!, d.b!), z, dir, back)
        const A = W / 2 + ov, H = rise * A / (W / 2)
        const roofMat = finishMaterial(b.finishes.roof ?? 'roof-tile', b.roof.material ?? undefined)
        const wallMat = finishMaterial(b.finishes.exteriorWall ?? 'plaster', b.materials.exteriorWall)
        const tri = new THREE.Shape(); tri.moveTo(-A, 0); tri.lineTo(A, 0); tri.lineTo(0, H); tri.lineTo(-A, 0)
        const prism = extrude(tri, D); prism.translate(0, -0.02, -0.2)
        g.add(placed(prism, [wallMat, roofMat], m, 'Gable roof'))
        // Face with an optional arched recess.
        const ra = Math.min(d.arch ?? 0, W / 2 - 0.3, rise - 0.2)
        const face = new THREE.Shape(); face.moveTo(-W / 2, 0)
        if (ra > 0) { face.lineTo(-ra, 0); face.absarc(0, 0, ra, Math.PI, 0, true) }
        face.lineTo(W / 2, 0); face.lineTo(0, rise); face.lineTo(-W / 2, 0)
        const fg = extrude(face, 0.22); fg.translate(0, 0, -0.22)
        g.add(placed(fg, F(d, 'smooth', C.grey), m, 'Gable face'))
        if (ra > 0) {
          const R = ra + 0.18, ring = new THREE.Shape(); ring.moveTo(R, 0); ring.absarc(0, 0, R, 0, Math.PI, false); ring.lineTo(-ra, 0); ring.absarc(0, 0, ra, Math.PI, 0, true); ring.lineTo(R, 0)
          const rg = extrude(ring, 0.08); rg.translate(0, 0, -0.3); g.add(placed(rg, finishMaterial('stone'), m, 'Gable arch'))
          const disc = new THREE.Shape(); disc.moveTo(ra, 0); disc.absarc(0, 0, ra, 0, Math.PI, false); disc.lineTo(ra, 0)
          const dg = extrude(disc, 0.02); dg.translate(0, 0, -0.03); g.add(placed(dg, finishMaterial('stone'), m, 'Gable arch recess'))
        }
        // Fascia boards along both rakes and a band across the base.
        const Lr = Math.hypot(A, H) + 0.25, ang = Math.atan2(H, A)
        for (const sgn of [-1, 1]) {
          const fb = new THREE.BoxGeometry(Lr, 0.24, 0.3); fb.rotateZ(-sgn * ang); fb.translate(sgn * A / 2, H / 2 + 0.02, -0.08)
          g.add(placed(fb, finishMaterial('charcoal'), m, 'Gable fascia'))
        }
        g.add(lbox(m, -A, A, -0.16, 0.02, -0.25, 0.08, finishMaterial('smooth', C.trim), 'Gable base band'))
        break
      }
      case 'balcony': case 'slab': case 'pergola': {
        const poly = d.polygon ?? rectFrom(d, centre)
        if (!poly) break
        const t = d.thickness ?? (d.type === 'pergola' ? 0.08 : 0.18)
        const shape = new THREE.Shape(poly.map(p => new THREE.Vector2(p[0], p[1])))
        if (d.type === 'pergola') {
          const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
          const along = (x1 - x0) >= (y1 - y0), step = 0.3, wood = F(d, 'wood')
          for (let s = (along ? y0 : x0) + 0.15; s < (along ? y1 : x1); s += step) {
            const a: Pt = along ? [x0, s] : [s, y0], c: Pt = along ? [x1, s] : [s, y1]
            g.add(lbox(frame(mid(a, c), z, dirOf(a, c), 1), -len(a, c) / 2, len(a, c) / 2, 0, 0.18, -0.03, 0.03, wood, 'Pergola slat'))
          }
          break
        }
        const geo = extrude(shape, t); geo.rotateX(-Math.PI / 2); geo.translate(0, z - t, 0)
        const slab = new THREE.Mesh(geo, F(d, 'smooth', C.trim)); slab.castShadow = slab.receiveShadow = true; slab.name = d.type === 'slab' ? 'Canopy' : 'Balcony'
        g.add(slab)
        if (d.type === 'balcony') {
          // Railing on every edge that is not against a wall.
          const wallsHere = b.walls.filter(w => w.level === d.level || levelOf(b, w.level).elevation <= e + 0.1)
          for (let i = 0; i < poly.length; i++) {
            const a = poly[i], c = poly[(i + 1) % poly.length], m2 = mid(a, c)
            if (len(a, c) < 0.2) continue
            const against = wallsHere.some(w => segDist(m2, w.a, w.b) < w.thickness / 2 + 0.2 && Math.abs(dirOf(a, c)[0] * wallDir(w)[1] - dirOf(a, c)[1] * wallDir(w)[0]) < 0.1)
            if (!against) railing(g, a, c, z, d.height ?? 1.0, d.style ?? 'glass', d)
          }
          g.add(new THREE.Group())
          // Floor finish on top.
          const top = new THREE.Mesh(new THREE.ShapeGeometry(shape), finishMaterial(b.finishes.floor ?? 'tile')); top.geometry.rotateX(-Math.PI / 2); top.position.y = z + 0.004; top.receiveShadow = true; g.add(top)
        } else {
          // Canopy fascia so its edge reads as a solid slab.
          for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; if (len(a, c) < 0.1) continue; const out = polygonArea(poly) > 0 ? -1 : 1; g.add(lbox(frame(mid(a, c), z - t - 0.02, dirOf(a, c), out as 1 | -1), -len(a, c) / 2 - 0.02, len(a, c) / 2 + 0.02, 0, t + 0.04, 0, 0.03, finishMaterial('charcoal'), 'Canopy fascia')) }
          if (d.light) for (const p of poly) lights.push({ p: V3(mid(p, centroidOf(poly)), z - t - 0.05), kind: 'down' })
        }
        break
      }
      case 'railing': railing(g, d.a!, d.b!, z, d.height ?? 1.0, d.style ?? 'metal', d); break
      case 'stair': {
        const sp = stairPlan(b, d); if (!sp) break
        const treadMat = F(d, 'marble'), riserH = sp.riser, solid = !sp.floating
        const near = (p: Pt, lvId: string) => b.walls.some(w => w.level === lvId && segDist(p, w.a, w.b) < w.thickness / 2 + 0.18)
        const prism = (pts: Pt[], h0: number, h1: number, mat: THREE.Material, name: string) => {
          const geo = extrude(new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1]))), Math.max(0.01, h1 - h0)); geo.rotateX(-Math.PI / 2); geo.translate(0, h0, 0)
          const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; m.name = name; g.add(m)
        }
        for (const f of sp.flights) {
          for (let k = 1; k <= f.treads; k++) {
            const top = z + (f.firstRiser + k - 1) * riserH, q = treadQuad(f, k, sp.tread)
            prism(q, top - (solid ? 0.03 : 0.06), top, treadMat, 'Stair tread')
          }
          if (solid && f.treads) {
            // A stepped concrete flight with a sloping underside (waist), extruded across its width.
            const T = f.treads * sp.tread, base = (f.firstRiser - 1) * riserH, waist = 0.18
            const sh = new THREE.Shape(); sh.moveTo(0, base)
            for (let k = 1; k <= f.treads; k++) { const h = (f.firstRiser + k - 1) * riserH - 0.03; sh.lineTo((k - 1) * sp.tread, h); sh.lineTo(k * sp.tread, h) }
            const lastH = (f.firstRiser + f.treads - 1) * riserH
            sh.lineTo(T, lastH - waist - riserH)
            if (base < 0.01) sh.lineTo(Math.min(T, sp.tread * 1.5), 0)
            else sh.lineTo(0, base - waist)
            sh.lineTo(0, base)
            const geo = extrude(sh, f.width); geo.translate(0, 0, -f.width / 2)
            g.add(placed(geo, finishMaterial('smooth', '#efece6'), frame(f.from, z, f.dir, -1), 'Stair flight'))
          }
          if (sp.floating && f.treads) {
            // A slim steel stringer under the middle of floating treads.
            const p0 = f.from, p1: Pt = [f.from[0] + f.dir[0] * f.treads * sp.tread, f.from[1] + f.dir[1] * f.treads * sp.tread]
            beam(g, p0, z + (f.firstRiser - 1) * riserH - 0.1, p1, z + (f.firstRiser + f.treads - 1) * riserH - 0.1, 0.18, 0.1, finishMaterial('charcoal'))
          }
          // Railings on the open sides of each flight.
          const v: Pt = [-f.dir[1], f.dir[0]], L = f.treads * sp.tread
          for (const s of [-1, 1]) {
            const e0: Pt = [f.from[0] + v[0] * s * (f.width / 2 - 0.04), f.from[1] + v[1] * s * (f.width / 2 - 0.04)], e1: Pt = [e0[0] + f.dir[0] * L, e0[1] + f.dir[1] * L]
            const m = mid(e0, e1)
            if (near([m[0] + v[0] * s * 0.12, m[1] + v[1] * s * 0.12], sp.bottom) || L < 0.3) continue
            // The inside of a U is open; skip the side that touches the other flight.
            if (sp.shape === 'u' && sp.flights.some(o => o !== f && segDist(m, o.from, [o.from[0] + o.dir[0] * o.treads * sp.tread, o.from[1] + o.dir[1] * o.treads * sp.tread]) < o.width / 2 + 0.15)) { /* the well side keeps its railing */ }
            sloped(g, e0, z + f.firstRiser * riserH, e1, z + (f.firstRiser + f.treads - 1) * riserH, 0.9, sp.railing)
          }
        }
        if (sp.landing) {
          const lh = z + sp.landingRisers * riserH
          prism(sp.landing, lh - 0.2, lh - 0.03, finishMaterial('smooth', '#efece6'), 'Landing'); prism(sp.landing, lh - 0.03, lh, treadMat, 'Landing finish')
          for (let i = 0; i < sp.landing.length; i++) {
            const p0 = sp.landing[i], p1 = sp.landing[(i + 1) % sp.landing.length], m = mid(p0, p1)
            if (near(m, sp.bottom)) continue
            if (sp.flights.some(f => { const q0 = treadQuad(f, 1, sp.tread), q1 = treadQuad(f, Math.max(1, f.treads), sp.tread); return [...q0, ...q1].some(c => segDist(c, p0, p1) < 0.05) && segDist(m, f.from, [f.from[0] + f.dir[0] * f.treads * sp.tread, f.from[1] + f.dir[1] * f.treads * sp.tread]) < f.width })) continue
            sloped(g, p0, lh, p1, lh, 0.95, sp.railing)
          }
        }
        // Railing around the opening on the floor above, except where the stair arrives.
        if (sp.top && levelIds.has(sp.top)) {
          const topZ = levelOf(b, sp.top).elevation, last = sp.flights[sp.flights.length - 1]
          const arrive: Pt = [last.from[0] + last.dir[0] * last.treads * sp.tread, last.from[1] + last.dir[1] * last.treads * sp.tread]
          const fp = sp.footprint
          for (let i = 0; i < fp.length; i++) {
            const p0 = fp[i], p1 = fp[(i + 1) % fp.length]
            if (segDist(arrive, p0, p1) < 0.12 || near(mid(p0, p1), sp.top) || len(p0, p1) < 0.2) continue
            sloped(g, p0, topZ, p1, topZ, 1.0, sp.railing)
          }
        }
        break
      }
      case 'steps': {
        const dir = dirOf(d.a!, d.b!), W = len(d.a!, d.b!), out = sideOr(d, (-towardCentre(d.a!, d.b!)) as 1 | -1)
        const total = d.rise ?? Math.max(0.15, e + (d.z ?? 0) - 0 || 0.45), n = d.count ?? Math.max(1, Math.round(total / 0.15)), tread = d.depth ?? 0.3
        const m = frame(mid(d.a!, d.b!), z - total, dir, out)
        const mat = F(d, 'granite')
        for (let i = 0; i < n; i++) g.add(lbox(m, -W / 2, W / 2, 0, total * (n - i) / n, i * tread, (i + 1) * tread, mat, 'Step'))
        break
      }
      case 'cladding': {
        const dir = dirOf(d.a!, d.b!), L = len(d.a!, d.b!), out = sideOr(d, (-towardCentre(d.a!, d.b!)) as 1 | -1)
        const nearest = b.walls.filter(w => w.level === d.level).sort((w1, w2) => segDist(mid(d.a!, d.b!), w1.a, w1.b) - segDist(mid(d.a!, d.b!), w2.a, w2.b))[0]
        const off = nearest && segDist(mid(d.a!, d.b!), nearest.a, nearest.b) < 0.3 ? nearest.thickness / 2 : 0
        const m = frame(mid(d.a!, d.b!), z, dir, out)
        g.add(lbox(m, -L / 2, L / 2, 0, d.height ?? levelOf(b, d.level).height - (d.z ?? 0), off, off + (d.thickness ?? 0.04), F(d, 'stone'), 'Cladding'))
        break
      }
      case 'fence': case 'hedge': {
        const dir = dirOf(d.a!, d.b!), L = len(d.a!, d.b!), H = d.height ?? (d.type === 'hedge' ? 1.1 : 1.6), t = d.thickness ?? (d.type === 'hedge' ? 0.6 : 0.22)
        const m = frame(mid(d.a!, d.b!), z, dir, 1)
        if (d.type === 'hedge') { g.add(lbox(m, -L / 2, L / 2, 0, H, -t / 2, t / 2, finishMaterial('grass', '#4d6e33'), 'Hedge')); break }
        const style = d.style ?? 'plaster'
        if (style === 'metal' || style === 'bars') {
          for (const [v0, v1] of [[0.1, 0.16], [H - 0.06, H]]) g.add(lbox(m, -L / 2, L / 2, v0, v1, -0.03, 0.03, finishMaterial('charcoal'), 'Fence rail'))
          for (let u = -L / 2; u <= L / 2; u += 0.12) g.add(lbox(m, u - 0.012, u + 0.012, 0, H, -0.012, 0.012, finishMaterial('charcoal'), 'Fence bar'))
        } else {
          const n = Math.max(1, Math.round(L / 3.2)), step = L / n
          g.add(lbox(m, -L / 2, L / 2, 0, 0.6, -t / 2 - 0.03, t / 2 + 0.03, finishMaterial(style === 'plaster' ? 'stone' : 'stone-clean'), 'Wall base'))
          g.add(lbox(m, -L / 2, L / 2, 0.6, H - 0.08, -t / 2, t / 2, style === 'stone' ? finishMaterial('stone') : style === 'brick' ? finishMaterial('brick') : F(d, 'plaster', b.materials.exteriorWall), 'Compound wall'))
          g.add(lbox(m, -L / 2 - 0.04, L / 2 + 0.04, H - 0.08, H, -t / 2 - 0.04, t / 2 + 0.04, finishMaterial('charcoal'), 'Wall coping'))
          for (let i = 0; i <= n; i++) { const u = -L / 2 + i * step; g.add(lbox(m, u - 0.22, u + 0.22, 0, H + 0.2, -t / 2 - 0.1, t / 2 + 0.1, F(d, 'plaster', b.materials.exteriorWall), 'Pier')); g.add(lbox(m, u - 0.25, u + 0.25, H + 0.2, H + 0.27, -t / 2 - 0.13, t / 2 + 0.13, finishMaterial('charcoal'), 'Pier cap')) }
          if (style === 'slats') for (let i = 0; i < n; i += 1) { const u = -L / 2 + i * step; for (let v = 0.75; v < H - 0.2; v += 0.13) g.add(lbox(m, u + 0.35, u + step - 0.35, v, v + 0.09, t / 2, t / 2 + 0.03, finishMaterial('wood'), 'Wall slats')) }
        }
        break
      }
      case 'gate': {
        const dir = dirOf(d.a!, d.b!), L = len(d.a!, d.b!), H = d.height ?? 1.8, m = frame(mid(d.a!, d.b!), z, dir, 1)
        const fr = finishMaterial('charcoal'), style = d.style ?? 'slats'
        for (const [v0, v1] of [[0.06, 0.16], [H - 0.08, H]]) g.add(lbox(m, -L / 2, L / 2, v0, v1, -0.04, 0.04, fr, 'Gate frame'))
        for (const u of [-L / 2, 0, L / 2]) g.add(lbox(m, u - 0.04, u + 0.04, 0.06, H, -0.04, 0.04, fr, 'Gate post'))
        if (style === 'bars') for (let u = -L / 2; u < L / 2; u += 0.12) g.add(lbox(m, u - 0.012, u + 0.012, 0.16, H - 0.08, -0.012, 0.012, fr, 'Gate bar'))
        else if (style === 'solid') g.add(lbox(m, -L / 2, L / 2, 0.16, H - 0.08, -0.02, 0.02, F(d, 'metal', '#3a3c40'), 'Gate panel'))
        else for (let v = 0.22; v < H - 0.12; v += 0.13) g.add(lbox(m, -L / 2 + 0.04, L / 2 - 0.04, v, v + 0.09, -0.03, 0.03, F(d, 'wood'), 'Gate slat'))
        break
      }
      case 'paving': case 'lawn': case 'pool': {
        const poly = d.polygon!, shape = new THREE.Shape(poly.map(p => new THREE.Vector2(p[0], p[1])))
        if (d.type === 'pool') {
          const depth = d.depth ?? 1.4
          const water = new THREE.Mesh(new THREE.ShapeGeometry(shape), finishMaterial('water')); water.geometry.rotateX(-Math.PI / 2); water.position.y = z - 0.12; water.name = 'Pool water'; g.add(water)
          const basin = extrude(shape, depth); basin.rotateX(-Math.PI / 2); basin.translate(0, z - depth - 0.12, 0)
          const bm = new THREE.Mesh(basin, finishMaterial('tile', '#9fd3e4', { side: THREE.BackSide })); bm.name = 'Pool basin'; g.add(bm)
          for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; const out = polygonArea(poly) > 0 ? -1 : 1; g.add(lbox(frame(mid(a, c), z, dirOf(a, c), out as 1 | -1), -len(a, c) / 2 - 0.35, len(a, c) / 2 + 0.35, 0, 0.05, 0, 0.35, finishMaterial('stone-clean'), 'Pool coping')) }
          break
        }
        const geo = new THREE.ShapeGeometry(shape); geo.rotateX(-Math.PI / 2)
        const mesh = new THREE.Mesh(geo, d.type === 'lawn' ? F(d, 'grass') : F(d, 'pavers')); mesh.position.y = z + (d.type === 'lawn' ? 0.03 : 0.02); mesh.receiveShadow = true; mesh.name = d.type === 'lawn' ? 'Lawn' : 'Paving'
        g.add(mesh)
        break
      }
      case 'tree': case 'palm': case 'shrub': tree(g, d, z); break
      case 'car': car(g, d, z); break
      case 'light': {
        const H = d.height ?? (d.style === 'pole' ? 3.2 : d.style === 'bollard' ? 0.6 : 0.2), p = d.at!
        const m = frame(p, z, [1, 0], 1), dark = finishMaterial('charcoal'), glow = finishMaterial('led')
        if (d.style === 'bollard' || d.style === 'pole') { const c = new THREE.CylinderGeometry(0.06, 0.06, H, 14); c.translate(0, H / 2, 0); g.add(placed(c, dark, m, 'Light post')); const l = new THREE.CylinderGeometry(0.075, 0.075, 0.08, 14); l.translate(0, H - 0.08, 0); g.add(placed(l, glow, m, 'Lamp')) }
        else g.add(lbox(m, -0.08, 0.08, 0, 0.12, -0.08, 0.08, glow, 'Lamp'))
        lights.push({ p: V3(p, z + H), kind: d.style ?? 'spot' })
        break
      }
      case 'box': {
        const H = d.height ?? 1, mat = F(d, 'plaster', b.materials.exteriorWall)
        if (d.polygon) { const geo = extrude(new THREE.Shape(d.polygon.map(p => new THREE.Vector2(p[0], p[1]))), H); geo.rotateX(-Math.PI / 2); geo.translate(0, z, 0); const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = mesh.receiveShadow = true; g.add(mesh) }
        else if (d.a && d.b) { const L = len(d.a, d.b), w = d.width ?? 0.3; g.add(lbox(frame(mid(d.a, d.b), z, dirOf(d.a, d.b), 1), -L / 2, L / 2, 0, H, -w / 2, w / 2, mat, 'Box')) }
        else if (d.at) { const a = (d.rotation ?? 0) * Math.PI / 180, w = d.width ?? 1, dp = d.depth ?? w; g.add(lbox(frame(d.at, z, [Math.cos(a), Math.sin(a)], 1), -w / 2, w / 2, 0, H, -dp / 2, dp / 2, mat, 'Box')) }
        break
      }
      case 'cylinder': {
        const H = d.height ?? 1, r = d.radius ?? 0.3, c = new THREE.CylinderGeometry(r, r, H, 28); c.translate(0, H / 2, 0)
        g.add(placed(c, F(d, 'concrete'), frame(d.at!, z, [1, 0], 1), 'Cylinder'))
        break
      }
    }
    if (g.children.length) root.add(g)
  }

  function railing(g: THREE.Group, a: Pt, c: Pt, z: number, H: number, style: string, d: Detail) {
    const L = len(a, c), m = frame(mid(a, c), z, dirOf(a, c), 1), dark = finishMaterial('charcoal')
    if (style === 'solid' || style === 'parapet') { g.add(lbox(m, -L / 2, L / 2, 0, H, -0.08, 0.08, d.finish ? F(d, 'plaster') : finishMaterial(b.finishes.exteriorWall ?? 'plaster', b.materials.exteriorWall), 'Parapet')); g.add(lbox(m, -L / 2 - 0.02, L / 2 + 0.02, H, H + 0.05, -0.1, 0.1, finishMaterial('smooth', C.trim), 'Parapet cap')); return }
    g.add(lbox(m, -L / 2, L / 2, 0, 0.12, -0.08, 0.08, dark, 'Railing kerb'))
    g.add(lbox(m, -L / 2, L / 2, H - 0.06, H, -0.04, 0.04, style === 'wood' ? finishMaterial('wood') : dark, 'Handrail'))
    if (style === 'glass') {
      g.add(lbox(m, -L / 2 + 0.03, L / 2 - 0.03, 0.12, H - 0.06, -0.008, 0.008, finishMaterial('glass', '#b9d0d6'), 'Railing glass'))
      for (let u = -L / 2 + 1.2; u < L / 2 - 0.4; u += 1.2) g.add(lbox(m, u - 0.01, u + 0.01, 0.12, H - 0.06, -0.012, 0.012, dark, 'Glass joint'))
    } else if (style === 'balusters') {
      const mat = finishMaterial('smooth', C.trim)
      for (let u = -L / 2 + 0.1; u < L / 2 - 0.05; u += 0.2) { const c2 = new THREE.CylinderGeometry(0.035, 0.05, H - 0.18, 10); c2.translate(u, 0.12 + (H - 0.18) / 2, 0); g.add(placed(c2, mat, m, 'Baluster')) }
    } else {
      const mat = style === 'wood' ? finishMaterial('wood') : dark
      for (let u = -L / 2; u <= L / 2; u += 0.11) g.add(lbox(m, u - 0.01, u + 0.01, 0.12, H - 0.06, -0.01, 0.01, mat, 'Baluster'))
    }
  }

  /** A railing whose base runs from (p0, z0) to (p1, z1): stair flights, landings and floor openings. */
  function sloped(g: THREE.Group, p0: Pt, z0: number, p1: Pt, z1: number, H: number, style: string) {
    const L = len(p0, p1); if (L < 0.05) return
    const m = frame(p0, 0, dirOf(p0, p1), -1), dark = finishMaterial('charcoal')
    const at = (s: number) => z0 + (z1 - z0) * s / L
    if (style === 'glass' || style === 'solid') {
      const sh = new THREE.Shape(); sh.moveTo(0.02, at(0.02) + 0.05); sh.lineTo(L - 0.02, at(L - 0.02) + 0.05); sh.lineTo(L - 0.02, at(L - 0.02) + H - 0.06); sh.lineTo(0.02, at(0.02) + H - 0.06); sh.lineTo(0.02, at(0.02) + 0.05)
      const geo = extrude(sh, style === 'glass' ? 0.012 : 0.1); geo.translate(0, 0, style === 'glass' ? -0.006 : -0.05)
      g.add(placed(geo, style === 'glass' ? finishMaterial('glass', '#b9d0d6') : finishMaterial('smooth', '#f4f1ea'), m, style === 'glass' ? 'Stair glass' : 'Stair balustrade'))
    } else {
      const step = style === 'balusters' ? 0.14 : 0.11
      for (let s = 0.05; s < L; s += step) {
        const h0 = at(s), geo = style === 'balusters' ? new THREE.CylinderGeometry(0.025, 0.035, H - 0.05, 8) : new THREE.BoxGeometry(0.018, H - 0.05, 0.018)
        geo.translate(s, h0 + (H - 0.05) / 2, 0); g.add(placed(geo, style === 'wood' ? finishMaterial('wood') : style === 'balusters' ? finishMaterial('smooth', '#f4f1ea') : dark, m, 'Baluster'))
      }
    }
    beam(g, p0, z0 + H, p1, z1 + H, 0.06, 0.05, style === 'wood' ? finishMaterial('wood') : style === 'glass' ? finishMaterial('metal') : dark)
  }
  /** A straight member between two 3D points (handrails, stringers). */
  function beam(g: THREE.Group, p0: Pt, z0: number, p1: Pt, z1: number, h: number, w: number, mat: THREE.Material) {
    const A = V3(p0, z0), B2 = V3(p1, z1), L = A.distanceTo(B2); if (L < 0.01) return
    const geo = new THREE.BoxGeometry(L, h, w), mesh = new THREE.Mesh(geo, mat)
    mesh.position.copy(A).add(B2).multiplyScalar(0.5)
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), B2.clone().sub(A).normalize())
    mesh.castShadow = true; mesh.name = 'Handrail'; g.add(mesh)
  }

  function tree(g: THREE.Group, d: Detail, z: number) {
    const p = d.at!, trunk = finishMaterial('wood', '#6b5a48')
    const leafA = finishMaterial('grass', d.color ?? '#3f5f2c'), leafB = finishMaterial('grass', '#7d9b4a')
    const r = (k: number) => { const x = Math.sin((p[0] * 12.9898 + p[1] * 78.233 + k * 37.7) * 43758.5453); return x - Math.floor(x) }
    if (d.type === 'shrub') {
      const R = d.radius ?? 0.5, s = new THREE.Mesh(new THREE.SphereGeometry(R, 18, 12), r(1) > 0.5 ? leafA : leafB); s.scale.y = (d.height ?? R * 1.4) / (R * 2); s.position.set(p[0], z + (d.height ?? R * 1.4) / 2, -p[1]); s.castShadow = true; s.name = 'Shrub'; g.add(s); return
    }
    if (d.type === 'palm') {
      const H = d.height ?? 9, lean = 0.5, ang = r(2) * Math.PI * 2; let px = 0, pz = 0
      for (let i = 0; i < 10; i++) {
        const t0 = i / 10, t1 = (i + 1) / 10, nx = Math.cos(ang) * lean * t1 * t1, nz = Math.sin(ang) * lean * t1 * t1
        const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.17 - t1 * 0.04, 0.2 - t0 * 0.04, Math.hypot(H / 10, nx - px, nz - pz), 10), trunk)
        seg.position.set(p[0] + (px + nx) / 2, z + (t0 + t1) / 2 * H, -p[1] + (pz + nz) / 2)
        seg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(nx - px, H / 10, nz - pz).normalize()); seg.castShadow = true; g.add(seg); px = nx; pz = nz
      }
      const fg = new THREE.ConeGeometry(0.5, 3.8, 4); fg.translate(0, 1.9, 0); fg.rotateZ(-Math.PI / 2); fg.scale(1, 0.06, 1); fg.userData.shared = true
      const frond = finishMaterial('grass', '#58773a', { side: THREE.DoubleSide })
      for (let i = 0; i < 14; i++) { const f = new THREE.Mesh(fg, frond); f.position.set(p[0] + px, z + H, -p[1] + pz); f.rotation.set(0, i / 14 * Math.PI * 2 + r(i) * 0.2, -(0.15 + r(i + 20) * 0.6)); f.castShadow = true; f.name = 'Palm frond'; g.add(f) }
      return
    }
    const H = d.height ?? 5, R = d.radius ?? H * 0.33
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * H / 5, 0.18 * H / 5, H * 0.5, 10), trunk); tr.position.set(p[0], z + H * 0.25, -p[1]); tr.castShadow = true; g.add(tr)
    if (d.style === 'conifer') { const c = new THREE.Mesh(new THREE.ConeGeometry(R, H * 0.8, 16), leafA); c.position.set(p[0], z + H * 0.55, -p[1]); c.castShadow = true; g.add(c); return }
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(R * (0.6 + r(i) * 0.35), 18, 12), i % 2 ? leafA : leafB)
      s.position.set(p[0] + (r(i + 5) - 0.5) * R, z + H * 0.62 + r(i + 9) * H * 0.25, -p[1] + (r(i + 13) - 0.5) * R); s.scale.y = 0.8; s.castShadow = true; s.name = 'Canopy'; g.add(s)
    }
    if (d.style === 'frangipani') for (let i = 0; i < 30; i++) { const f = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 4), finishMaterial('smooth', '#fdf3dc')); const a = r(i + 40) * 7, rr = R * (0.4 + r(i + 80) * 0.6); f.position.set(p[0] + Math.cos(a) * rr * 0.8, z + H * 0.78 + r(i) * H * 0.15, -p[1] + Math.sin(a) * rr * 0.8); g.add(f) }
  }

  function car(g: THREE.Group, d: Detail, z: number) {
    const a = (d.rotation ?? 0) * Math.PI / 180, m = frame(d.at!, z, [Math.cos(a), Math.sin(a)], -1)
    const suv = d.style === 'suv' || d.style === 'jeep', L = suv ? 4.4 : 4.6, W = suv ? 1.85 : 1.8
    const body = finishMaterial('metal', d.color ?? '#f2f2ef'), dark = finishMaterial('charcoal', '#1c1c1c'), glass = finishMaterial('glass')
    const H0 = 0.32, H1 = suv ? 1.05 : 0.9, H2 = suv ? 1.75 : 1.42
    g.add(lbox(m, -L / 2, L / 2, H0, H1, -W / 2, W / 2, body, 'Car body'))
    const cab0 = suv ? -L / 2 + 0.2 : -L / 2 + 0.95, cab1 = suv ? L / 2 - 1.1 : L / 2 - 1.35
    g.add(lbox(m, cab0, cab1, H1, H2 - 0.06, -W / 2 + 0.08, W / 2 - 0.08, glass, 'Car windows'))
    g.add(lbox(m, cab0 - 0.02, cab1 + 0.02, H2 - 0.06, H2, -W / 2 + 0.06, W / 2 - 0.06, body, 'Car roof'))
    for (const u of [-L / 2 + 0.8, L / 2 - 0.85]) for (const s of [-1, 1]) {
      const wgeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 20); wgeo.rotateX(Math.PI / 2); wgeo.translate(u, 0.34, s * (W / 2 - 0.1))
      g.add(placed(wgeo, dark, m, 'Wheel'))
    }
    for (const s of [-1, 1]) g.add(lbox(m, L / 2 - 0.02, L / 2 + 0.01, H1 - 0.28, H1 - 0.12, s * (W / 2 - 0.35) - 0.18, s * (W / 2 - 0.35) + 0.18, finishMaterial('led'), 'Headlight'))
  }
}

function rectFrom(d: Detail, centre: Pt): Pt[] | null {
  if (d.a && d.b) {
    const dir = dirOf(d.a, d.b), dp = d.depth ?? d.width ?? 1.5
    const nL: Pt = [-dir[1], dir[0]], m = mid(d.a, d.b)
    const s = d.side === 'left' ? 1 : d.side === 'right' ? -1 : (((centre[0] - m[0]) * nL[0] + (centre[1] - m[1]) * nL[1]) >= 0 ? -1 : 1)
    const o: Pt = [nL[0] * s * dp, nL[1] * s * dp]
    return [d.a, d.b, [d.b[0] + o[0], d.b[1] + o[1]], [d.a[0] + o[0], d.a[1] + o[1]]]
  }
  if (d.at) { const w = (d.width ?? 2) / 2, dp = (d.depth ?? 1.5) / 2; return [[d.at[0] - w, d.at[1] - dp], [d.at[0] + w, d.at[1] - dp], [d.at[0] + w, d.at[1] + dp], [d.at[0] - w, d.at[1] + dp]] }
  return null
}
function centroidOf(p: Pt[]): Pt { return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length] }
function segDist(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
}
export { wallLength }
