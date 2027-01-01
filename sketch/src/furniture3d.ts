// Premium furniture drawn from the plan's furniture items: upholstered sofas and beds with real
// cushions, stone and wood tops, fitted kitchens, freestanding baths, lamps that glow at night.
// Local frame: u across the item's width, v along its depth (back of the item at +v), h up.
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import type { Building, Finish, Furniture, Pt } from './model'
import { levelOf, pointInPolygon } from './model'
import { finishMaterial } from './finishes'
import { downlightZone } from './ceilings3d'

const roundCache = new Map<string, THREE.BufferGeometry>()

export function buildFurniture(b: Building, f: Furniture, lights: { p: THREE.Vector3; kind: string }[]) {
  const lv = levelOf(b, f.level), z = lv.elevation
  const g = new THREE.Group(); g.name = `${f.type} ${f.id}`; g.userData.furniture = f.id
  if (/curtain|drape/.test(f.type.toLowerCase())) g.userData.curtain = f.id
  const a = (f.rotation || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a)
  const P = (u: number, v: number): Pt => [f.x + u * ca - v * sa, f.y + u * sa + v * ca]
  const M = (fin: Finish, tint?: string) => finishMaterial(fin, tint)
  // Accent colour from the item, else the house palette.
  const upholstery = f.finish && ['fabric', 'velvet', 'leather', 'linen'].includes(f.finish) ? M(f.finish, f.color) : M('fabric', f.color ?? '#cfc8bc')
  const woodM = f.finish && ['wood', 'walnut', 'oak', 'lacquer'].includes(f.finish) ? M(f.finish, f.color) : M('walnut')
  // Beds and chairs given a wood finish are built in that wood; cushions and bedding stay soft.
  const inWood = f.finish && ['wood', 'walnut', 'oak'].includes(f.finish), frameM = inWood ? woodM : upholstery
  const stoneM = M('marble'), metalM = M('gold', '#b89a62'), darkM = M('charcoal'), ceramic = M('lacquer', '#fbfbf9')

  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, u: number, v: number, h: number) => {
    const m = new THREE.Mesh(geo, mat); const c = P(u, v); m.position.set(c[0], z + h, -c[1]); m.rotation.y = a; m.castShadow = true; m.receiveShadow = true; m.name = g.name; g.add(m); return m
  }
  /** Box from local (u0..u1, v0..v1, h0..h1); r > 0 rounds the edges (cushions). */
  const B = (u0: number, v0: number, u1: number, v1: number, h0: number, h1: number, mat: THREE.Material, r = 0) => {
    const w = Math.max(0.005, u1 - u0), d = Math.max(0.005, v1 - v0), h = Math.max(0.005, h1 - h0)
    let geo: THREE.BufferGeometry
    if (r > 0) {
      const rr = Math.min(r, w / 2 - 0.001, d / 2 - 0.001, h / 2 - 0.001), key = `${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}|${rr.toFixed(3)}`
      geo = roundCache.get(key) ?? new RoundedBoxGeometry(w, h, d, 3, Math.max(0.002, rr)); roundCache.set(key, geo); geo.userData.shared = true
    } else geo = new THREE.BoxGeometry(w, h, d)
    // Plan v grows "north"; three's local z is −v once rotated, so flip v.
    return mesh(geo, mat, (u0 + u1) / 2, (v0 + v1) / 2, (h0 + h1) / 2)
  }
  const C = (u: number, v: number, r0: number, r1: number, h0: number, h1: number, mat: THREE.Material, seg = 24) => mesh(new THREE.CylinderGeometry(r1, r0, Math.max(0.005, h1 - h0), seg), mat, u, v, (h0 + h1) / 2)
  const S = (u: number, v: number, r: number, h: number, mat: THREE.Material, sy = 1) => { const m = mesh(new THREE.SphereGeometry(r, 20, 14), mat, u, v, h); m.scale.y = sy; return m }
  const glow = (u: number, v: number, h: number, kind = 'lamp') => { const c = P(u, v); lights.push({ p: new THREE.Vector3(c[0], z + h, -c[1]), kind }) }
  const lamp = (u: number, v: number, h: number) => { C(u, v, 0.07, 0.05, h, h + 0.32, metalM); C(u, v, 0.17, 0.12, h + 0.32, h + 0.56, M('led', '#fff3dc')); glow(u, v, h + 0.45) }
  const inRoom = (u: number, v: number) => b.rooms.some(r => r.level === f.level && pointInPolygon(P(u, v), r.polygon))
  const hw = f.w / 2, hd = f.d / 2, t = f.type

  if (/bed/.test(t) && !/bedside|side table/.test(t)) {
    // Bed: plinth, mattress, duvet, upholstered headboard, pillows, throw; nightstands with lamps where there is room.
    B(-hw, -hd, hw, hd - 0.12, 0.08, 0.3, frameM, inWood ? 0.01 : 0.03)
    B(-hw + 0.04, -hd + 0.03, hw - 0.04, hd - 0.16, 0.3, 0.52, M('linen', '#f4f1ec'), 0.06)
    B(-hw + 0.01, -hd + 0.01, hw - 0.01, hd - 0.75, 0.48, 0.56, M('linen', '#e9e4dc'), 0.05)
    B(-hw + 0.02, -hd + 0.05, hw - 0.02, -hd + 0.55, 0.53, 0.58, M('fabric', inWood ? '#b7a488' : f.color ?? '#8e8a7f'), 0.02)
    if (inWood) {
      // Framed timber headboard: posts, rails and three recessed panels.
      const L = hw * 2 + 0.2, n = f.w > 1.3 ? 3 : 2, pw = (L - 0.08 * (n + 1)) / n
      B(-hw - 0.1, hd - 0.06, hw + 0.1, hd, 0.08, 1.2, woodM)
      for (let i = 0; i <= n; i++) { const u = -hw - 0.1 + i * (pw + 0.08); B(u, hd - 0.1, u + 0.08, hd - 0.05, 0.08, 1.2, woodM) }
      for (const [h0, h1] of [[1.12, 1.2], [0.55, 0.63]]) B(-hw - 0.1, hd - 0.1, hw + 0.1, hd - 0.05, h0, h1, woodM)
      B(-hw - 0.12, hd - 0.12, hw + 0.12, hd, 1.2, 1.25, woodM)
    } else B(-hw - 0.1, hd - 0.12, hw + 0.1, hd, 0.08, 1.25, upholstery, 0.05)
    const np = f.w > 1.3 ? 2 : 1, pw = (f.w - 0.3) / np
    for (let i = 0; i < np; i++) { const u0 = -hw + 0.12 + i * (pw + 0.06); B(u0, hd - 0.6, u0 + pw, hd - 0.18, 0.5, 0.68, M('linen', '#ffffff'), 0.07); B(u0 + 0.08, hd - 0.68, u0 + pw - 0.08, hd - 0.42, 0.52, 0.7, M('velvet', '#b9a07a'), 0.06) }
    for (const s of [-1, 1]) {
      const u = s * (hw + 0.36)
      if (f.w >= 1.4 && inRoom(u + s * 0.24, hd - 0.25) && inRoom(u - s * 0.24, hd - 0.45)) { B(u - 0.25, hd - 0.48, u + 0.25, hd - 0.04, 0.0, 0.5, woodM, 0.01); B(u - 0.26, hd - 0.49, u + 0.26, hd - 0.03, 0.5, 0.53, stoneM, 0.005); lamp(u, hd - 0.26, 0.53) }
    }
  } else if (/sofa|couch|sectional/.test(t)) {
    const seatH = 0.42, back = 0.22, arm = Math.min(0.22, f.w * 0.08)
    B(-hw + 0.06, -hd + 0.06, hw - 0.06, hd - 0.06, 0, 0.1, darkM)
    B(-hw, -hd, hw, hd, 0.1, 0.3, upholstery, 0.04)
    B(-hw, hd - back, hw, hd, 0.3, 0.8, upholstery, 0.06)
    for (const s of [-1, 1]) B(s > 0 ? hw - arm : -hw, -hd, s > 0 ? hw : -hw + arm, hd, 0.3, 0.6, upholstery, 0.06)
    const inner = f.w - arm * 2, n = Math.max(1, Math.round(inner / 0.75)), cw = inner / n
    for (let i = 0; i < n; i++) { const u0 = -hw + arm + i * cw; B(u0 + 0.01, -hd + 0.02, u0 + cw - 0.01, hd - back, 0.3, seatH + 0.02, upholstery, 0.06); B(u0 + 0.03, hd - back - 0.16, u0 + cw - 0.03, hd - back + 0.02, seatH, 0.78, upholstery, 0.08) }
    for (const s of [-1, 1]) B(s * (hw - arm - 0.3) - 0.2, hd - back - 0.3, s * (hw - arm - 0.3) + 0.2, hd - back - 0.12, seatH, seatH + 0.38, M('velvet', s > 0 ? '#b9a07a' : '#6d7a6a'), 0.08)
  } else if (/armchair|lounge chair/.test(t)) {
    B(-hw, -hd, hw, hd, 0.12, 0.38, upholstery, 0.06); B(-hw, hd - 0.16, hw, hd, 0.38, 0.86, upholstery, 0.07)
    for (const s of [-1, 1]) B(s > 0 ? hw - 0.12 : -hw, -hd, s > 0 ? hw : -hw + 0.12, hd, 0.38, 0.6, upholstery, 0.05)
    for (const [u, v] of [[-hw + 0.06, -hd + 0.06], [hw - 0.06, -hd + 0.06], [hw - 0.06, hd - 0.06], [-hw + 0.06, hd - 0.06]] as const) C(u, v, 0.018, 0.025, 0, 0.12, metalM, 10)
  } else if (/stool/.test(t)) {
    C(0, 0, 0.02, 0.02, 0, 0.62, metalM, 10); C(0, 0, 0.2, 0.2, 0.0, 0.02, metalM); C(0, 0, Math.min(hw, hd), Math.min(hw, hd), 0.62, 0.68, upholstery)
  } else if (/chair/.test(t)) {
    if (inWood) {
      B(-hw + 0.02, -hd + 0.02, hw - 0.02, hd - 0.04, 0.42, 0.45, woodM, 0.01); B(-hw + 0.04, -hd + 0.04, hw - 0.04, hd - 0.08, 0.45, 0.49, M('linen', '#e4d9c6'), 0.015)
      for (const u of [-hw + 0.04, hw - 0.04]) C(u, hd - 0.05, 0.018, 0.018, 0.42, 0.94, woodM, 10)
      for (const h of [0.6, 0.72, 0.84]) B(-hw + 0.04, hd - 0.06, hw - 0.04, hd - 0.035, h, h + 0.07, woodM, 0.005)
    } else { B(-hw + 0.02, -hd + 0.02, hw - 0.02, hd - 0.04, 0.42, 0.5, upholstery, 0.03); B(-hw + 0.02, hd - 0.07, hw - 0.02, hd, 0.5, 0.92, upholstery, 0.03) }
    for (const [u, v] of [[-hw + 0.05, -hd + 0.05], [hw - 0.05, -hd + 0.05], [hw - 0.05, hd - 0.05], [-hw + 0.05, hd - 0.05]] as const) C(u, v, 0.016, 0.02, 0, 0.42, woodM, 10)
  } else if (/dining/.test(t)) {
    B(-hw, -hd, hw, hd, 0.72, 0.76, f.finish ? M(f.finish, f.color) : stoneM, 0.01)
    if (f.w > 1.6) { for (const s of [-1, 1]) B(s * hw * 0.55 - 0.12, -hd * 0.6, s * hw * 0.55 + 0.12, hd * 0.6, 0, 0.72, woodM) } else C(0, 0, 0.22, 0.08, 0, 0.72, woodM)
    const n = Math.max(1, Math.round(f.w / 0.62))
    for (let i = 0; i < n; i++) {
      const u = -hw + f.w * (i + 0.5) / n
      for (const side of [1, -1]) {
        const v0 = side > 0 ? hd + 0.06 : -hd - 0.5, v1 = v0 + 0.44
        B(u - 0.22, v0, u + 0.22, v1, 0.44, 0.52, upholstery, 0.03)
        const bk = side > 0 ? [v1 - 0.07, v1] : [v0, v0 + 0.07]
        B(u - 0.22, bk[0], u + 0.22, bk[1], 0.52, 0.95, upholstery, 0.03)
        for (const [du, dv] of [[-0.18, v0 + 0.05], [0.18, v0 + 0.05], [-0.18, v1 - 0.05], [0.18, v1 - 0.05]] as const) C(u + du, dv, 0.015, 0.018, 0, 0.44, woodM, 8)
      }
    }
    // Pendant over the table.
    const top = lv.height - 0.05, ph = Math.max(1.6, top - 0.75)
    C(0, 0, 0.004, 0.004, ph + 0.2, top, darkM, 6)
    if (f.w > 1.6) B(-hw * 0.7, -0.06, hw * 0.7, 0.06, ph, ph + 0.08, M('led', '#fff3dc'), 0.03); else S(0, 0, 0.22, ph + 0.1, M('led', '#fff3dc'))
    glow(0, 0, ph, 'pendant')
    S(0, 0, 0.12, 0.85, ceramic, 0.8)
  } else if (/coffee|side table|bedside|nightstand|console/.test(t)) {
    const H = /console/.test(t) ? 0.8 : /side|bedside|night/.test(t) ? 0.55 : 0.38
    if (f.w > f.d * 1.4 || /console/.test(t)) { B(-hw, -hd, hw, hd, H - 0.04, H, f.finish ? M(f.finish, f.color) : stoneM, 0.01); B(-hw + 0.06, -hd + 0.06, hw - 0.06, hd - 0.06, 0, H - 0.04, woodM, 0.01) }
    else { C(0, 0, Math.min(hw, hd), Math.min(hw, hd), H - 0.04, H, stoneM, 40); C(0, 0, Math.min(hw, hd) * 0.5, Math.min(hw, hd) * 0.4, 0, H - 0.04, metalM, 24) }
    if (/coffee/.test(t)) { B(-0.2, -0.1, 0.06, 0.12, H, H + 0.06, M('fabric', '#2f3b52')); S(0.22, 0, 0.07, H + 0.1, ceramic, 1.4) }
    if (/console|bedside|nightstand/.test(t)) lamp(hw * 0.5, 0, H)
  } else if (/desk/.test(t)) {
    B(-hw, -hd, hw, hd, 0.72, 0.76, woodM, 0.01); B(hw - 0.45, -hd + 0.05, hw - 0.03, hd - 0.05, 0.1, 0.72, woodM)
    for (const s of [-1]) B(s * hw + 0.03, -hd + 0.05, s * hw + 0.06, hd - 0.05, 0, 0.72, metalM)
    B(-0.3, hd - 0.2, 0.3, hd - 0.17, 0.95, 1.3, darkM); B(-0.04, hd - 0.2, 0.04, hd - 0.12, 0.76, 0.95, metalM); lamp(-hw + 0.2, hd - 0.2, 0.76)
  } else if (/wardrobe|closet|cabinet|shelf|bookcase/.test(t)) {
    const H = f.h ?? (/shelf|book/.test(t) ? 2.1 : 2.6), shelf = /shelf|book/.test(t)
    B(-hw, -hd, hw, hd, 0, H, shelf ? woodM : (f.finish ? M(f.finish, f.color) : woodM))
    if (shelf) { for (let h = 0.4; h < H - 0.1; h += 0.38) { B(-hw + 0.03, -hd - 0.005, hw - 0.03, -hd + 0.02, h - 0.02, h, woodM); for (let u = -hw + 0.1; u < hw - 0.15; u += 0.09 + (Math.sin(u * 37 + h * 11) + 1) * 0.03) B(u, -hd + 0.03, u + 0.04, -hd + 0.25, h, h + 0.22 + Math.sin(u * 13) * 0.04, M('fabric', ['#7b4a3a', '#2f3b52', '#c9b9a0', '#5a6b56'][Math.abs(Math.round(u * 50)) % 4])) } }
    else { const n = Math.max(2, Math.round(f.w / 0.55)); for (let i = 0; i < n; i++) { const u = -hw + f.w * i / n; if (i) B(u - 0.004, -hd - 0.006, u + 0.004, -hd, 0.03, H - 0.03, darkM); B(u + f.w / n - 0.06, -hd - 0.03, u + f.w / n - 0.04, -hd, H * 0.35, H * 0.65, metalM) } }
  } else if (/fridge|refrigerator|freezer/.test(t)) {
    // Two-door fridge freezer in brushed steel: doors with a gap, long handles, plinth. The front faces −v.
    const H = f.h ?? 1.9, steel = M('metal', f.color ?? '#c9ccd0'), split = H * 0.36
    B(-hw, -hd + 0.06, hw, hd, 0.06, H, M('lacquer', '#8d9196'), 0.01); B(-hw + 0.03, -hd + 0.1, hw - 0.03, hd, 0, 0.06, darkM)
    for (const [h0, h1] of [[0.07, split - 0.005], [split + 0.005, H]]) B(-hw, -hd + 0.01, hw, -hd + 0.055, h0, h1, steel, 0.012)
    B(-hw + 0.06, -hd - 0.03, -hw + 0.085, -hd - 0.005, split + 0.1, Math.min(H - 0.15, split + 0.85), darkM); B(-hw + 0.06, -hd - 0.03, -hw + 0.085, -hd - 0.005, split - 0.45, split - 0.08, darkM)
  } else if (/washing|(?<!dish)washer|dryer/.test(t)) {
    // Front-loader: white body, control panel with display, round glass door in a steel ring.
    const H = f.h ?? 0.85, R = Math.min(hw, H / 2) * 0.58
    B(-hw, -hd + 0.02, hw, hd, 0.02, H, ceramic, 0.012); B(-hw + 0.02, -hd + 0.01, hw - 0.02, -hd + 0.03, H - 0.14, H - 0.02, M('lacquer', '#e4e6e8')); B(-0.02, -hd + 0.004, hw * 0.6, -hd + 0.012, H - 0.11, H - 0.05, M('lacquer', '#14161a'))
    const disc = (r: number, v: number, th: number, mat: THREE.Material) => { const m = C(0, v, r, r, H * 0.44 - th / 2, H * 0.44 + th / 2, mat, 40); m.rotation.set(Math.PI / 2, 0, 0); m.rotation.y = 0; m.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a)) }
    disc(R, -hd + 0.01, 0.04, M('metal', '#b9bdc2')); disc(R * 0.78, -hd - 0.005, 0.035, M('lacquer', '#1b2530'))
  } else if (/kitchen|counter|worktop|island/.test(t)) {
    const island = /island/.test(t), body = f.finish ? M(f.finish, f.color) : M('lacquer', f.color ?? '#e9e5de')
    B(-hw + 0.02, -hd + 0.06, hw - 0.02, hd, 0, 0.1, darkM)
    B(-hw, -hd, hw, hd, 0.1, 0.88, body)
    const n = Math.max(1, Math.round(f.w / 0.6))
    for (let i = 0; i < n; i++) { const u = -hw + f.w * i / n; if (i) B(u - 0.003, -hd - 0.005, u + 0.003, -hd, 0.12, 0.86, darkM); B(u + 0.08, -hd - 0.025, u + f.w / n - 0.08, -hd, 0.8, 0.82, metalM) }
    B(-hw - 0.01, -hd - 0.02, hw + 0.01, hd, 0.88, 0.92, stoneM)
    if (island) { for (const s of [-1, 1]) B(s > 0 ? hw - 0.03 : -hw - 0.01, -hd - 0.02, s > 0 ? hw + 0.01 : -hw + 0.03, hd, 0, 0.88, stoneM); const ns = Math.max(1, Math.floor(f.w / 0.6)); for (let i = 0; i < ns; i++) { const u = -hw + f.w * (i + 0.5) / ns; C(u, -hd - 0.35, 0.02, 0.02, 0, 0.66, metalM, 10); C(u, -hd - 0.35, 0.19, 0.19, 0.66, 0.72, upholstery) } }
    else {
      B(-hw, hd - 0.02, hw, hd, 0.92, 1.5, stoneM)
      if (f.w > 1.6) {
        B(-hw, hd - 0.35, hw, hd, 1.5, 2.3, body); for (let i = 1; i < n; i++) { const u = -hw + f.w * i / n; B(u - 0.003, hd - 0.355, u + 0.003, hd - 0.35, 1.52, 2.28, darkM) }
        B(-hw + 0.02, hd - 0.36, hw - 0.02, hd - 0.34, 1.47, 1.5, M('led'))
        B(0.35, -0.2, 0.95, 0.25, 0.92, 0.93, darkM); B(0.4, 0.05, 0.9, hd - 0.05, 1.6, 1.75, M('metal'))
        B(-0.95, -0.2, -0.4, 0.2, 0.89, 0.92, M('metal')); C(-0.67, 0.25, 0.015, 0.015, 0.92, 1.2, metalM, 8)
      }
    }
  } else if (/wc|toilet/.test(t)) {
    B(-0.18, hd - 0.1, 0.18, hd, 0.3, 1.1, M('lacquer', '#f1efea')); B(-0.18, -hd + 0.05, 0.18, hd - 0.1, 0.3, 0.42, ceramic, 0.12)
  } else if (/tub/.test(t) || /^bath$/.test(t)) {
    B(-hw, -hd, hw, hd, 0, 0.58, ceramic, Math.min(0.25, hd * 0.6)); B(-hw + 0.08, -hd + 0.08, hw - 0.08, hd - 0.08, 0.5, 0.585, M('water', '#cfe8ee'), Math.min(0.2, hd * 0.5))
    C(hw - 0.15, hd + 0.12, 0.015, 0.015, 0, 1.0, metalM, 8)
  } else if (/shower/.test(t)) {
    B(-hw, -hd, hw, hd, 0, 0.03, M('stone-clean')); B(-hw, -hd, hw, -hd + 0.012, 0.03, 2.05, M('glass', '#cde3e9'))
    B(-0.15, hd - 0.4, 0.15, hd - 0.1, 2.18, 2.2, metalM); C(0, hd - 0.05, 0.01, 0.01, 1.0, 2.2, metalM, 8)
  } else if (/sink|basin|vanity/.test(t)) {
    B(-hw, -hd, hw, hd, 0.42, 0.82, woodM); B(-hw, -hd, hw, hd, 0.82, 0.85, stoneM)
    const nb = f.w > 1.3 ? 2 : 1
    for (let i = 0; i < nb; i++) { const u = nb === 1 ? 0 : (i ? 1 : -1) * hw * 0.5; C(u, -0.02, 0.2, 0.17, 0.85, 0.98, ceramic, 32); C(u, hd - 0.06, 0.012, 0.012, 0.85, 1.12, metalM, 8) }
    B(-hw + 0.05, hd - 0.02, hw - 0.05, hd, 1.05, 1.95, M('glass', '#dfe9ee')); B(-hw + 0.05, hd - 0.03, hw - 0.05, hd - 0.02, 1.95, 1.97, M('led'))
  } else if (/tv|media/.test(t)) {
    B(-hw, -hd, hw, hd, 0.12, 0.5, woodM, 0.01)
    B(-hw - 0.3, hd - 0.03, hw + 0.3, hd, 0, Math.min(2.6, lv.height - 0.1), M('wood', '#8a6a4c'))
    const tw = Math.min(1.9, f.w * 0.85); B(-tw / 2, hd - 0.07, tw / 2, hd - 0.03, 0.85, 0.85 + tw * 0.5625, M('lacquer', '#0b0c0e'))
  } else if (/fireplace/.test(t)) {
    B(-hw, -hd, hw, hd, 0, 1.0, stoneM); B(-hw * 0.6, -hd - 0.01, hw * 0.6, -hd, 0.2, 0.6, M('led', '#ff9b4a')); glow(0, -hd - 0.2, 0.4, 'fire')
  } else if (/floor lamp|lamp/.test(t)) {
    C(0, 0, 0.16, 0.16, 0, 0.03, metalM); C(0, 0, 0.012, 0.012, 0.03, 1.5, metalM, 8); C(0, 0, 0.22, 0.16, 1.45, 1.75, M('led', '#fff3dc')); glow(0, 0, 1.6)
  } else if (/chandelier|pendant/.test(t)) {
    const top = lv.height - 0.05, R = Math.min(hw, hd)
    C(0, 0, 0.004, 0.004, top - 0.8, top, darkM, 6)
    for (let i = 0; i < 3; i++) { const m = mesh(new THREE.TorusGeometry(R * (1 - i * 0.25), 0.012, 8, 48), metalM, 0, 0, top - 0.8 - i * 0.12); m.rotation.x = Math.PI / 2 }
    S(0, 0, R * 0.3, top - 0.95, M('led', '#fff3dc')); glow(0, 0, top - 0.9, 'chandelier')
  } else if (/art|painting|picture/.test(t)) {
    B(-hw, hd - 0.04, hw, hd, 1.1, 1.1 + Math.max(0.5, f.h ?? f.w * 0.7), M('lacquer', '#1c1c1c')); B(-hw + 0.04, hd - 0.045, hw - 0.04, hd - 0.04, 1.14, 1.06 + Math.max(0.5, f.h ?? f.w * 0.7), M('marble', f.color ?? '#c9a27c'))
  } else if (/mirror/.test(t)) {
    B(-hw, hd - 0.03, hw, hd, 0.9, 0.9 + (f.h ?? 1.2), M('glass', '#e3edf0'))
  } else if (/curtain|drape/.test(t)) {
    for (let u = -hw; u < hw; u += 0.12) B(u, -hd, u + 0.1, hd, 0.02, lv.height - 0.05, M('linen', f.color ?? '#efe9df'), 0.04)
  } else if (/plant|tree/.test(t)) {
    const big = /tree|tall|fiddle|olive/.test(t) || (f.h ?? 0) > 1.4, H = f.h ?? (big ? 2.0 : 0.9)
    C(0, 0, 0.2, 0.17, 0, 0.42, M('concrete', '#d8d2c8'), 24)
    if (big) { C(0, 0, 0.025, 0.03, 0.42, H * 0.75, M('wood', '#6b4a33'), 8); for (let i = 0; i < 6; i++) S(Math.sin(i * 1.7) * 0.22, Math.cos(i * 2.3) * 0.22, 0.22 + (i % 3) * 0.04, H * 0.62 + (i % 3) * 0.18, M('grass', i % 2 ? '#4f7a3c' : '#3f6530'), 0.9) }
    else for (let i = 0; i < 7; i++) { const m = mesh(new THREE.ConeGeometry(0.07, H - 0.3, 5), M('grass', i % 2 ? '#5d8a45' : '#476f35'), Math.sin(i) * 0.08, Math.cos(i) * 0.08, 0.42 + (H - 0.3) / 2); m.rotation.z = Math.sin(i * 2) * 0.35; m.rotation.x = Math.cos(i * 2) * 0.35 }
  } else if (/rug|carpet/.test(t)) {
    B(-hw, -hd, hw, hd, 0.006, 0.02, M('rug', f.color))
  } else if (/car/.test(t) && !/carpet/.test(t)) {
    if (/parking/.test(t)) B(-hw, -hd, hw, hd, 0, 0.01, M('concrete'))
    else { B(-hw + 0.05, -hd, hw - 0.05, hd, 0.3, 0.9, M('metal', f.color ?? '#4b6a88'), 0.12); B(-hw + 0.15, -hd + 0.9, hw - 0.15, hd - 1.2, 0.9, 1.4, M('glass'), 0.1) }
  } else if (/pool/.test(t)) {
    B(-hw, -hd, hw, hd, -0.02, 0.02, M('water'))
    for (const s of [-1, 1]) B(-hw - 0.3, s > 0 ? hd : -hd - 0.3, hw + 0.3, s > 0 ? hd + 0.3 : -hd, 0, 0.05, M('stone-clean'))
  } else if (/stair/.test(t)) {
    const n = Math.max(3, Math.round(f.d / 0.28)), rise = (f.h ?? lv.height + 0.3) / n
    for (let i = 0; i < n; i++) { B(-hw, -hd + f.d * i / n, hw, -hd + f.d * (i + 1) / n, rise * i, rise * (i + 1) - 0.03, M('smooth', '#efece6')); B(-hw, -hd + f.d * i / n, hw, -hd + f.d * (i + 1) / n, rise * (i + 1) - 0.03, rise * (i + 1), stoneM) }
  } else {
    B(-hw, -hd, hw, hd, 0, f.h ?? 0.8, f.finish ? M(f.finish, f.color) : woodM, 0.01)
  }
  return g
}

/** Recessed downlights in a grid on each ceiling (walk mode and interior renders). */
export function downlights(b: Building, levelIds: Set<string>, root: THREE.Group) {
  const lights: { p: THREE.Vector3; kind: string }[] = root.userData.lights ?? (root.userData.lights = [])
  const geo = new THREE.CylinderGeometry(0.06, 0.06, 0.01, 16); geo.userData.shared = true
  const mat = finishMaterial('led', '#fff6e8')
  for (const r of b.rooms.filter(r => levelIds.has(r.level) && r.ceiling?.style !== 'coffered' && r.ceiling?.style !== 'beams')) {
    const zone = downlightZone(b, r)
    const spots: Pt[] = []
    if (zone.path) {
      // Evenly along the dropped border, about every 1.3 m.
      const p = zone.path
      for (let i = 0; i < p.length; i++) {
        const a = p[i], c = p[(i + 1) % p.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]), n = Math.max(1, Math.round(L / 1.3))
        for (let k = 0; k < n; k++) spots.push([a[0] + (c[0] - a[0]) * (k + 0.5) / n, a[1] + (c[1] - a[1]) * (k + 0.5) / n])
      }
    } else {
      const xs = r.polygon.map(p => p[0]), ys = r.polygon.map(p => p[1])
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
      const nx = Math.max(1, Math.round((x1 - x0) / 1.6)), ny = Math.max(1, Math.round((y1 - y0) / 1.6))
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) spots.push([x0 + (x1 - x0) * (i + 0.5) / nx, y0 + (y1 - y0) * (j + 0.5) / ny])
    }
    let k = 0
    for (const p of spots) {
      if (!pointInPolygon(p, r.polygon)) continue
      const m = new THREE.Mesh(geo, mat); m.position.set(p[0], zone.z - 0.012, -p[1]); m.name = `Downlight ${r.name}`; root.add(m)
      if (k++ % 2 === 0) lights.push({ p: new THREE.Vector3(p[0], zone.z - 0.2, -p[1]), kind: 'down' })
    }
  }
}
