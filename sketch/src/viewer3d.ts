// Interactive 3D view: orbit around the building or walk through it at eye height.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Building, Pt } from './model'
import { buildingBounds, levelOf, wallDir } from './model'
import type { BuildOpts, WallSolid } from './build3d'
import { buildScene } from './build3d'
import { gaps, outsideSign } from './plan2d'

export type ViewMode = 'orbit' | 'walk'
const EYE = 1.6, RADIUS = 0.25, SPEED = 2.2

export class Viewer {
  renderer: THREE.WebGLRenderer
  scene = new THREE.Scene()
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
  private sun: THREE.DirectionalLight
  private ambient: THREE.AmbientLight
  private ground: THREE.Mesh
  onModeChange?: (m: ViewMode) => void
  touchMove = { f: 0, r: 0 }

  el: HTMLElement
  constructor(el: HTMLElement) {
    this.el = el
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    el.appendChild(this.renderer.domElement)
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.style.touchAction = 'none'
    this.scene.background = new THREE.Color('#dfe8ef')
    this.scene.fog = new THREE.Fog('#dfe8ef', 80, 260)
    this.scene.add(new THREE.HemisphereLight('#f4f7fb', '#8b8b7a', 1.6))
    this.ambient = new THREE.AmbientLight('#fff8ee', 0.15)
    this.scene.add(this.ambient)
    this.sun = new THREE.DirectionalLight('#fff4e2', 2.6)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.02
    this.scene.add(this.sun, this.sun.target)
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(400, 64), new THREE.MeshStandardMaterial({ color: '#8fae6b', roughness: 1 }))
    this.ground.rotation.x = -Math.PI / 2; this.ground.position.y = -0.36; this.ground.receiveShadow = true; this.ground.name = 'Ground'
    this.scene.add(this.ground)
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
    this.scene.add(root)
    ;(this.ground.material as THREE.MeshStandardMaterial).color.set(b.materials.ground)
    const bb = buildingBounds(b)
    const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2, size = Math.max(8, bb.maxX - bb.minX, bb.maxY - bb.minY)
    const sh = this.sun.shadow.camera as THREE.OrthographicCamera
    sh.left = sh.bottom = -size; sh.right = sh.top = size; sh.near = 1; sh.far = size * 6; sh.updateProjectionMatrix()
    this.sun.position.set(cx + size * 0.9, size * 1.6, -cy + size * 1.2)
    this.sun.target.position.set(cx, 0, -cy)
    if (first || !opts.keepCamera) this.frame()
  }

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
    if (m === this.mode) return
    this.mode = m
    this.orbit.enabled = m === 'orbit'
    this.ambient.intensity = m === 'walk' ? 1.1 : 0.15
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
    if (this.mode === 'orbit') this.orbit.update()
    else this.step(dt)
    this.renderer.render(this.scene, this.camera)
  }

  resize() {
    const w = this.el.clientWidth || 800, h = this.el.clientHeight || 600
    this.renderer.setSize(w, h, false)
    this.renderer.domElement.style.width = '100%'; this.renderer.domElement.style.height = '100%'
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix()
  }

  /** Current camera in plan coordinates, for making a render of exactly this view. */
  pose() {
    const c = this.camera.position
    const dir = new THREE.Vector3(); this.camera.getWorldDirection(dir)
    const t = this.mode === 'orbit' ? this.orbit.target.clone() : c.clone().addScaledVector(dir, 5)
    return { pos: [c.x, -c.z, c.y] as [number, number, number], target: [t.x, -t.z, t.y] as [number, number, number], fov: this.camera.fov, interior: this.mode === 'walk' }
  }

  snapshot(): string {
    this.renderer.render(this.scene, this.camera)
    return this.renderer.domElement.toDataURL('image/jpeg', 0.92)
  }

  dispose() {
    cancelAnimationFrame(this.raf); this.ro.disconnect(); this.unbind(); this.orbit.dispose()
    if (this.model) disposeTree(this.model)
    this.renderer.dispose(); this.renderer.domElement.remove()
  }
}

function disposeTree(o: THREE.Object3D) {
  o.traverse(c => { const m = c as THREE.Mesh; if (m.geometry) m.geometry.dispose() })
}

/** Doors on a level that the walker can pass through (used for hints). */
export function doorCount(b: Building) { return b.walls.reduce((n, w) => n + gaps(b, w).filter(g => g.o.type !== 'window').length, 0) }
