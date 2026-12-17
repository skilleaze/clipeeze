// Interactive 3D view: orbit around the building or walk through it at eye height.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Studio } from './studio'
import type { LightMode } from './studio'
import type { Building, Pt } from './model'
import { buildingBounds, levelOf, wallDir } from './model'
import type { BuildOpts, WallSolid } from './build3d'
import { buildScene } from './build3d'
import { gaps, outsideSign } from './plan2d'
import { autoViews, frontOf } from './renders'
import { SITE } from './details3d'

export type ViewMode = 'orbit' | 'walk'
export type { LightMode }

const EYE = 1.6, RADIUS = 0.25, SPEED = 2.2

export class Viewer {
  renderer: THREE.WebGLRenderer
  studio: Studio
  scene: THREE.Scene
  camera = new THREE.PerspectiveCamera(55, 1, 0.05, 2000)
  orbit: OrbitControls
  model: THREE.Group | null = null
  solids: WallSolid[] = []
  mode: ViewMode = 'orbit'
  building: Building | null = null
  walkLevel = 0
  private keys = new Set<string>()
  private yaw = 0; private pitch = 0
  private drag: { x: number; y: number } | null = null
  private raf = 0; private last = performance.now()
  private ro: ResizeObserver
  get light(): LightMode { return this.studio.light }
  /** Orthographic camera for true elevations and the bird's-eye plan view; null in normal 3D. */
  ortho: THREE.OrthographicCamera | null = null
  private orthoControls: OrbitControls | null = null
  view = 'free'
  get active(): THREE.PerspectiveCamera | THREE.OrthographicCamera { return this.ortho ?? this.camera }
  onModeChange?: (m: ViewMode) => void
  touchMove = { f: 0, r: 0 }

  el: HTMLElement
  constructor(el: HTMLElement) {
    this.el = el
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    this.renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    el.appendChild(this.renderer.domElement)
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.style.touchAction = 'none'
    const small = Math.min(window.innerWidth, window.innerHeight) < 700
    // Phones skip ambient occlusion and bloom to stay smooth; stills still use the full chain.
    this.studio = new Studio(this.renderer, { shadow: small ? 2048 : 4096, quality: !small })
    this.scene = this.studio.scene
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement)
    this.orbit.enableDamping = true
    this.orbit.maxPolarAngle = Math.PI * 0.495
    this.orbit.minDistance = 2; this.orbit.maxDistance = 300
    this.bindWalk()
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el)
    this.resize()
    this.loop()
  }

  setModel(b: Building, opts: BuildOpts & { keepCamera?: boolean } = {}) {
    const first = !this.building
    this.building = b
    if (this.model) { this.scene.remove(this.model); disposeTree(this.model) }
    const { root, solids } = buildScene(b, { ...opts, ceilings: this.mode === 'walk' || opts.ceilings })
    this.model = root; this.solids = solids
    this.studio.place(root, b)
    if (this.ortho) { this.hiddenSite = []; this.goView(this.view) }
    if (first || !opts.keepCamera) this.frame()
  }

  /** Day, golden hour or night: sky, sun, reflections, window glow and lamps. */
  setLight(m: LightMode) { this.studio.setLight(m, this.mode === 'walk') }

  /** Classic three-quarter view of the front of the building. */
  frame() {
    if (!this.building) return
    const bb = buildingBounds(this.building)
    const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2, size = Math.max(8, bb.maxX - bb.minX, bb.maxY - bb.minY)
    const h = Math.max(...this.building.levels.map(l => l.elevation + l.height))
    this.orbit.target.set(cx, h * 0.35, -cy)
    this.camera.position.set(cx - size * 0.85, h + size * 0.55, -cy + size * 1.25)
    this.camera.lookAt(this.orbit.target)
    this.orbit.update()
  }

  /** Top-down view, handy with the roof hidden. */
  topView() {
    if (!this.building) return
    const bb = buildingBounds(this.building)
    const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2, size = Math.max(8, bb.maxX - bb.minX, bb.maxY - bb.minY)
    this.setMode('orbit')
    this.orbit.target.set(cx, 0, -cy)
    this.camera.position.set(cx, size * 1.6, -cy + 0.01)
    this.orbit.update()
  }

  setMode(m: ViewMode) {
    this.leaveOrtho()
    if (m === this.mode) return
    this.mode = m
    this.orbit.enabled = m === 'orbit'
    this.setLight(this.light)
    if (m === 'walk') this.enterWalk()
    else this.frame()
    this.onModeChange?.(m)
  }

  private enterWalk() {
    const b = this.building; if (!b) return
    const lv = levelOf(b, b.levels[this.walkLevel]?.id ?? b.levels[0].id)
    // Start outside the main entrance, looking at it.
    let start: Pt | null = null, look: Pt | null = null
    const doors = b.openings.filter(o => /door/.test(o.type) && o.type !== 'garage-door')
    for (const o of doors.sort((x, y) => (y.type === 'double-door' ? 1 : 0) - (x.type === 'double-door' ? 1 : 0))) {
      const w = b.walls.find(x => x.id === o.wall)
      if (!w || !w.exterior || w.level !== lv.id) continue
      const d = wallDir(w), n: Pt = [-d[1], d[0]], s = outsideSign(b, w)
      const c: Pt = [w.a[0] + d[0] * o.at, w.a[1] + d[1] * o.at]
      start = [c[0] + n[0] * s * 3, c[1] + n[1] * s * 3]; look = c; break
    }
    if (!start) {
      const r = b.rooms.find(r => r.level === lv.id)
      const bb = buildingBounds(b, lv.id)
      start = r ? r.polygon.reduce((a, p) => [a[0] + p[0] / r.polygon.length, a[1] + p[1] / r.polygon.length] as Pt, [0, 0] as Pt) : [(bb.minX + bb.maxX) / 2, bb.minY - 3]
      look = [start[0], start[1] + 1]
    }
    this.camera.position.set(start[0], lv.elevation + EYE, -start[1])
    this.yaw = Math.atan2(-(look![0] - start[0]), (look![1] - start[1]))
    this.pitch = -0.05
    this.applyLook()
    if (this.building) this.setModel(this.building, { keepCamera: true, ceilings: true })
  }

  private applyLook() {
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
  }

  private bindWalk() {
    const c = this.renderer.domElement
    const down = (e: PointerEvent) => { if (this.mode !== 'walk') return; this.drag = { x: e.clientX, y: e.clientY }; c.setPointerCapture(e.pointerId) }
    const move = (e: PointerEvent) => {
      if (this.mode !== 'walk' || !this.drag) return
      this.yaw -= (e.clientX - this.drag.x) * 0.004; this.pitch -= (e.clientY - this.drag.y) * 0.004
      this.pitch = Math.max(-1.3, Math.min(1.3, this.pitch)); this.drag = { x: e.clientX, y: e.clientY }; this.applyLook()
    }
    const up = () => { this.drag = null }
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up)
    const kd = (e: KeyboardEvent) => {
      if (this.mode !== 'walk' || (e.target as HTMLElement)?.closest?.('input,textarea,select')) return
      const k = e.key.toLowerCase()
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) { this.keys.add(k); e.preventDefault() }
    }
    const ku = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase())
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku)
    this.unbind = () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku) }
  }
  private unbind = () => {}

  private step(dt: number) {
    if (this.mode !== 'walk') return
    const k = this.keys
    let f = this.touchMove.f + ((k.has('w') || k.has('arrowup')) ? 1 : 0) - ((k.has('s') || k.has('arrowdown')) ? 1 : 0)
    let r = this.touchMove.r + (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0)
    const turn = (k.has('arrowleft') ? 1 : 0) - (k.has('arrowright') ? 1 : 0)
    if (turn) { this.yaw += turn * dt * 1.6; this.applyLook() }
    if (!f && !r) return
    const len = Math.hypot(f, r); f /= len; r /= len
    const sp = SPEED * (k.has('shift') ? 2 : 1) * dt
    // Forward in three is -z rotated by yaw. Convert to plan coordinates (x, y = -z).
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw)
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw)
    const dx = (fx * f + rx * r) * sp, dz = (fz * f + rz * r) * sp
    const p = this.camera.position
    const tryMove = (nx: number, nz: number) => { if (!this.hits([nx, -nz])) { p.x = nx; p.z = nz; return true } return false }
    if (!tryMove(p.x + dx, p.z + dz)) { tryMove(p.x + dx, p.z) || tryMove(p.x, p.z + dz) }
  }

  private hits(q: Pt) {
    const b = this.building; if (!b) return false
    const lvId = b.levels[this.walkLevel]?.id ?? b.levels[0].id
    for (const s of this.solids) {
      if (s.level !== lvId) continue
      const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], l2 = dx * dx + dy * dy
      const t = l2 ? Math.max(0, Math.min(1, ((q[0] - s.a[0]) * dx + (q[1] - s.a[1]) * dy) / l2)) : 0
      if (Math.hypot(q[0] - s.a[0] - t * dx, q[1] - s.a[1] - t * dy) < s.t / 2 + RADIUS) return true
    }
    return false
  }

  setWalkLevel(i: number) {
    const b = this.building; if (!b) return
    this.walkLevel = Math.max(0, Math.min(b.levels.length - 1, i))
    const lv = b.levels[this.walkLevel]
    this.camera.position.y = lv.elevation + EYE
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000); this.last = now
    if (this.ortho) this.orthoControls?.update()
    else if (this.mode === 'orbit') this.orbit.update()
    else this.step(dt)
    const sz = this.renderer.getSize(new THREE.Vector2())
    this.studio.render(this.active, sz.x, sz.y)
  }

  resize() {
    const w = this.el.clientWidth || 800, h = this.el.clientHeight || 600
    this.renderer.setSize(w, h, false)
    this.renderer.domElement.style.width = '100%'; this.renderer.domElement.style.height = '100%'
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix()
    if (this.ortho) this.fitOrtho()
  }

  /** The building's own bounds in 3D (site trees, walls and cars left out), for framing elevations. */
  private buildingBox() {
    const box = new THREE.Box3(), b = this.building
    if (!this.model || !b) return box
    const siteIds = new Set(b.details.filter(d => SITE.includes(d.type)).map(d => d.id))
    for (const c of this.model.children) if (!siteIds.has(c.userData.detail)) box.expandByObject(c)
    return box
  }

  private hiddenSite: THREE.Object3D[] = []
  private leaveOrtho() {
    for (const o of this.hiddenSite) o.visible = true
    this.hiddenSite = []
    if (!this.ortho) return
    this.orthoControls?.dispose(); this.orthoControls = null; this.ortho = null
    this.orbit.enabled = this.mode === 'orbit'
    this.studio.setLight(this.studio.light, this.mode === 'walk')
  }
  private orthoBox = new THREE.Box3(); private orthoDir = new THREE.Vector3()
  private fitOrtho() {
    const o = this.ortho; if (!o) return
    const box = this.orthoBox, d = this.orthoDir
    const up = o.up.clone(), right = new THREE.Vector3().crossVectors(d.clone().negate(), up).normalize().negate()
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(i => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z))
    const c = box.getCenter(new THREE.Vector3())
    let w = 0, h = 0
    for (const p of corners) { const v = p.clone().sub(c); w = Math.max(w, Math.abs(v.dot(right))); h = Math.max(h, Math.abs(v.dot(up))) }
    const sz = this.renderer.getSize(new THREE.Vector2()), aspect = sz.x / Math.max(1, sz.y)
    w *= 1.12; h *= 1.12
    if (w / h > aspect) h = w / aspect; else w = h * aspect
    o.left = -w; o.right = w; o.top = h; o.bottom = -h; o.near = 0.1; o.far = 2000; o.updateProjectionMatrix()
  }

  /** Standard architectural views: elevations (true orthographic), two-point perspectives, aerial, bird's-eye and every room. */
  goView(id: string) {
    const b = this.building; if (!b || !this.model) return
    this.view = id
    const box = this.buildingBox(); if (box.isEmpty()) return
    const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3())
    const f = frontOf(b), front = new THREE.Vector3(f[0], 0, -f[1]), side = new THREE.Vector3(f[1], 0, f[0]) // side: the building's left as seen from the front
    if (id.startsWith('room-')) {
      const v = autoViews(b).find(x => x.id === id); if (!v) return
      this.leaveOrtho()
      const li = [...b.levels].sort((x, y) => x.elevation - y.elevation).findIndex(l => l.elevation <= v.pos[2] && v.pos[2] < l.elevation + l.height + 0.3)
      if (this.mode !== 'walk') { this.walkLevel = Math.max(0, li); this.setMode('walk') }
      this.walkPose(v.pos, v.target, Math.max(0, li))
      return
    }
    if (['front', 'rear', 'left', 'right', 'birds'].includes(id)) {
      if (this.mode === 'walk') this.setMode('orbit')
      this.leaveOrtho()
      const dir = id === 'front' ? front : id === 'rear' ? front.clone().negate() : id === 'left' ? side.clone() : id === 'right' ? side.clone().negate() : new THREE.Vector3(0, 1, 0)
      const o = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 2000)
      if (id === 'birds') o.up.set(0, 0, -1)
      o.position.copy(c).addScaledVector(dir, Math.max(size.x, size.y, size.z) * 2 + 20); o.lookAt(c)
      this.ortho = o; this.orthoBox = box.clone(); this.orthoDir = dir.clone()
      this.fitOrtho()
      this.orbit.enabled = false
      this.orthoControls = new OrbitControls(o, this.renderer.domElement); this.orthoControls.enableRotate = false; this.orthoControls.target.copy(c); this.orthoControls.screenSpacePanning = true
      this.scene.fog = null
      // Elevations show the building itself: the compound wall, trees and cars in front are hidden.
      if (id !== 'birds') {
        const siteIds = new Set(b.details.filter(d => SITE.includes(d.type)).map(d => d.id))
        this.hiddenSite = this.model.children.filter(ch => siteIds.has(ch.userData.detail))
        for (const o of this.hiddenSite) o.visible = false
      }
      return
    }
    if (this.mode === 'walk') this.setMode('orbit')
    this.leaveOrtho()
    const span = Math.max(size.x, size.z), H = size.y
    if (id === 'aerial') {
      const d = front.clone().multiplyScalar(0.75).add(side.clone().multiplyScalar(-0.65)).normalize()
      this.camera.fov = 40; this.camera.updateProjectionMatrix()
      this.orbit.target.copy(c)
      this.camera.position.copy(c).addScaledVector(d, span * 1.35 + 8).add(new THREE.Vector3(0, span * 0.95 + H, 0))
    } else {
      // Two-point perspective: the camera looks level, so verticals stay vertical, like an architectural photo.
      const s = id === 'persp-right' ? -1 : 1
      const d = front.clone().multiplyScalar(0.82).add(side.clone().multiplyScalar(0.58 * s)).normalize()
      const fov = 40; this.camera.fov = fov; this.camera.updateProjectionMatrix()
      const fitH = (H * 0.62) / Math.tan((fov / 2) * Math.PI / 180), fitW = (span * 0.62) / Math.tan((fov / 2) * Math.PI / 180) / Math.max(1, this.camera.aspect)
      const dist = Math.max(fitH, fitW) + span * 0.35
      const eye = Math.max(1.6, H * 0.42)
      this.orbit.target.set(c.x, eye, c.z)
      this.camera.position.set(c.x, eye, c.z).addScaledVector(d, dist)
    }
    this.camera.lookAt(this.orbit.target); this.orbit.update()
  }

  /** Stand in walk mode at a point (plan x, y, height) looking at another. */
  walkPose(pos: [number, number, number], target: [number, number, number], levelIndex = this.walkLevel) {
    this.walkLevel = levelIndex
    this.camera.position.set(pos[0], pos[2], -pos[1])
    this.yaw = Math.atan2(-(target[0] - pos[0]), (target[1] - pos[1]))
    this.pitch = Math.atan2(target[2] - pos[2], Math.hypot(target[0] - pos[0], target[1] - pos[1]))
    this.applyLook()
  }

  /** Current camera in plan coordinates, for making a render of exactly this view. */
  pose() {
    const c = this.camera.position
    const dir = new THREE.Vector3(); this.camera.getWorldDirection(dir)
    const t = this.mode === 'orbit' ? this.orbit.target.clone() : c.clone().addScaledVector(dir, 5)
    return { pos: [c.x, -c.z, c.y] as [number, number, number], target: [t.x, -t.z, t.y] as [number, number, number], fov: this.camera.fov, interior: this.mode === 'walk' }
  }

  snapshot(w?: number, h?: number): string {
    if (w && h) return this.studio.still(this.active, w, h)
    const sz = this.renderer.getSize(new THREE.Vector2())
    this.studio.render(this.active, sz.x, sz.y)
    return this.renderer.domElement.toDataURL('image/jpeg', 0.92)
  }

  dispose() {
    cancelAnimationFrame(this.raf); this.ro.disconnect(); this.unbind(); this.orbit.dispose()
    if (this.model) disposeTree(this.model)
    this.studio.dispose(); this.renderer.dispose(); this.renderer.domElement.remove()
  }
}

function disposeTree(o: THREE.Object3D) {
  o.traverse(c => { const m = c as THREE.Mesh; if (m.geometry) m.geometry.dispose() })
}

/** Doors on a level that the walker can pass through (used for hints). */
export function doorCount(b: Building) { return b.walls.reduce((n, w) => n + gaps(b, w).filter(g => g.o.type !== 'window').length, 0) }
