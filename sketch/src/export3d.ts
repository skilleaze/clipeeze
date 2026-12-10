// 3D downloads: COLLADA (.dae) for SketchUp, and GLB for Blender, Rhino, Unreal and the web.
import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import type { Building } from './model'
import { buildScene } from './build3d'

export async function exportGLB(b: Building): Promise<Blob> {
  const { root } = buildScene(b, { roof: true, furniture: true, ceilings: false })
  const buf = await new GLTFExporter().parseAsync(root, { binary: true }) as ArrayBuffer
  return new Blob([buf], { type: 'model/gltf-binary' })
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)
const f = (n: number) => (Math.round(n * 10000) / 10000).toString()

/**
 * COLLADA 1.4 with Z up and metre units, which SketchUp imports directly (File → Import).
 * Every wall, door, window, piece of furniture and the roof arrives as its own named group.
 */
export function exportDAE(b: Building): Blob {
  const { root } = buildScene(b, { roof: true, furniture: true, ceilings: false })
  root.updateMatrixWorld(true)
  // Collect triangles per object name and material.
  type Part = { pos: number[]; idx: number[] }
  const objects = new Map<string, Map<string, Part>>()
  const materials = new Map<string, THREE.MeshStandardMaterial>()
  const v = new THREE.Vector3()
  root.traverse(o => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry
    const pos = geo.getAttribute('position')
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: pos.count, materialIndex: 0 }]
    // Name by the nearest named group (e.g. "Wall W3", "bed F2").
    let name = mesh.name || 'Object'
    for (let p: THREE.Object3D | null = mesh.parent; p && p !== root; p = p.parent) if (p.name) { name = p.name; break }
    if (!objects.has(name)) objects.set(name, new Map())
    const parts = objects.get(name)!
    for (const g of groups) {
      const m = (mats.length > 1 ? mats[g.materialIndex ?? 0] : mats[0]) as THREE.MeshStandardMaterial
      const key = matKey(m)
      materials.set(key, m)
      if (!parts.has(key)) parts.set(key, { pos: [], idx: [] })
      const part = parts.get(key)!
      const end = Math.min(pos.count, g.start + g.count)
      for (let i = g.start; i < end; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
        part.idx.push(part.pos.length / 3)
        part.pos.push(v.x, -v.z, v.y) // three (y up) → SketchUp (z up)
      }
    }
    if (geo !== mesh.geometry) geo.dispose()
  })

  const effects: string[] = [], mats: string[] = []
  for (const [key, m] of materials) {
    const c = m.color, a = m.transparent ? m.opacity : 1
    effects.push(`<effect id="${key}-fx"><profile_COMMON><technique sid="common"><lambert><diffuse><color>${f(c.r)} ${f(c.g)} ${f(c.b)} 1</color></diffuse>${a < 1 ? `<transparent opaque="A_ONE"><color>0 0 0 ${f(a)}</color></transparent><transparency><float>1</float></transparency>` : ''}</lambert></technique></profile_COMMON></effect>`)
    mats.push(`<material id="${key}" name="${key}"><instance_effect url="#${key}-fx"/></material>`)
  }
  const geoms: string[] = [], nodes: { name: string; xml: string }[] = []
  let gi = 0
  for (const [name, parts] of objects) {
    const id = `g${gi++}`
    const prims: string[] = [], binds: string[] = []
    let si = 0
    for (const [key, part] of parts) {
      const sid = `${id}-s${si++}`
      const n = part.pos.length / 3
      prims.push(`<source id="${sid}-pos"><float_array id="${sid}-arr" count="${part.pos.length}">${part.pos.map(f).join(' ')}</float_array><technique_common><accessor source="#${sid}-arr" count="${n}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>`)
      binds.push(`<instance_material symbol="${key}" target="#${key}"/>`)
    }
    si = 0
    const tris: string[] = [], verts: string[] = []
    for (const [key, part] of parts) {
      const sid = `${id}-s${si++}`
      verts.push(`<vertices id="${sid}-v"><input semantic="POSITION" source="#${sid}-pos"/></vertices>`)
      tris.push(`<triangles material="${key}" count="${part.idx.length / 3}"><input semantic="VERTEX" source="#${sid}-v" offset="0"/><p>${part.idx.join(' ')}</p></triangles>`)
    }
    // COLLADA allows one <vertices> per mesh, so each material part becomes its own geometry.
    let k = 0
    for (let n = 0; n < parts.size; n++) {
      const gid = `${id}-m${k}`
      geoms.push(`<geometry id="${gid}" name="${esc(name)}"><mesh>${prims[k]}${verts[k]}${tris[k]}</mesh></geometry>`)
      nodes.push({ name, xml: `<instance_geometry url="#${gid}"><bind_material><technique_common>${binds[k]}</technique_common></bind_material></instance_geometry>` })
      k++
    }
  }
  // Group the geometry instances of each object under one node.
  const byName = new Map<string, string[]>()
  for (const n of nodes) { if (!byName.has(n.name)) byName.set(n.name, []); byName.get(n.name)!.push(n.xml) }
  const nodeXml = [...byName].map(([name, xs], i) => `<node id="n${i}" name="${esc(name)}">${xs.join('')}</node>`).join('')
  const now = new Date().toISOString()
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><contributor><authoring_tool>Sketcheaze</authoring_tool></contributor><created>${now}</created><modified>${now}</modified><unit name="meter" meter="1"/><up_axis>Z_UP</up_axis></asset>
<library_effects>${effects.join('')}</library_effects>
<library_materials>${mats.join('')}</library_materials>
<library_geometries>${geoms.join('')}</library_geometries>
<library_visual_scenes><visual_scene id="scene" name="${esc(b.name)}"><node id="building" name="${esc(b.name)}">${nodeXml}</node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#scene"/></scene>
</COLLADA>`
  return new Blob([xml], { type: 'model/vnd.collada+xml' })
}

function matKey(m: THREE.MeshStandardMaterial) {
  const hex = m.color.getHexString()
  const a = m.transparent ? Math.round(m.opacity * 100) : 100
  return `m_${hex}_${a}`
}
