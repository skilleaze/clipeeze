// CAD and 3D files as references for Claude: a DXF is drawn as a clean plan image, a GLB/GLTF model is
// photographed as floor-by-floor cut plans plus a 3D view. Each comes with a short text note (units, sizes,
// layers, labels) so stairs, levels and dimensions are read correctly.
import * as THREE from 'three'

export interface CadOut { images: string[]; note: string }

export const isDxf = (f: File) => /\.dxf$/i.test(f.name) || /dxf/i.test(f.type)
export const isModel = (f: File) => /\.(glb|gltf)$/i.test(f.name) || /gltf/i.test(f.type)

// ---------------- DXF ----------------
type P = { x: number; y: number }
type Ent = {
  type: string; layer?: string; vertices?: (P & { bulge?: number })[]; shape?: boolean; closed?: boolean
  center?: P; radius?: number; startAngle?: number; endAngle?: number; text?: string; startPoint?: P; position?: P
  textHeight?: number; height?: number; name?: string; xScale?: number; yScale?: number; rotation?: number; block?: string
  majorAxisEndPoint?: P; axisRatio?: number; controlPoints?: P[]; fitPoints?: P[]
}
const UNITS: Record<number, [string, number]> = { 1: ['inches', 0.0254], 2: ['feet', 0.3048], 4: ['millimetres', 0.001], 5: ['centimetres', 0.01], 6: ['metres', 1] }

export async function dxfToImage(file: File): Promise<CadOut> {
  const { default: DxfParser } = await import('dxf-parser')
  const txt = await file.text()
  let dxf: { entities: Ent[]; blocks?: Record<string, { entities?: Ent[]; position?: P }>; header?: Record<string, unknown> }
  try { dxf = new DxfParser().parseSync(txt) as typeof dxf } catch { throw new Error(`${file.name} could not be read as a DXF. Save it as ASCII DXF (not binary) and try again.`) }
  if (!dxf?.entities?.length) throw new Error(`${file.name} has no drawing in it.`)

  // Flatten blocks (INSERT) into plain shapes with their position, scale and rotation.
  type Seg = { pts: P[]; layer: string }
  type Txt = { p: P; s: string; h: number; layer: string }
  const segs: Seg[] = [], texts: Txt[] = []
  const layerCount = new Map<string, number>()
  const walk = (ents: Ent[], T: (p: P) => P, scale: number, depth: number, parentLayer?: string) => {
    for (const e of ents) {
      const layer = e.layer && e.layer !== '0' ? e.layer : parentLayer ?? e.layer ?? '0'
      layerCount.set(layer, (layerCount.get(layer) ?? 0) + 1)
      const add = (pts: P[]) => { if (pts.length > 1) segs.push({ pts: pts.map(T), layer }) }
      const arc = (c: P, r: number, a0: number, a1: number) => { if (a1 < a0) a1 += Math.PI * 2; const n = Math.max(8, Math.ceil((a1 - a0) / 0.15)); add(Array.from({ length: n + 1 }, (_, i) => ({ x: c.x + r * Math.cos(a0 + (a1 - a0) * i / n), y: c.y + r * Math.sin(a0 + (a1 - a0) * i / n) }))) }
      switch (e.type) {
        case 'LINE': if (e.vertices?.length) add(e.vertices); break
        case 'LWPOLYLINE': case 'POLYLINE': {
          const v = e.vertices ?? []; if (!v.length) break
          const pts: P[] = []
          for (let i = 0; i < v.length; i++) {
            const a = v[i], b = v[(i + 1) % v.length]; pts.push(a)
            if (a.bulge && (i < v.length - 1 || e.shape || e.closed)) {
              // A bulge turns the segment into an arc.
              const th = 4 * Math.atan(a.bulge), dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), r = d / (2 * Math.sin(th / 2))
              const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, h = Math.sqrt(Math.max(0, r * r - d * d / 4)) * Math.sign(a.bulge) * (Math.abs(th) > Math.PI ? -1 : 1)
              const cx = mx - h * dy / d, cy = my + h * dx / d
              const s0 = Math.atan2(a.y - cy, a.x - cx), n = 10
              for (let k = 1; k < n; k++) { const t = s0 + th * k / n; pts.push({ x: cx + Math.abs(r) * Math.cos(t), y: cy + Math.abs(r) * Math.sin(t) }) }
            }
          }
          if (e.shape || e.closed) pts.push(v[0])
          add(pts); break
        }
        case 'CIRCLE': if (e.center && e.radius) arc(e.center, e.radius, 0, Math.PI * 2); break
        case 'ARC': if (e.center && e.radius) arc(e.center, e.radius, e.startAngle ?? 0, e.endAngle ?? Math.PI * 2); break
        case 'ELLIPSE': if (e.center && e.majorAxisEndPoint) { const M = e.majorAxisEndPoint, R = Math.hypot(M.x, M.y), r = R * (e.axisRatio ?? 1), rot = Math.atan2(M.y, M.x), a0 = e.startAngle ?? 0, a1 = e.endAngle ?? Math.PI * 2, n = 48; add(Array.from({ length: n + 1 }, (_, i) => { const t = a0 + (a1 - a0) * i / n; return { x: e.center!.x + R * Math.cos(t) * Math.cos(rot) - r * Math.sin(t) * Math.sin(rot), y: e.center!.y + R * Math.cos(t) * Math.sin(rot) + r * Math.sin(t) * Math.cos(rot) } })) } break
        case 'SPLINE': add(e.fitPoints?.length ? e.fitPoints : e.controlPoints ?? []); break
        case 'TEXT': case 'MTEXT': { const p = e.startPoint ?? e.position; const s = (e.text ?? '').replace(/\\P/g, ' ').replace(/\{\\[^;]*;|[{}]|\\[A-Za-z][^;]*;/g, '').trim(); if (p && s) texts.push({ p: T(p), s, h: (e.textHeight ?? e.height ?? 0) * scale, layer }); break }
        case 'INSERT': case 'DIMENSION': {
          const blk = dxf.blocks?.[(e.name ?? e.block) as string]
          if (!blk?.entities?.length || depth > 6) break
          const bp = blk.position ?? { x: 0, y: 0 }, at = e.position ?? { x: 0, y: 0 }
          const sx = e.type === 'INSERT' ? e.xScale ?? 1 : 1, sy = e.type === 'INSERT' ? e.yScale ?? 1 : 1, a = (e.type === 'INSERT' ? e.rotation ?? 0 : 0) * Math.PI / 180
          const cs = Math.cos(a), sn = Math.sin(a)
          const local = (p: P): P => { const x = (p.x - bp.x) * sx, y = (p.y - bp.y) * sy; return { x: (e.type === 'INSERT' ? at.x : 0) + x * cs - y * sn, y: (e.type === 'INSERT' ? at.y : 0) + x * sn + y * cs } }
          walk(blk.entities, p => T(local(p)), scale * Math.abs(sx), depth + 1, layer)
          break
        }
      }
    }
  }
  walk(dxf.entities, p => p, 1, 0)
  if (!segs.length) throw new Error(`${file.name} has no lines to draw.`)

  // Extents, ignoring stray far-away points (the 1st–99th percentile of all points, then everything near it).
  const xs = segs.flatMap(s => s.pts.map(p => p.x)).sort((a, b) => a - b), ys = segs.flatMap(s => s.pts.map(p => p.y)).sort((a, b) => a - b)
  const q = (a: number[], f: number) => a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * f)))]
  let x0 = q(xs, 0.005), x1 = q(xs, 0.995), y0 = q(ys, 0.005), y1 = q(ys, 0.995)
  const padX = (x1 - x0) * 0.04 || 1, padY = (y1 - y0) * 0.04 || 1
  x0 = Math.max(xs[0], x0 - padX); x1 = Math.min(xs[xs.length - 1], x1 + padX); y0 = Math.max(ys[0], y0 - padY); y1 = Math.min(ys[ys.length - 1], y1 + padY)
  const W = 2400, H = Math.max(600, Math.min(2400, Math.round(W * (y1 - y0) / Math.max(1e-9, x1 - x0))))
  const k = Math.min((W - 60) / (x1 - x0), (H - 60) / (y1 - y0)), ox = (W - (x1 - x0) * k) / 2, oy = (H - (y1 - y0) * k) / 2
  const X = (x: number) => ox + (x - x0) * k, Y = (y: number) => H - (oy + (y - y0) * k)
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H)
  g.lineCap = 'round'; g.lineJoin = 'round'
  const stairish = /stair|step|riser|tread|sopan|escalier/i
  for (const s of segs) {
    g.strokeStyle = stairish.test(s.layer) ? '#c2410c' : /dim/i.test(s.layer) ? '#2563eb' : /hatch|furn|fur|sanit/i.test(s.layer) ? '#8a8f98' : '#111'
    g.lineWidth = /wall/i.test(s.layer) ? 2.6 : 1.4
    g.beginPath(); s.pts.forEach((p, i) => i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y))); g.stroke()
  }
  g.fillStyle = '#111'; g.textBaseline = 'alphabetic'
  for (const t of texts) {
    if (t.p.x < x0 || t.p.x > x1 || t.p.y < y0 || t.p.y > y1) continue
    g.font = `${Math.max(11, Math.min(40, t.h * k || 14))}px sans-serif`; g.fillText(t.s.slice(0, 60), X(t.p.x), Y(t.p.y))
  }

  const u = Number(dxf.header?.$INSUNITS ?? 0), [uname, um] = UNITS[u] ?? ['units (not set in the file)', 0]
  const w = x1 - x0, h = y1 - y0
  const size = um ? `${(w * um).toFixed(2)} m × ${(h * um).toFixed(2)} m` : `${w.toFixed(1)} × ${h.toFixed(1)} drawing units (if these are millimetres: ${(w / 1000).toFixed(2)} m × ${(h / 1000).toFixed(2)} m)`
  const layers = [...layerCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([l, n]) => `${l} (${n})`).join(', ')
  const labels = [...new Set(texts.map(t => t.s))].slice(0, 80).join(' | ')
  const note = `ATTACHED CAD FILE "${file.name}" (DXF, drawn as an image from its exact geometry). Units: ${uname}. Overall drawing extents: ${size}. Layers (entity count): ${layers}.${texts.length ? ` Text in the drawing: ${labels}.` : ''} In the image, stair layers are orange, dimension layers blue, furniture grey, everything else black. Read dimensions, stair positions, flights, risers and landings from this drawing exactly.`
  return { images: [c.toDataURL('image/png')], note }
}

// ---------------- GLB / GLTF ----------------
export async function modelToImages(file: File): Promise<CadOut> {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
  const buf = await file.arrayBuffer()
  const gltf = await new Promise<{ scene: THREE.Group }>((ok, bad) => new GLTFLoader().parse(buf, '', ok as never, e => bad(e)))
    .catch(() => { throw new Error(`${file.name} could not be opened. Use a .glb file, or a .gltf with everything embedded.`) })
  const root = gltf.scene
  const box = new THREE.Box3().setFromObject(root)
  if (box.isEmpty()) throw new Error(`${file.name} has no visible model.`)
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3())
  // Models in millimetres or centimetres are scaled to metres for the note.
  const big = Math.max(size.x, size.y, size.z), toM = big > 2000 ? 0.001 : big > 200 ? 0.01 : 1
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#ffffff'); scene.add(root)
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6))
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, 2, 1.5).multiplyScalar(big); scene.add(sun)
  const W = 1600, H = 1100
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); r.setSize(W, H, false); r.localClippingEnabled = true
  const shots: string[] = [], cuts: string[] = []
  const ortho = (cutY: number | null) => {
    const span = Math.max(size.x, size.z) * 0.56, a = W / H
    const cam = new THREE.OrthographicCamera(-span * a, span * a, span, -span, 0.01, big * 10)
    cam.position.set(centre.x, box.max.y + big, centre.z); cam.up.set(0, 0, -1); cam.lookAt(centre.x, box.min.y, centre.z)
    r.clippingPlanes = cutY == null ? [] : [new THREE.Plane(new THREE.Vector3(0, -1, 0), cutY)]
    r.render(scene, cam); shots.push(r.domElement.toDataURL('image/jpeg', 0.9))
  }
  // A cut plan 1.2 m above each floor: every ~3 m of height, up to 4 floors.
  const floorH = 3 / toM, floors = Math.max(1, Math.min(4, Math.round(size.y / floorH)))
  for (let i = 0; i < floors; i++) { const y = box.min.y + i * floorH + 1.2 / toM; if (y < box.max.y) { ortho(y); cuts.push(`${((y - box.min.y) * toM).toFixed(1)} m`) } }
  // And a three-quarter 3D view of the whole model.
  const cam = new THREE.PerspectiveCamera(40, W / H, big * 0.01, big * 20)
  cam.position.copy(centre).add(new THREE.Vector3(size.x * 1.1, size.y * 0.9 + big * 0.5, size.z * 1.4)); cam.lookAt(centre)
  r.clippingPlanes = []; r.render(scene, cam); shots.push(r.domElement.toDataURL('image/jpeg', 0.9))
  r.dispose()
  const note = `ATTACHED 3D MODEL "${file.name}" (${/\.gltf$/i.test(file.name) ? 'GLTF' : 'GLB'}). Size: ${(size.x * toM).toFixed(2)} m wide × ${(size.z * toM).toFixed(2)} m deep × ${(size.y * toM).toFixed(2)} m high. Images, in order: top-down cut plans at ${cuts.join(', ')} above the lowest point (one per floor, everything above the cut removed), then a 3D view. Read walls, openings, stairs (flights, landings, direction) and levels from these views exactly.`
  return { images: shots, note }
}
