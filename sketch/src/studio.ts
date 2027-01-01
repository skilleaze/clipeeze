// The lighting studio shared by the 3D view, image downloads and the AI render captures:
// sky, image-based light from that sky, sun with fitted shadows, lamps, and a post-process chain
// (ambient occlusion, bloom for lights, SMAA anti-aliasing, tone mapping).
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import type { Building } from './model'
import { finishMaterial, glowMaterials, worldUVs } from './finishes'

export type LightMode = 'day' | 'golden' | 'night'
interface Look { sky: [string, string, string]; ground: string; fog: string; hemi: [string, string, number]; sun: [string, number, [number, number, number]]; sunDisc: number; env: number; exp: number; lamps: number; glow: number; glass: number; bloom: number }
export const LOOKS: Record<LightMode, Look> = {
  day: { sky: ['#6f9fd0', '#bfd6e8', '#e6eef0'], ground: '#8e8a7a', fog: '#dbe5ea', hemi: ['#e4eef7', '#b9a98a', 0.45], sun: ['#fff2df', 3.2, [-0.62, 0.6, 0.78]], sunDisc: 9, env: 0.9, exp: 1.0, lamps: 0, glow: 0.15, glass: 0, bloom: 0 },
  golden: { sky: ['#35527f', '#d68f72', '#f3c48d'], ground: '#6e5a48', fog: '#e2b28d', hemi: ['#f2c9a8', '#8a7560', 0.35], sun: ['#ffa35a', 2.6, [0.85, 0.26, 0.6]], sunDisc: 7, env: 0.75, exp: 1.0, lamps: 0.55, glow: 1.4, glass: 0.35, bloom: 0.35 },
  night: { sky: ['#050a16', '#111e38', '#24375a'], ground: '#0d1018', fog: '#15223a', hemi: ['#5a72a6', '#16181d', 0.12], sun: ['#9fb4e0', 0.3, [-0.4, 0.7, 0.3]], sunDisc: 0.6, env: 0.35, exp: 1.15, lamps: 1, glow: 3.2, glass: 0.75, bloom: 0.6 },
}

const gradient = (top: string, mid: string, bot: string) => { const c = document.createElement('canvas'); c.width = 4; c.height = 512; const g = c.getContext('2d')!; const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, top); gr.addColorStop(0.62, mid); gr.addColorStop(1, bot); g.fillStyle = gr; g.fillRect(0, 0, 4, 512); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t }

/** Sky dome with a bright sun, turned into image-based lighting (soft, sky-coloured fill and reflections). */
function skyEnvironment(renderer: THREE.WebGLRenderer, L: Look) {
  const scene = new THREE.Scene()
  const top = new THREE.Color(L.sky[0]), hor = new THREE.Color(L.sky[2]), gnd = new THREE.Color(L.ground)
  const dome = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { top: { value: top }, hor: { value: hor }, gnd: { value: gnd } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 hor; uniform vec3 gnd; varying vec3 vDir; void main(){ float y = vDir.y; vec3 c = y > 0.0 ? mix(hor, top, pow(y, 0.55)) : mix(hor, gnd, pow(-y, 0.35)); gl_FragColor = vec4(c, 1.0); }',
  }))
  scene.add(dome)
  const d = new THREE.Vector3(...L.sun[2]).normalize()
  const sun = new THREE.Mesh(new THREE.SphereGeometry(5, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(L.sun[0]).multiplyScalar(L.sunDisc) }))
  sun.position.copy(d.multiplyScalar(80)); scene.add(sun)
  const pmrem = new THREE.PMREMGenerator(renderer)
  const tex = pmrem.fromScene(scene, 0.02).texture
  pmrem.dispose(); dome.geometry.dispose(); (dome.material as THREE.Material).dispose(); sun.geometry.dispose()
  return tex
}

export class Studio {
  scene = new THREE.Scene()
  sun: THREE.DirectionalLight
  hemi: THREE.HemisphereLight
  ambient: THREE.AmbientLight
  ground: THREE.Mesh
  lamps: THREE.PointLight[] = []
  light: LightMode = 'day'
  walk = false
  span = 20
  centre = new THREE.Vector3()
  private envs = new Map<LightMode, THREE.Texture>()
  private composers = new Map<THREE.Camera, { c: EffectComposer; ao: GTAOPass; bloom: UnrealBloomPass; w: number; h: number }>()
  quality: boolean

  renderer: THREE.WebGLRenderer
  constructor(renderer: THREE.WebGLRenderer, opts: { shadow?: number; quality?: boolean } = {}) {
    this.renderer = renderer
    this.quality = opts.quality ?? true
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.hemi = new THREE.HemisphereLight('#e4eef7', '#b9a98a', 0.45); this.scene.add(this.hemi)
    this.ambient = new THREE.AmbientLight('#fff8ee', 0.05); this.scene.add(this.ambient)
    this.sun = new THREE.DirectionalLight('#fff4e2', 3)
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(opts.shadow ?? 4096, opts.shadow ?? 4096)
    this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.035; this.sun.shadow.radius = 2
    this.scene.add(this.sun, this.sun.target)
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(400, 64), finishMaterial('grass', '#8a9a62'))
    this.ground.rotation.x = -Math.PI / 2; this.ground.position.y = -0.005; this.ground.receiveShadow = true; this.ground.name = 'Ground'
    this.scene.add(this.ground); worldUVs(this.ground)
  }

  /** Put a built model on the stage: ground finish, shadow fit, lamps. */
  place(root: THREE.Group, b: Building) {
    this.scene.add(root)
    const want = `${b.finishes.ground ?? 'grass'}|${b.materials.ground}`
    if (this.ground.userData.key !== want) { this.ground.material = finishMaterial(b.finishes.ground ?? 'grass', b.materials.ground); this.ground.userData.key = want; worldUVs(this.ground) }
    const box3 = new THREE.Box3().setFromObject(root)
    if (!box3.isEmpty()) { box3.getCenter(this.centre); this.span = Math.max(8, box3.max.x - box3.min.x, box3.max.z - box3.min.z) * 0.62 }
    for (const l of this.lamps) this.scene.remove(l)
    const list = (root.userData.lights ?? []) as { p: THREE.Vector3; kind: string }[]
    // Outdoor lights first, then a share of the interior ones, at most 28 for speed.
    const INSIDE = ['down', 'lamp', 'pendant', 'chandelier', 'cove', 'fire']
    const sorted = [...list.filter(l => !INSIDE.includes(l.kind)), ...list.filter(l => ['pendant', 'chandelier', 'lamp', 'fire'].includes(l.kind)), ...list.filter(l => l.kind === 'cove'), ...list.filter(l => l.kind === 'down')]
    this.lamps = sorted.slice(0, 28).map(l => {
      const pl = new THREE.PointLight(l.kind === 'fire' ? '#ff9b4a' : '#ffc685', 0, l.kind === 'pole' ? 9 : l.kind === 'chandelier' ? 7 : 5, 1.7)
      pl.position.copy(l.p).add(new THREE.Vector3(0, l.kind === 'bollard' ? 0.1 : -0.12, 0))
      pl.userData.base = l.kind === 'strip' ? 4 : l.kind === 'cove' ? 3 : l.kind === 'down' ? 5 : l.kind === 'chandelier' ? 9 : l.kind === 'pendant' ? 6 : 5
      pl.userData.inside = INSIDE.includes(l.kind)
      this.scene.add(pl); return pl
    })
    this.setLight(this.light, this.walk)
  }

  /** Day, golden hour or night: sky, sky lighting, sun, lamps, window glow. Inside (walk) the ceiling lamps carry more of the light. */
  setLight(m: LightMode, walk = this.walk) {
    this.light = m; this.walk = walk
    const L = LOOKS[m]
    let env = this.envs.get(m); if (!env) { env = skyEnvironment(this.renderer, L); this.envs.set(m, env) }
    this.scene.environment = env
    const bg = this.scene.background as THREE.Texture | null; bg?.dispose?.()
    this.scene.background = gradient(...L.sky)
    this.scene.fog = new THREE.Fog(L.fog, Math.max(60, this.span * 5), Math.max(220, this.span * 14))
    this.hemi.color.set(L.hemi[0]); this.hemi.groundColor.set(L.hemi[1]); this.hemi.intensity = L.hemi[2]
    this.sun.color.set(L.sun[0]); this.sun.intensity = L.sun[1]
    const c = this.centre, sp = this.span, dir = L.sun[2]
    this.sun.position.set(c.x + dir[0] * sp * 3, dir[1] * sp * 3, c.z + dir[2] * sp * 3); this.sun.target.position.set(c.x, 0, c.z)
    const sh = this.sun.shadow.camera as THREE.OrthographicCamera
    sh.left = sh.bottom = -sp * 1.15; sh.right = sh.top = sp * 1.15; sh.near = 0.5; sh.far = sp * 8; sh.updateProjectionMatrix()
    ;(this.scene as unknown as { environmentIntensity: number }).environmentIntensity = walk ? Math.max(0.55, L.env * (m === 'night' ? 0.6 : 1)) : L.env
    this.renderer.toneMappingExposure = walk && m !== 'night' ? L.exp * 1.12 : L.exp
    const lampScale = walk ? (m === 'day' ? 0.25 : 1) : L.lamps
    for (const l of this.lamps) l.intensity = (l.userData.base ?? 5) * (l.userData.inside ? lampScale : L.lamps)
    for (const mm of glowMaterials()) mm.emissiveIntensity = mm.userData.glow === 'glass' ? (walk ? 0 : L.glass * (mm.userData.clear ?? 1)) : walk && m === 'day' ? 0.6 : L.glow
    this.ambient.intensity = walk ? (m === 'night' ? 0.18 : 0.35) : 0.04
    for (const x of this.composers.values()) x.bloom.strength = L.bloom
  }

  /** Renders a camera through the post-process chain (or directly when quality is off). */
  render(camera: THREE.Camera, w: number, h: number) {
    if (!this.quality) { this.renderer.render(this.scene, camera); return }
    let x = this.composers.get(camera)
    if (!x || x.w !== w || x.h !== h) {
      x?.c.dispose()
      const c = new EffectComposer(this.renderer); c.setPixelRatio(this.renderer.getPixelRatio()); c.setSize(w, h)
      c.addPass(new RenderPass(this.scene, camera))
      const ao = new GTAOPass(this.scene, camera, w, h); ao.blendIntensity = 0.85
      ao.updateGtaoMaterial({ radius: 0.45, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 16 })
      c.addPass(ao)
      const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), LOOKS[this.light].bloom, 0.45, 0.88); c.addPass(bloom)
      c.addPass(new SMAAPass())
      c.addPass(new OutputPass())
      x = { c, ao, bloom, w, h }; this.composers.set(camera, x)
    }
    x.bloom.enabled = x.bloom.strength > 0
    x.c.render()
  }

  /** A still at any size, e.g. 3840 × 2160, from the given camera. Returns a data URL. */
  still(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, w: number, h: number, type: 'image/png' | 'image/jpeg' = 'image/jpeg') {
    const r = this.renderer, size = r.getSize(new THREE.Vector2()), pr = r.getPixelRatio()
    const persp = camera as THREE.PerspectiveCamera, oldAspect = persp.isPerspectiveCamera ? persp.aspect : 0
    const ortho = camera as THREE.OrthographicCamera, oldO = [ortho.left, ortho.right, ortho.top, ortho.bottom]
    r.setPixelRatio(1); r.setSize(w, h, false)
    if (persp.isPerspectiveCamera) { persp.aspect = w / h; persp.updateProjectionMatrix() }
    else if (ortho.isOrthographicCamera) {
      // Keep everything in frame at the new shape.
      let hw = (ortho.right - ortho.left) / 2, hh = (ortho.top - ortho.bottom) / 2
      if (hw / hh > w / h) hh = hw / (w / h); else hw = hh * (w / h)
      const cx = (ortho.right + ortho.left) / 2, cy = (ortho.top + ortho.bottom) / 2
      ortho.left = cx - hw; ortho.right = cx + hw; ortho.top = cy + hh; ortho.bottom = cy - hh; ortho.updateProjectionMatrix()
    }
    this.render(camera, w, h)
    const url = r.domElement.toDataURL(type, 0.93)
    r.setPixelRatio(pr); r.setSize(size.x, size.y, false)
    if (persp.isPerspectiveCamera) { persp.aspect = oldAspect; persp.updateProjectionMatrix() }
    else if (ortho.isOrthographicCamera) { [ortho.left, ortho.right, ortho.top, ortho.bottom] = oldO; ortho.updateProjectionMatrix() }
    const x = this.composers.get(camera); if (x && (x.w !== size.x || x.h !== size.y)) { x.c.dispose(); this.composers.delete(camera) }
    return url
  }

  dispose() { for (const x of this.composers.values()) x.c.dispose(); for (const e of this.envs.values()) e.dispose() }
}
