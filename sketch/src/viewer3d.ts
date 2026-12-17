// Interactive 3D view: orbit around the building or walk through it at eye height.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { finishMaterial, glowMaterials, worldUVs } from './finishes'
import type { Building, Pt } from './model'
import { buildingBounds, levelOf, wallDir } from './model'
import type { BuildOpts, WallSolid } from './build3d'
import { buildScene } from './build3d'
import { gaps, outsideSign } from './plan2d'

export type ViewMode = 'orbit' | 'walk'
export type LightMode = 'day' | 'golden' | 'night'

const sky = (top: string, mid: string, bot: string) => { const c = document.createElement('canvas'); c.width = 4; c.height = 512; const g = c.getContext('2d')!; const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, top); gr.addColorStop(0.62, mid); gr.addColorStop(1, bot); g.fillStyle = gr; g.fillRect(0, 0, 4, 512); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t }
const LIGHTS: Record<LightMode, { sky: [string, string, string]; fog: string; hemi: [string, string, number]; sun: [string, number, [number, number, number]]; env: number; exp: number; lamps: number; glow: number; glass: number }> = {
  day: { sky: ['#7fa7cf', '#c6d9e6', '#e8eee9'], fog: '#dce6ea', hemi: ['#e4eef7', '#b9a98a', 1.0], sun: ['#fff2df', 3.0, [-0.6, 0.85, 0.75]], env: 0.35, exp: 1.15, lamps: 0, glow: 0.15, glass: 0 },
  golden: { sky: ['#3d5a86', '#d9967a', '#f1c28f'], fog: '#e3b48f', hemi: ['#f2c9a8', '#8a7560', 0.75], sun: ['#ffa860', 2.4, [0.85, 0.28, 0.6]], env: 0.25, exp: 1.05, lamps: 0.55, glow: 1.4, glass: 0.35 },
  night: { sky: ['#060b18', '#13213d', '#273a5a'], fog: '#16233b', hemi: ['#5a72a6', '#16181d', 0.22], sun: ['#9fb4e0', 0.35, [-0.4, 0.7, 0.3]], env: 0.06, exp: 1.25, lamps: 1, glow: 3.2, glass: 0.75 },
}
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
  private hemi: THREE.HemisphereLight
  private lamps: THREE.PointLight[] = []
  light: LightMode = 'day'
  private span = 20
  private centre = new THREE.Vector3()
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
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    this.hemi = new THREE.HemisphereLight('#e4eef7', '#b9a98a', 1.0)
    this.scene.add(this.hemi)
    this.ambient = new THREE.AmbientLight('#fff8ee', 0.15)
    this.scene.add(this.ambient)
    this.sun = new THREE.DirectionalLight('#fff4e2', 2.6)
    this.sun.castShadow = true
    const small = Math.min(window.innerWidth, window.innerHeight) < 700
    this.sun.shadow.mapSize.set(small ? 2048 : 4096, small ? 2048 : 4096)
    this.sun.shadow.bias = -0.0006
    this.sun.shadow.normalBias = 0.04
    this.scene.add(this.sun, this.sun.target)
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(400, 64), finishMaterial('grass', '#8a9a62'))
    this.ground.rotation.x = -Math.PI / 2; this.ground.position.y = -0.005; this.ground.receiveShadow = true; this.ground.name = 'Ground'
    this.scene.add(this.ground)
    worldUVs(this.ground)
    this.setLight('day')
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
    const gm = this.ground.material as THREE.MeshStandardMaterial
    if (gm.color.getHexString() !== b.materials.ground.slice(1)) { this.ground.material = finishMaterial(b.finishes.ground ?? 'grass', b.materials.ground); worldUVs(this.ground) }
    // Fit the sun's shadow to everything that was built, site details included.
    const box3 = new THREE.Box3().setFromObject(root)
    if (!box3.isEmpty()) { box3.getCenter(this.centre); this.span = Math.max(8, box3.max.x - box3.min.x, box3.max.z - box3.min.z) * 0.62 }
    // Night lamps from the light details.
    for (const l of this.lamps) this.scene.remove(l)
    this.lamps = ((root.userData.lights ?? []) as { p: THREE.Vector3; kind: string }[]).slice(0, 24).map(l => {
      const pl = new THREE.PointLight('#ffc27a', 0, l.kind === 'pole' ? 9 : 5, 1.6); pl.position.copy(l.p).add(new THREE.Vector3(0, l.kind === 'bollard' ? 0.1 : -0.15, 0)); pl.userData.base = l.kind === 'strip' ? 4 : l.kind === 'down' ? 7 : 6; this.scene.add(pl); return pl
    })
    this.setLight(this.light)
    if (first || !opts.keepCamera) this.frame()
  }

  /** Day, golden hour or night: sky, sun, reflections, window glow and lamps. */
  setLight(m: LightMode) {
    this.light = m
    const L = LIGHTS[m]
    const bg = this.scene.background as THREE.Texture | null; bg?.dispose?.()
    this.scene.background = sky(...L.sky)
    this.scene.fog = new THREE.Fog(L.fog, Math.max(60, this.span * 5), Math.max(220, this.span * 14))
    this.hemi.color.set(L.hemi[0]); this.hemi.groundColor.set(L.hemi[1]); this.hemi.intensity = L.hemi[2]
    this.sun.color.set(L.sun[0]); this.sun.intensity = L.sun[1]
    const c = this.centre, sp = this.span, dir = L.sun[2]
    this.sun.position.set(c.x + dir[0] * sp * 3, dir[1] * sp * 3, c.z + dir[2] * sp * 3)
    this.sun.target.position.set(c.x, 0, c.z)
    const sh = this.sun.shadow.camera as THREE.OrthographicCamera
    sh.left = sh.bottom = -sp * 1.15; sh.right = sh.top = sp * 1.15; sh.near = 0.5; sh.far = sp * 8; sh.updateProjectionMatrix()
    ;(this.scene as unknown as { environmentIntensity: number }).environmentIntensity = L.env
    this.renderer.toneMappingExposure = L.exp
    for (const l of this.lamps) l.intensity = (l.userData.base ?? 6) * L.lamps
    for (const mm of glowMaterials()) mm.emissiveIntensity = mm.userData.glow === 'glass' ? L.glass : L.glow
    this.ambient.intensity = this.mode === 'walk' ? (m === 'night' ? 0.5 : 1.1) : 0.12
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
