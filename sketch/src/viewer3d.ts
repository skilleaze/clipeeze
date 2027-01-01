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
import type { StairPlan } from './stairs'
import { stairPlan, stairVoids } from './stairs'
import type { Sel, SelKind } from './edit'
import { pointInPolygon } from './model'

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

  // ---- Editing and interaction ----
  /** When on, a click picks an object; drag a picked object to move it (orbit view). */
  editing = false
  selected: Sel | null = null
  onSelect?: (s: Sel | null) => void
  /** A finished drag: move the selection by dx, dy metres on the plan. */
  onMoveSel?: (s: Sel, dx: number, dy: number) => void
  onLevel?: (name: string) => void
  private helper: THREE.BoxHelper | null = null
  private ray = new THREE.Raycaster()
  private press: { x: number; y: number; t: number } | null = null
  private moving: { obj: THREE.Object3D; plane: THREE.Plane; start: THREE.Vector3; base: THREE.Vector3; along?: THREE.Vector3; moved: boolean } | null = null
  /** Doors the user shut and curtains drawn open (kept while the model is rebuilt). */
  shutDoors = new Set<string>()
  openCurtains = new Set<string>()
  /** Sliding doors and gates the user has opened (they start closed). */
  openSlides = new Set<string>()
  private anims: { tick: (k: number) => void; t: number; dur: number }[] = [] // t: start time (ms)
  // Walking on floors and stairs
  private stairs: StairPlan[] = []
  private voids = new Map<string, Pt[][]>()
  private foot = 0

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
    this.stairs = b.details.filter(d => d.type === 'stair').map(d => stairPlan(b, d)).filter((x): x is StairPlan => !!x)
    this.voids = new Map(b.levels.map(l => [l.id, stairVoids(b, l.id)]))
    this.applyStates(true)
    if (this.selected) this.select(this.findObj(this.selected) ? this.selected : null, false)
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
    this.foot = lv.elevation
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
    const down = (e: PointerEvent) => {
      this.press = { x: e.clientX, y: e.clientY, t: performance.now() }
      // Grab the picked object to move it (orbit view, edit mode, left button).
      if (this.editing && this.selected && this.mode === 'orbit' && !this.ortho && e.button === 0) {
        const hit = this.pick(e), obj = this.findObj(this.selected)
        if (hit && obj && sameSel(hit.sel, this.selected)) {
          const floor = hit.floor, plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -floor)
          const start = this.planePoint(e, plane)
          if (start) {
            this.moving = { obj, plane, start, base: obj.position.clone(), moved: false, along: hit.along }
            this.orbit.enabled = false; c.setPointerCapture(e.pointerId); e.stopPropagation()
            return
          }
        }
      }
      if (this.mode !== 'walk') return
      this.drag = { x: e.clientX, y: e.clientY }; c.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (this.moving) {
        const m = this.moving, p = this.planePoint(e, m.plane); if (!p) return
        const dlt = p.sub(m.start); dlt.y = 0
        if (m.along) dlt.copy(m.along).multiplyScalar(dlt.dot(m.along))
        if (dlt.length() > 0.02) m.moved = true
        m.obj.position.copy(m.base).add(dlt); this.helper?.update()
        return
      }
      if (this.mode !== 'walk' || !this.drag) return
      this.yaw -= (e.clientX - this.drag.x) * 0.004; this.pitch -= (e.clientY - this.drag.y) * 0.004
      this.pitch = Math.max(-1.3, Math.min(1.3, this.pitch)); this.drag = { x: e.clientX, y: e.clientY }; this.applyLook()
    }
    const up = (e: PointerEvent) => {
      this.drag = null
      if (this.moving) {
        const m = this.moving; this.moving = null; this.orbit.enabled = this.mode === 'orbit' && !this.ortho
        const dlt = m.obj.position.clone().sub(m.base)
        if (m.moved && this.selected) { this.onMoveSel?.(this.selected, Math.round(dlt.x * 1000) / 1000, Math.round(-dlt.z * 1000) / 1000); this.press = null; return }
        m.obj.position.copy(m.base)
      }
      // A click (not a drag): pick in edit mode, otherwise open or shut a door or curtain.
      const pr = this.press; this.press = null
      if (!pr || e.type !== 'pointerup' || Math.hypot(e.clientX - pr.x, e.clientY - pr.y) > 6 || performance.now() - pr.t > 600) return
      const hit = this.pick(e)
      if (this.editing) { this.select(hit?.sel ?? null); return }
      if (hit?.door) this.toggleDoor(hit.door)
      else if (hit?.curtain) this.toggleCurtain(hit.curtain)
    }
    c.addEventListener('pointerdown', down, { capture: true }); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up)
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
    const tryMove = (nx: number, nz: number) => { if (!this.hits([nx, -nz]) && this.support([nx, -nz]) != null) { p.x = nx; p.z = nz; return true } return false }
    if (!tryMove(p.x + dx, p.z + dz)) { tryMove(p.x + dx, p.z) || tryMove(p.x, p.z + dz) }
  }

  /** Height of what is under the walker's feet at q: a stair tread, a landing or a floor (not a stair hole),
   * the highest one within a step's reach. Null: nothing reachable (a wall-to-wall drop is still allowed). */
  private support(q: Pt): number | null {
    const b = this.building; if (!b) return 0
    const reach = this.foot + 0.45
    let best = -Infinity
    for (const sp of this.stairs) {
      const base = levelOf(b, sp.bottom).elevation + sp.z0
      for (const f of sp.flights) {
        const rx = q[0] - f.from[0], ry = q[1] - f.from[1], along = rx * f.dir[0] + ry * f.dir[1], across = -rx * f.dir[1] + ry * f.dir[0]
        if (Math.abs(across) > f.width / 2 || along < -0.02 || along > f.treads * sp.tread + (sp.reaches ? 0.02 : 0.15)) continue // a flight to a landing may stop a hand's width short of it
        const k = Math.max(1, Math.min(f.treads, Math.floor(along / sp.tread) + 1))
        const h = base + (f.firstRiser + k - 1) * sp.riser
        if (h <= reach && h > best) best = h
      }
      if (sp.landing && pointInPolygon(q, sp.landing)) { const h = base + sp.landingRisers * sp.riser; if (h <= reach && h > best) best = h }
    }
    // Landings and platforms drawn as slabs carry the walker too.
    for (const d of b.details) {
      if (d.type !== 'slab' || !d.polygon) continue
      const h = levelOf(b, d.level).elevation + (d.z ?? 0)
      if (h <= reach && h > best && pointInPolygon(q, d.polygon)) best = h
    }
    const sorted = [...b.levels].sort((x, y) => x.elevation - y.elevation)
    for (const [i, lv] of sorted.entries()) {
      if (lv.elevation > reach || lv.elevation <= best) continue
      if (i > 0) { const bb = buildingBounds(b, lv.id); if (!(q[0] >= bb.minX - 0.05 && q[0] <= bb.maxX + 0.05 && q[1] >= bb.minY - 0.05 && q[1] <= bb.maxY + 0.05)) continue }
      if ((this.voids.get(lv.id) ?? []).some(v => pointInPolygon(q, v))) continue
      best = lv.elevation
    }
    return best === -Infinity ? null : best
  }

  /** Index of the floor the walker is on, from the height of their feet. */
  private levelAt(foot: number) {
    const b = this.building; if (!b) return 0
    let li = 0
    b.levels.forEach((l, i) => { if (l.elevation <= foot + 0.25 && l.elevation >= (b.levels[li]?.elevation ?? -1e9)) li = i })
    return li
  }

  /** Go to the floor above (+1) or below (−1): to the top or foot of the stair when there is one. */
  changeFloor(dir: 1 | -1) {
    const b = this.building; if (!b || this.mode !== 'walk') return
    const sorted = [...b.levels].sort((x, y) => x.elevation - y.elevation)
    const cur = sorted.findIndex(l => l.id === b.levels[this.walkLevel]?.id)
    const target = sorted[cur + dir]; if (!target) return
    const sp = dir > 0 ? this.stairs.find(x => x.bottom === sorted[cur].id && x.top === target.id && x.reaches) : this.stairs.find(x => x.bottom === target.id && x.top === sorted[cur].id && x.z0 < 0.3)
    let q: Pt = [this.camera.position.x, -this.camera.position.z], look: Pt | null = null
    if (sp) {
      if (dir > 0) { const f = sp.flights[sp.flights.length - 1], end: Pt = [f.from[0] + f.dir[0] * (f.treads * sp.tread + 0.6), f.from[1] + f.dir[1] * (f.treads * sp.tread + 0.6)]; q = end; look = [end[0] + f.dir[0], end[1] + f.dir[1]] }
      else { const f = sp.flights[0]; q = [f.from[0] - f.dir[0] * 0.8, f.from[1] - f.dir[1] * 0.8]; look = [q[0] - f.dir[0], q[1] - f.dir[1]] }
    }
    this.foot = target.elevation
    this.walkLevel = b.levels.findIndex(l => l.id === target.id)
    this.camera.position.set(q[0], target.elevation + EYE, -q[1])
    if (look) { this.yaw = Math.atan2(-(look[0] - q[0]), (look[1] - q[1])); this.pitch = -0.05; this.applyLook() }
    this.onLevel?.(target.name)
  }
  floorName() { return this.building?.levels[this.walkLevel]?.name ?? '' }

  // ---- Picking ----
  private ndc(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect()
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
  }
  private planePoint(e: PointerEvent, plane: THREE.Plane) {
    this.ray.setFromCamera(this.ndc(e), this.active)
    return this.ray.ray.intersectPlane(plane, new THREE.Vector3())
  }
  /** What is under the pointer: the object to edit, or a door leaf or curtain to use. */
  private pick(e: PointerEvent): { sel: Sel | null; floor: number; door?: string; curtain?: string; along?: THREE.Vector3 } | null {
    if (!this.model || !this.building) return null
    this.ray.setFromCamera(this.ndc(e), this.active)
    const hits = this.ray.intersectObject(this.model, true)
    for (const h of hits) {
      if (!h.object.visible) continue
      let o: THREE.Object3D | null = h.object, door: string | undefined, curtain: string | undefined
      while (o && o !== this.model) {
        const u = o.userData
        if (u.door && !door) door = u.door.id
        if (u.curtain) curtain = u.curtain
        const kind: SelKind | null = u.furniture ? 'furniture' : u.detail ? 'detail' : u.opening ? 'opening' : u.wall ? 'wall' : null
        if (kind) {
          const id = u[kind] as string, sel: Sel = { kind, id }
          let along: THREE.Vector3 | undefined
          if (kind === 'opening') { const op = this.building.openings.find(x => x.id === id), w = op && this.building.walls.find(x => x.id === op.wall); if (w) { const d = wallDir(w); along = new THREE.Vector3(d[0], 0, -d[1]) } }
          return { sel, floor: h.point.y > 0 ? Math.min(h.point.y, this.floorUnder(sel)) : 0, door, curtain, along }
        }
        o = o.parent
      }
    }
    return null
  }
  private floorUnder(s: Sel) {
    const b = this.building!; const lv = s.kind === 'furniture' ? b.furniture.find(x => x.id === s.id)?.level : s.kind === 'detail' ? b.details.find(x => x.id === s.id)?.level : s.kind === 'wall' ? b.walls.find(x => x.id === s.id)?.level : b.walls.find(w => w.id === b.openings.find(o => o.id === s.id)?.wall)?.level
    return lv ? levelOf(b, lv).elevation : 0
  }
  private findObj(s: Sel): THREE.Object3D | null {
    let found: THREE.Object3D | null = null
    this.model?.traverse(o => { if (!found && o.userData[s.kind] === s.id) found = o })
    return found
  }
  select(s: Sel | null, notify = true) {
    if (this.helper) { this.scene.remove(this.helper); this.helper.dispose(); this.helper = null }
    this.selected = s
    const obj = s && this.findObj(s)
    if (obj) { this.helper = new THREE.BoxHelper(obj, 0x2f7df6); (this.helper.material as THREE.LineBasicMaterial).depthTest = false; this.helper.renderOrder = 999; this.scene.add(this.helper) }
    if (notify) this.onSelect?.(obj ? s : null)
  }
  setEditing(on: boolean) { this.editing = on; if (!on) this.select(null) }

  // ---- Doors and curtains ----
  toggleDoor(id: string) {
    let slides = false
    this.model?.traverse(o => { if (o.userData.door?.id === id && o.userData.door.slide) slides = true })
    const set = slides ? this.openSlides : this.shutDoors
    if (set.has(id)) set.delete(id); else set.add(id)
    this.applyStates(false)
  }
  toggleCurtain(id: string) { if (this.openCurtains.has(id)) this.openCurtains.delete(id); else this.openCurtains.add(id); this.applyStates(false) }
  /** Swing door leaves and slide curtains to their current state (animated, or at once after a rebuild). */
  private applyStates(now: boolean) {
    if (!this.model || !this.building) return
    const b = this.building
    this.model.traverse(o => {
      const d = o.userData.door as { id: string; shut?: THREE.Quaternion; slide?: THREE.Vector3 } | undefined
      if (d?.slide) {
        const want = this.openSlides.has(d.id) ? d.slide : new THREE.Vector3()
        if (now) o.position.copy(want)
        else { const from = o.position.clone(); this.anims.push({ t: performance.now(), dur: Math.min(3, 0.7 + d.slide.length() * 0.35), tick: k => o.position.lerpVectors(from, want, k) }) }
      } else if (d?.shut) {
        const want = this.shutDoors.has(d.id) ? d.shut : new THREE.Quaternion()
        if (now) o.quaternion.copy(want)
        else { const from = o.quaternion.clone(); this.anims.push({ t: performance.now(), dur: 0.6, tick: k => o.quaternion.slerpQuaternions(from, want, k) }) }
      }
      const cid = o.userData.curtain as string | undefined
      if (cid && o.userData.furniture === cid) {
        const f = b.furniture.find(x => x.id === cid); if (!f) return
        const a = (f.rotation || 0) * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a), hw = f.w / 2, open = this.openCurtains.has(cid)
        for (const ch of o.children) {
          const home = (ch.userData.home ??= ch.position.clone()) as THREE.Vector3
          // Plan position along the curtain rail, then gathered towards the nearer end when open.
          const u = (home.x - f.x) * ux + (-home.z - f.y) * uy
          const nu = open ? Math.sign(u || 1) * (hw * 0.82 + Math.abs(u) * 0.18) : u
          const want = home.clone().add(new THREE.Vector3((nu - u) * ux, 0, -(nu - u) * uy))
          if (now) ch.position.copy(want)
          else { const from = ch.position.clone(); this.anims.push({ t: performance.now(), dur: 0.7, tick: k => ch.position.lerpVectors(from, want, k) }) }
        }
      }
    })
  }

  private hits(q: Pt) {
    const b = this.building; if (!b) return false
    const lvId = b.levels[this.walkLevel]?.id ?? b.levels[0].id
    const floor = levelOf(b, lvId).elevation
    for (const s of this.solids) {
      if (s.top != null && floor + s.top < this.foot + 0.05) continue // a low wall under the landing the walker stands on
      if (s.level !== lvId || (s.door && (s.slide ? this.openSlides.has(s.door) : !this.shutDoors.has(s.door)))) continue
      // Distance to the wall's real rectangle, so the walker fits through narrow doors too.
      const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], L = Math.hypot(dx, dy) || 1, rx = q[0] - s.a[0], ry = q[1] - s.a[1]
      const along = (rx * dx + ry * dy) / L, across = Math.abs(ry * dx - rx * dy) / L
      if (Math.hypot(Math.max(0, -along, along - L), Math.max(0, across - s.t / 2)) < RADIUS) return true
    }
    return false
  }

  setWalkLevel(i: number) {
    const b = this.building; if (!b) return
    this.walkLevel = Math.max(0, Math.min(b.levels.length - 1, i))
    const lv = b.levels[this.walkLevel]
    this.foot = lv.elevation
    this.camera.position.y = lv.elevation + EYE
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000); this.last = now
    if (this.ortho) this.orthoControls?.update()
    else if (this.mode === 'orbit') this.orbit.update()
    else { this.step(dt); this.settle(dt) }
    for (const a of this.anims) { const k = Math.min(1, (now - a.t) / 1000 / a.dur); a.tick(k * k * (3 - 2 * k)) }
    this.anims = this.anims.filter(a => (now - a.t) / 1000 < a.dur)
    const sz = this.renderer.getSize(new THREE.Vector2())
    this.studio.render(this.active, sz.x, sz.y)
  }

  /** Feet follow the treads and floors under them; the floor shown changes as the walker climbs. */
  private settle(dt: number) {
    const b = this.building; if (!b) return
    const p = this.camera.position, h = this.support([p.x, -p.z])
    if (h != null) this.foot += (h - this.foot) * Math.min(1, dt * (h < this.foot ? 9 : 14))
    p.y = this.foot + EYE
    const li = this.levelAt(this.foot)
    if (li !== this.walkLevel) { this.walkLevel = li; this.onLevel?.(b.levels[li]?.name ?? '') }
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
    this.foot = this.building ? levelOf(this.building, [...this.building.levels].sort((x, y) => x.elevation - y.elevation)[levelIndex]?.id ?? this.building.levels[0].id).elevation : 0
    this.walkLevel = this.building ? Math.max(0, this.building.levels.findIndex(l => Math.abs(l.elevation - this.foot) < 0.01)) : levelIndex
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

const sameSel = (a: Sel | null, b: Sel | null) => !!a && !!b && a.kind === b.kind && a.id === b.id

function disposeTree(o: THREE.Object3D) {
  o.traverse(c => { const m = c as THREE.Mesh; if (m.geometry) m.geometry.dispose() })
}

/** Doors on a level that the walker can pass through (used for hints). */
export function doorCount(b: Building) { return b.walls.reduce((n, w) => n + gaps(b, w).filter(g => g.o.type !== 'window').length, 0) }
