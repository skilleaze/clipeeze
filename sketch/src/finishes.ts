// Real-looking surface finishes for the 3D view: textures drawn in code (no downloads), mapped in
// world metres so a stone course or a paver is the same size on every surface.
import * as THREE from 'three'
import type { Finish } from './model'

interface Spec { tint: string; size: number; rough: number; metal?: number; draw?: (g: CanvasRenderingContext2D, w: number, h: number, r: () => number) => void; emissive?: string; opacity?: number }

let seed = 7
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
const grey = (l: number, a = 1) => `hsla(0,0%,${Math.max(0, Math.min(100, l))}%,${a})`

const speckle = (n: number, lo: number, hi: number, s = 1.5) => (g: CanvasRenderingContext2D, w: number, h: number, r: () => number) => {
  g.fillStyle = grey(92); g.fillRect(0, 0, w, h)
  for (let i = 0; i < n; i++) { g.fillStyle = grey(lo + r() * (hi - lo), 0.18 + r() * 0.2); g.fillRect(r() * w, r() * h, s, s) }
}
const courses = (rowLo: number, rowHi: number, lenLo: number, lenHi: number, joint: number, lumLo: number, lumHi: number) => (g: CanvasRenderingContext2D, w: number, h: number, r: () => number) => {
  g.fillStyle = grey(55); g.fillRect(0, 0, w, h)
  let y = 0
  while (y < h) {
    const rh = rowLo + r() * (rowHi - rowLo); let x = -r() * lenHi
    while (x < w) {
      const rw = lenLo + r() * (lenHi - lenLo)
      g.fillStyle = grey(lumLo + r() * (lumHi - lumLo)); g.fillRect(x + joint, y + joint, rw - joint * 2, rh - joint * 2)
      for (let k = 0; k < 6; k++) { g.fillStyle = grey(lumLo - 10 + r() * 30, 0.12); g.fillRect(x + r() * rw, y + r() * rh, 3, 2) }
      x += rw
    }
    y += rh
  }
}
const bond = (bw: number, bh: number, joint: number, lumLo: number, lumHi: number, mortar = 78) => (g: CanvasRenderingContext2D, w: number, h: number, r: () => number) => {
  g.fillStyle = grey(mortar); g.fillRect(0, 0, w, h)
  for (let row = 0; row * bh < h; row++) for (let c = -1; c * bw < w; c++) {
    const x = c * bw + (row % 2 ? bw / 2 : 0)
    g.fillStyle = grey(lumLo + r() * (lumHi - lumLo)); g.fillRect(x + joint, row * bh + joint, bw - joint * 2, bh - joint * 2)
  }
}
const grid = (cell: number, joint: number, lumLo: number, lumHi: number, groutL = 70) => (g: CanvasRenderingContext2D, w: number, h: number, r: () => number) => {
  g.fillStyle = grey(groutL); g.fillRect(0, 0, w, h)
  for (let y = 0; y < h; y += cell) for (let x = 0; x < w; x += cell) { g.fillStyle = grey(lumLo + r() * (lumHi - lumLo)); g.fillRect(x + joint, y + joint, cell - joint * 2, cell - joint * 2) }
}
const planks = (pw: number, vertical: boolean, lumLo: number, lumHi: number) => (g: CanvasRenderingContext2D, w: number, h: number, r: () => number) => {
  const W = vertical ? w : h, L = vertical ? h : w
  if (!vertical) { g.translate(w, 0); g.rotate(Math.PI / 2) }
  for (let x = 0; x < W; x += pw) {
    g.fillStyle = grey(lumLo + r() * (lumHi - lumLo)); g.fillRect(x, 0, pw, L)
    for (let k = 0; k < 10; k++) {
      g.strokeStyle = grey(lumLo - 18 + r() * 40, 0.25); g.lineWidth = 0.6 + r() * 1.4
      const xx = x + r() * pw; g.beginPath(); g.moveTo(xx, 0); g.bezierCurveTo(xx + r() * 6 - 3, L * 0.3, xx + r() * 6 - 3, L * 0.7, xx + r() * 4 - 2, L); g.stroke()
    }
    g.fillStyle = grey(lumLo - 25, 0.7); g.fillRect(x, 0, 1.5, L)
  }
  g.setTransform(1, 0, 0, 1, 0, 0)
}

const SPECS: Record<Finish, Spec> = {
  plaster: { tint: '#efe9dd', size: 2.5, rough: 0.92, draw: speckle(7000, 55, 100) },
  smooth: { tint: '#f4f2ee', size: 3, rough: 0.7, draw: speckle(1500, 70, 100, 1) },
  stone: { tint: '#b9ad9b', size: 2.2, rough: 0.9, draw: courses(14, 34, 50, 150, 1.6, 62, 92) },
  'stone-clean': { tint: '#c9c1b4', size: 1.2, rough: 0.75, draw: grid(128, 2, 80, 92, 55) },
  brick: { tint: '#b26a4c', size: 1.3, rough: 0.9, draw: bond(84, 26, 2, 62, 88, 92) },
  wood: { tint: '#a56d45', size: 1.2, rough: 0.6, draw: planks(32, true, 62, 90) },
  walnut: { tint: '#5a3e2b', size: 1.2, rough: 0.5, draw: planks(48, true, 66, 92) },
  granite: { tint: '#76726c', size: 1.5, rough: 0.4, draw: speckle(16000, 20, 100, 2) },
  marble: { tint: '#ece9e4', size: 2, rough: 0.25, draw: (g, w, h, r) => { g.fillStyle = grey(96); g.fillRect(0, 0, w, h); for (let i = 0; i < 14; i++) { g.strokeStyle = grey(60 + r() * 25, 0.35); g.lineWidth = 0.5 + r() * 2; g.beginPath(); let x = r() * w, y = 0; g.moveTo(x, y); while (y < h) { x += r() * 40 - 20; y += 20 + r() * 30; g.lineTo(x, y) } g.stroke() } } },
  concrete: { tint: '#b7b4ae', size: 2.4, rough: 0.85, draw: (g, w, h, r) => { speckle(9000, 50, 100, 2)(g, w, h, r); g.fillStyle = grey(60, 0.25); for (let y = 0; y < h; y += 128) g.fillRect(0, y, w, 1.5); for (const [x, y] of [[64, 64], [192, 64], [64, 192], [192, 192]]) { g.beginPath(); g.arc(x * w / 256, y * h / 256, 2.5, 0, 7); g.fill() } } },
  tile: { tint: '#e6e1d8', size: 1.2, rough: 0.35, draw: grid(128, 1.5, 88, 96, 72) },
  charcoal: { tint: '#2f3033', size: 2, rough: 0.55, metal: 0.25 },
  metal: { tint: '#b8bcc2', size: 2, rough: 0.35, metal: 0.7 },
  gold: { tint: '#c9a45c', size: 2, rough: 0.35, metal: 0.8 },
  glass: { tint: '#1f2a33', size: 2, rough: 0.06, metal: 0.5, opacity: 0.82 },
  'roof-tile': { tint: '#3c3d40', size: 1.4, rough: 0.8, draw: (g, w, h, r) => { for (let y = 0; y < h; y += 32) { g.fillStyle = grey(70 + r() * 8); g.fillRect(0, y, w, 32); g.fillStyle = grey(40, 0.6); g.fillRect(0, y + 28, w, 4); for (let x = (y / 32) % 2 ? 0 : 20; x < w; x += 40) { g.fillStyle = grey(50, 0.5); g.fillRect(x, y, 2, 28) } } } },
  'metal-roof': { tint: '#4a4f57', size: 2, rough: 0.45, metal: 0.5, draw: (g, w, h) => { g.fillStyle = grey(85); g.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 64) { g.fillStyle = grey(100); g.fillRect(x, 0, 6, h); g.fillStyle = grey(60); g.fillRect(x + 6, 0, 3, h) } } },
  shingle: { tint: '#5a4f48', size: 1.6, rough: 0.9, draw: (g, w, h, r) => { for (let y = 0; y < h; y += 26) { let x = -r() * 40; while (x < w) { const sw = 30 + r() * 40; g.fillStyle = grey(55 + r() * 35); g.fillRect(x, y, sw - 2, 24); x += sw } } } },
  pavers: { tint: '#b3aea6', size: 1.6, rough: 0.85, draw: bond(32, 16, 1, 74, 92, 50) },
  'pavers-dark': { tint: '#4a4947', size: 1.6, rough: 0.85, draw: bond(32, 16, 1, 70, 95, 40) },
  herringbone: { tint: '#7c7873', size: 1.2, rough: 0.85, draw: (g, w, h, r) => { g.fillStyle = grey(45); g.fillRect(0, 0, w, h); g.translate(w / 2, h / 2); g.rotate(Math.PI / 4); const S = w, tw = 32, th = 16; for (let i = -S; i < S; i += th) for (let j = -S; j < S; j += tw * 2) { const o = (Math.round(i / th) % 2) * th; g.fillStyle = grey(70 + r() * 25); g.fillRect(j + o + 1, i + 1, tw - 2, th - 2); g.fillRect(j + o + tw + 1, i + 1, th - 2, tw - 2) } g.setTransform(1, 0, 0, 1, 0, 0) } },
  gravel: { tint: '#c4bcae', size: 1.5, rough: 1, draw: speckle(22000, 30, 100, 2.5) },
  grass: { tint: '#6f9248', size: 3, rough: 1, draw: (g, w, h, r) => { g.fillStyle = grey(80); g.fillRect(0, 0, w, h); for (let i = 0; i < 26000; i++) { g.fillStyle = grey(55 + r() * 45, 0.5); g.fillRect(r() * w, r() * h, 1, 2 + r() * 3) } } },
  water: { tint: '#3f9fc4', size: 4, rough: 0.05, metal: 0.2, opacity: 0.88, draw: (g, w, h, r) => { g.fillStyle = grey(85); g.fillRect(0, 0, w, h); for (let i = 0; i < 60; i++) { g.strokeStyle = grey(100, 0.35); g.lineWidth = 1 + r() * 2; g.beginPath(); const y = r() * h, x = r() * w; g.moveTo(x, y); g.quadraticCurveTo(x + 20, y - 6, x + 40 + r() * 30, y); g.stroke() } } },
  deck: { tint: '#9a6a45', size: 1.4, rough: 0.7, draw: planks(24, false, 62, 92) },
  led: { tint: '#fff0d0', size: 2, rough: 0.4, emissive: '#ffc47a' },
  oak: { tint: '#c9a57c', size: 1.2, rough: 0.55, draw: planks(28, true, 70, 95) },
  fabric: { tint: '#b9b2a7', size: 0.6, rough: 0.95, draw: (g, w, h, r) => { g.fillStyle = grey(88); g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 2) { g.fillStyle = grey(78 + r() * 18, 0.6); g.fillRect(0, y, w, 1) } for (let x = 0; x < w; x += 2) { g.fillStyle = grey(80 + r() * 16, 0.35); g.fillRect(x, 0, 1, h) } } },
  velvet: { tint: '#3f4f6b', size: 0.8, rough: 0.75, draw: speckle(9000, 70, 100, 1.5) },
  leather: { tint: '#7a4b31', size: 0.6, rough: 0.5, draw: speckle(12000, 60, 100, 1.2) },
  linen: { tint: '#efebe4', size: 0.5, rough: 0.95, draw: (g, w, h, r) => { g.fillStyle = grey(92); g.fillRect(0, 0, w, h); for (let i = 0; i < 4000; i++) { g.fillStyle = grey(78 + r() * 22, 0.4); g.fillRect(r() * w, r() * h, 3 + r() * 6, 1) } } },
  rug: { tint: '#cfc4b2', size: 1.0, rough: 1, draw: (g, w, h, r) => { g.fillStyle = grey(86); g.fillRect(0, 0, w, h); for (let i = 0; i < 30000; i++) { g.fillStyle = grey(70 + r() * 30, 0.35); g.fillRect(r() * w, r() * h, 1.5, 1.5) } g.strokeStyle = grey(64, 0.5); g.lineWidth = 6; g.strokeRect(14, 14, w - 28, h - 28) } },
  lacquer: { tint: '#f1eee8', size: 2, rough: 0.25 },
}

const texCache = new Map<Finish, THREE.CanvasTexture>()
function texture(f: Finish): THREE.CanvasTexture | null {
  const spec = SPECS[f]; if (!spec.draw || typeof document === 'undefined') return null
  let t = texCache.get(f)
  if (!t) {
    const c = document.createElement('canvas'); c.width = c.height = 256
    seed = 7 + f.length * 131
    spec.draw(c.getContext('2d')!, 256, 256, rand)
    t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8
    texCache.set(f, t)
  }
  return t
}

const matCache = new Map<string, THREE.MeshStandardMaterial>()
/** A material for a finish, optionally tinted. Textured materials carry their tile size for world UVs. */
export function finishMaterial(f: Finish, tint?: string, opts: { side?: THREE.Side; opacity?: number } = {}): THREE.MeshStandardMaterial {
  const key = `${f}|${tint ?? ''}|${opts.side ?? 0}|${opts.opacity ?? ''}`
  let m = matCache.get(key)
  if (!m) {
    const s = SPECS[f]
    m = new THREE.MeshStandardMaterial({ color: tint || s.tint, roughness: s.rough, metalness: s.metal ?? 0, map: texture(f), side: opts.side ?? THREE.FrontSide })
    if (s.opacity != null) { m.transparent = true; m.opacity = opts.opacity ?? s.opacity; m.userData.clear = s.opacity / m.opacity }
    if (s.emissive) { m.emissive = new THREE.Color(s.emissive); m.emissiveIntensity = 0.25; m.userData.glow = 'led' }
    if (f === 'glass') { m.emissive = new THREE.Color('#ffb36b'); m.emissiveIntensity = 0; m.userData.glow = 'glass' }
    m.name = tint ? `${f} ${tint}` : f
    m.userData.tile = s.size
    matCache.set(key, m)
  }
  return m
}
/** Patterned wallpaper: a linen-like ground in the wall's colour with a repeat printed in gold or a tone of the ground. */
const WALLPAPERS: Record<string, { size: number; gold?: boolean; draw: (g: CanvasRenderingContext2D, n: number) => void }> = {
  damask: { size: 0.9, gold: true, draw: (g, n) => half(g, n, (x, y) => {
    const s = n * 0.215
    for (const [dx, dy] of [[0, -1.5], [0, 1.5]]) { g.beginPath(); g.arc(x + dx * s, y + dy * s, s * 0.09, 0, Math.PI * 2); g.fill() }
    for (let i = -2; i <= 2; i++) leaf(g, x, y + s * 0.1, s * (0.62 - Math.abs(i) * 0.08), -Math.PI / 2 + i * 0.5)
    for (const k of [1, -1]) {
      g.beginPath(); g.moveTo(x, y - s * 1.15); g.bezierCurveTo(x + k * s * 1.1, y - s * 0.5, x + k * s * 1.05, y + s * 0.5, x, y + s * 1.15); g.stroke()
      leaf(g, x, y + s * 0.15, s * 0.6, Math.PI / 2 + k * 0.35)
      g.beginPath(); g.moveTo(x, y - s * 1.5); g.bezierCurveTo(x + k * s * 1.7, y - s * 0.7, x + k * s * 1.6, y + s * 0.7, x, y + s * 1.5); g.globalAlpha *= 0.5; g.stroke(); g.globalAlpha *= 2
      g.beginPath(); g.moveTo(x, y + s * 1.15); g.bezierCurveTo(x + k * s * 0.5, y + s * 0.95, x + k * s * 0.95, y + s * 1.1, x + k * s * 0.8, y + s * 0.7); g.stroke()
      g.beginPath(); g.moveTo(x, y - s * 1.15); g.bezierCurveTo(x + k * s * 0.5, y - s * 1.25, x + k * s * 0.9, y - s * 1.1, x + k * s * 0.7, y - s * 0.8); g.stroke()
    }
  }) },
  floral: { size: 1.1, draw: (g, n) => half(g, n, (x, y, k) => {
    flower(g, x, y, n * 0.15); flower(g, x + n * 0.21 * k, y + n * 0.17, n * 0.08); flower(g, x - n * 0.2 * k, y + n * 0.02, n * 0.05)
    for (const [dx, dy, a] of [[-0.15, 0.1, 2.5], [0.13, -0.14, -0.8], [-0.1, -0.15, -2.3]]) leaf(g, x + dx * n * k, y + dy * n, n * 0.1, k > 0 ? a : Math.PI - a)
    g.beginPath(); g.moveTo(x, y + n * 0.1); g.quadraticCurveTo(x - k * n * 0.06, y + n * 0.2, x + k * n * 0.05, y + n * 0.27); g.stroke()
  }) },
  botanical: { size: 0.95, draw: (g, n) => half(g, n, (x, y, k) => {
    g.beginPath(); g.moveTo(x - k * n * 0.05, y + n * 0.24); g.quadraticCurveTo(x + k * n * 0.05, y, x, y - n * 0.24); g.stroke()
    for (let i = 0; i < 6; i++) { const t = y + n * (0.19 - i * 0.075), L = n * (0.15 - i * 0.013); leaf(g, x, t, L, -0.55); leaf(g, x, t, L, Math.PI + 0.55) }
  }) },
  arabesque: { size: 0.6, gold: true, draw: (g, n) => {
    for (const [x, y] of [[0, 0], [n, 0], [0, n], [n, n], [n / 2, n / 2]]) for (const q of [0, Math.PI / 4]) for (const r of [0.33, 0.2]) {
      g.beginPath(); for (let i = 0; i < 4; i++) { const a = q + i * Math.PI / 2; g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * n * r, y + Math.sin(a) * n * r) } g.closePath(); g.stroke()
    }
    g.beginPath(); g.moveTo(n / 2, 0); g.lineTo(n / 2, n * 0.17); g.moveTo(n / 2, n); g.lineTo(n / 2, n * 0.83); g.moveTo(0, n / 2); g.lineTo(n * 0.17, n / 2); g.moveTo(n, n / 2); g.lineTo(n * 0.83, n / 2); g.stroke()
  } },
  geometric: { size: 0.7, gold: true, draw: (g, n) => {
    for (let r = 0; r <= 4; r++) for (let c = -1; c <= 2; c++) for (let k = 1; k <= 4; k++) { g.beginPath(); g.arc(c * n / 2 + (r % 2 ? n / 4 : 0), n - r * n / 4, n * 0.06 * k, Math.PI, 0); g.stroke() }
  } },
  stripes: { size: 0.48, draw: (g, n) => { for (let i = 0; i < 4; i++) { g.globalAlpha *= 0.55; g.fillRect(i * n / 4, 0, n / 8, n); g.globalAlpha /= 0.55; g.fillRect(i * n / 4 + n * 0.175, 0, n / 128, n) } } },
}
/** A half-drop repeat: the motif at the centre and at the four corners, so the tile joins on every side. */
const half = (_g: CanvasRenderingContext2D, n: number, motif: (x: number, y: number, k: 1 | -1) => void) => { motif(n / 2, n / 2, 1); for (const [x, y] of [[0, 0], [n, 0], [0, n], [n, n]]) motif(x, y, -1); for (const [x, y] of [[-n / 2, n / 2], [n * 1.5, n / 2], [n / 2, -n / 2], [n / 2, n * 1.5]]) motif(x, y, 1) }
const leaf = (g: CanvasRenderingContext2D, x: number, y: number, L: number, a: number) => { g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(L * 0.5, -L * 0.3, L, 0); g.quadraticCurveTo(L * 0.5, L * 0.3, 0, 0); g.fill(); g.restore() }
const flower = (g: CanvasRenderingContext2D, x: number, y: number, R: number) => { const a0 = g.globalAlpha; for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; g.globalAlpha = a0 * 0.7; g.beginPath(); g.ellipse(x + Math.cos(a) * R * 0.55, y + Math.sin(a) * R * 0.55, R * 0.5, R * 0.32, a, 0, Math.PI * 2); g.fill() } g.globalAlpha = a0; g.beginPath(); g.arc(x, y, R * 0.2, 0, Math.PI * 2); g.fill() }

export function wallpaperMaterial(style: string, tint = '#e9dfcb'): THREE.MeshStandardMaterial {
  const name = Object.keys(WALLPAPERS).find(k => style.includes(k.slice(0, 6))) ?? 'damask', key = `wallpaper|${name}|${tint}`
  let m = matCache.get(key)
  if (!m) {
    const W = WALLPAPERS[name], n = 512, c = document.createElement('canvas'); c.width = c.height = n
    const g = c.getContext('2d')!, base = new THREE.Color(tint), hsl = { h: 0, s: 0, l: 0 }; base.getHSL(hsl, THREE.SRGBColorSpace)
    g.fillStyle = tint; g.fillRect(0, 0, n, n)
    g.globalAlpha = 0.05; for (let i = 0; i < n; i += 4) { g.fillStyle = i % 8 ? '#000' : '#fff'; g.fillRect(i, 0, 1, n); g.fillRect(0, i, n, 1) }
    const dark = hsl.l < 0.5
    const ink = W.gold ? (dark ? '#c9a45c' : '#a8834a') : `hsl(${hsl.h * 360},${Math.min(60, hsl.s * 100 + 8)}%,${dark ? hsl.l * 100 + 24 : hsl.l * 100 - 22}%)`
    g.globalAlpha = W.gold ? 0.75 : 0.6; g.fillStyle = g.strokeStyle = ink; g.lineWidth = n * 0.006; g.lineCap = 'round'
    W.draw(g, n)
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
    m = new THREE.MeshStandardMaterial({ color: '#ffffff', map: t, roughness: 0.85 }); m.name = key; m.userData.tile = W.size
    matCache.set(key, m)
  }
  return m
}
export const finishTint = (f: Finish) => SPECS[f].tint

/** Every material that glows at night, so the lighting modes can turn them up. */
export function glowMaterials() { return [...matCache.values()].filter(m => m.userData.glow) }

/**
 * Gives every textured mesh UVs in world metres (box projection by face direction),
 * so textures keep their real size whatever the shape. Call after the tree is positioned.
 */
export function worldUVs(root: THREE.Object3D) {
  root.updateMatrixWorld(true)
  const p = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3()
  root.traverse(o => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || mesh.geometry.userData.shared) return
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const tile = Math.max(...mats.map(m => (m as THREE.MeshStandardMaterial).map ? (m.userData.tile ?? 0) : 0))
    if (!tile) return
    const g = mesh.geometry, pos = g.attributes.position, nor = g.attributes.normal
    if (!pos || !nor) return
    nm.getNormalMatrix(mesh.matrixWorld)
    const uv = new Float32Array(pos.count * 2)
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
      n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize()
      const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z)
      let u: number, v: number
      if (ay >= ax && ay >= az) { u = p.x; v = p.z } else if (ax >= az) { u = p.z; v = p.y } else { u = p.x; v = p.y }
      uv[i * 2] = u / tile; uv[i * 2 + 1] = v / tile
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  })
}
