// IFC4 export for BIM tools (Revit, ArchiCAD, BIMcollab, Solibri…): storeys, walls with real
// openings, doors, windows, slabs, roof, rooms (IfcSpace with names and areas) and furniture.
import type { Building, Pt } from './model'
import { buildingBounds, isJoined, netPolygon, polygonArea, wallDir, wallHeight, wallLength } from './model'

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'
function guid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let n = 0n
  for (const b of bytes) n = (n << 8n) | BigInt(b)
  let s = ''
  for (let i = 0; i < 22; i++) { s = B64[Number(n & 63n)] + s; n >>= 6n }
  return s // 128 bits fit in 22 characters; the first is always 0–3
}
const f = (n: number) => { const v = Math.round(n * 100000) / 100000; return Number.isInteger(v) ? `${v}.` : `${v}` }
const str = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]/g, c => c === '²' ? '2' : c === '×' ? 'x' : '')}'`

export function exportIFC(b: Building): Blob {
  const lines: string[] = []
  let id = 0
  const e = (s: string) => { id++; lines.push(`#${id}=${s};`); return `#${id}` }
  const pt3 = (x: number, y: number, z: number) => e(`IFCCARTESIANPOINT((${f(x)},${f(y)},${f(z)}))`)
  const pt2 = (x: number, y: number) => e(`IFCCARTESIANPOINT((${f(x)},${f(y)}))`)
  const dir3 = (x: number, y: number, z: number) => e(`IFCDIRECTION((${f(x)},${f(y)},${f(z)}))`)
  const Z = dir3(0, 0, 1), X = dir3(1, 0, 0)
  const origin = pt3(0, 0, 0)
  const ax3 = (x = 0, y = 0, z = 0, rx = 1, ry = 0) => e(`IFCAXIS2PLACEMENT3D(${x || y || z ? pt3(x, y, z) : origin},${Z},${rx === 1 && ry === 0 ? X : dir3(rx, ry, 0)})`)
  const place = (rel: string | null, x = 0, y = 0, z = 0, rx = 1, ry = 0) => e(`IFCLOCALPLACEMENT(${rel ?? '$'},${ax3(x, y, z, rx, ry)})`)

  const person = e(`IFCPERSON($,$,'Sketcheaze',$,$,$,$,$)`)
  const org = e(`IFCORGANIZATION($,'Sketcheaze',$,$,$)`)
  const po = e(`IFCPERSONANDORGANIZATION(${person},${org},$)`)
  const app = e(`IFCAPPLICATION(${org},'1.0','Sketcheaze','sketcheaze')`)
  const owner = e(`IFCOWNERHISTORY(${po},${app},$,.ADDED.,$,$,$,${Math.floor(Date.now() / 1000)})`)
  const units = e(`IFCUNITASSIGNMENT((${[
    e(`IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`), e(`IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)`),
    e(`IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)`), e(`IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)`)].join(',')}))`)
  const ctx = e(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${ax3()},$)`)
  const body = e(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`)
  const project = e(`IFCPROJECT('${guid()}',${owner},${str(b.name)},$,$,$,$,(${ctx}),${units})`)
  const sitePl = place(null)
  const site = e(`IFCSITE('${guid()}',${owner},'Site',$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`)
  const bldPl = place(sitePl)
  const bld = e(`IFCBUILDING('${guid()}',${owner},${str(b.name)},$,$,${bldPl},$,$,.ELEMENT.,$,$,$)`)
  e(`IFCRELAGGREGATES('${guid()}',${owner},$,$,${project},(${site}))`)
  e(`IFCRELAGGREGATES('${guid()}',${owner},$,$,${site},(${bld}))`)

  /** Extruded solid from a 2D profile, as a product shape. */
  const extruded = (profile: string, depth: number, pos: string) => {
    const solid = e(`IFCEXTRUDEDAREASOLID(${profile},${pos},${Z},${f(Math.max(0.001, depth))})`)
    const rep = e(`IFCSHAPEREPRESENTATION(${body},'Body','SweptSolid',(${solid}))`)
    return e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`)
  }
  const rect = (cx: number, cy: number, w: number, d: number) => e(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${e(`IFCAXIS2PLACEMENT2D(${pt2(cx, cy)},$)`)},${f(Math.max(0.001, w))},${f(Math.max(0.001, d))})`)
  const poly = (pts: Pt[]) => {
    const ids = pts.map(p => pt2(p[0], p[1]))
    return e(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${e(`IFCPOLYLINE((${[...ids, ids[0]].join(',')}))`)})`)
  }

  const storeys: string[] = []
  const levels = [...b.levels].sort((x, y) => x.elevation - y.elevation)
  for (const lv of levels) {
    const stPl = place(bldPl, 0, 0, lv.elevation)
    const st = e(`IFCBUILDINGSTOREY('${guid()}',${owner},${str(lv.name)},$,$,${stPl},$,$,.ELEMENT.,${f(lv.elevation)})`)
    storeys.push(st)
    const contained: string[] = [], spaces: string[] = []

    for (const w of b.walls.filter(w => w.level === lv.id)) {
      const d = wallDir(w), len = wallLength(w), t = w.thickness, H = wallHeight(b, w)
      const e0 = isJoined(b, w, w.a) ? t / 2 : 0, e1 = isJoined(b, w, w.b) ? t / 2 : 0
      const wPl = place(stPl, w.a[0], w.a[1], 0, d[0], d[1])
      const shape = extruded(rect((len + e1 - e0) / 2, 0, len + e0 + e1, t), H, ax3())
      const wall = e(`IFCWALL('${guid()}',${owner},${str(`${w.exterior ? 'External' : 'Internal'} wall ${w.id}`)},$,$,${wPl},${shape},$,.${w.exterior ? 'SOLIDWALL' : 'PARTITIONING'}.)`)
      contained.push(wall)
      for (const o of b.openings.filter(o => o.wall === w.id)) {
        const oPl = place(wPl, o.at - o.width / 2, 0, o.sill)
        const oShape = extruded(rect(o.width / 2, 0, o.width, t + 0.1), o.height, ax3())
        const opening = e(`IFCOPENINGELEMENT('${guid()}',${owner},${str(`Opening ${o.id}`)},$,$,${oPl},${oShape},$,.OPENING.)`)
        e(`IFCRELVOIDSELEMENT('${guid()}',${owner},$,$,${wall},${opening})`)
        if (o.type === 'opening') continue
        const fPl = place(oPl)
        const panel = extruded(rect(o.width / 2, 0, o.width, Math.min(0.06, t)), o.height, ax3())
        const isWin = o.type === 'window'
        const filler = isWin
          ? e(`IFCWINDOW('${guid()}',${owner},${str(`Window ${o.id}`)},$,$,${fPl},${panel},$,${f(o.height)},${f(o.width)},.WINDOW.,.SINGLE_PANEL.,$)`)
          : e(`IFCDOOR('${guid()}',${owner},${str(`${o.type === 'garage-door' ? 'Garage door' : 'Door'} ${o.id}`)},$,$,${fPl},${panel},$,${f(o.height)},${f(o.width)},.${o.type === 'garage-door' ? 'GATE' : 'DOOR'}.,.${o.type === 'double-door' ? 'DOUBLE_DOOR_SINGLE_SWING' : o.type === 'sliding-door' ? 'SLIDING_TO_LEFT' : 'SINGLE_SWING_LEFT'}.,$)`)
        e(`IFCRELFILLSELEMENT('${guid()}',${owner},$,$,${opening},${filler})`)
        contained.push(filler)
      }
    }

    // Floor slab under this storey.
    const bb = buildingBounds(b, lv.id)
    if (isFinite(bb.minX)) {
      const slab = e(`IFCSLAB('${guid()}',${owner},${str(`Floor slab ${lv.name}`)},$,$,${place(stPl, 0, 0, -0.25)},${extruded(rect((bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2, bb.maxX - bb.minX, bb.maxY - bb.minY), 0.25, ax3())},$,.FLOOR.)`)
      contained.push(slab)
    }
    for (const r of b.rooms.filter(r => r.level === lv.id)) {
      const net = netPolygon(b, r), a = Math.abs(polygonArea(net))
      const ccw = polygonArea(net) < 0 ? [...net].reverse() : net
      const sp = e(`IFCSPACE('${guid()}',${owner},${str(r.name)},${str(`${a.toFixed(1)} m2`)},$,${place(stPl)},${extruded(poly(ccw), lv.height, ax3())},${str(r.name)},.ELEMENT.,.INTERNAL.,$)`)
      spaces.push(sp)
      const area = e(`IFCQUANTITYAREA('NetFloorArea',$,$,${f(a)},$)`)
      const q = e(`IFCELEMENTQUANTITY('${guid()}',${owner},'Qto_SpaceBaseQuantities',$,$,(${area}))`)
      e(`IFCRELDEFINESBYPROPERTIES('${guid()}',${owner},$,$,(${sp}),${q})`)
    }
    for (const fu of b.furniture.filter(x => x.level === lv.id)) {
      const a = (fu.rotation || 0) * Math.PI / 180
      const h = fu.h ?? (/wardrobe|closet/.test(fu.type) ? 2.3 : /bed/.test(fu.type) ? 0.55 : /tree/.test(fu.type) ? 3 : /car/.test(fu.type) ? 1.4 : /pool|rug|parking/.test(fu.type) ? 0.05 : 0.8)
      const fPl = place(stPl, fu.x, fu.y, 0, Math.cos(a), Math.sin(a))
      const item = e(`IFCFURNISHINGELEMENT('${guid()}',${owner},${str(fu.type)},$,$,${fPl},${extruded(rect(0, 0, fu.w, fu.d), h, ax3())},$)`)
      contained.push(item)
    }
    if (contained.length) e(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid()}',${owner},$,$,(${contained.join(',')}),${st})`)
    if (spaces.length) e(`IFCRELAGGREGATES('${guid()}',${owner},$,$,${st},(${spaces.join(',')}))`)
  }
  e(`IFCRELAGGREGATES('${guid()}',${owner},$,$,${bld},(${storeys.join(',')}))`)

  // Roof as a slab over the top storey.
  if (b.roof.type !== 'none') {
    const top = levels[levels.length - 1], bb = buildingBounds(b, top.id)
    const walls = b.walls.filter(w => w.level === top.id)
    if (walls.length && isFinite(bb.minX)) {
      const z = top.elevation + Math.max(...walls.map(w => wallHeight(b, w)))
      const ov = b.roof.overhang
      const roof = e(`IFCROOF('${guid()}',${owner},'Roof',$,$,${place(bldPl, 0, 0, z)},${extruded(rect((bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2, bb.maxX - bb.minX + ov * 2, bb.maxY - bb.minY + ov * 2), 0.3, ax3())},$,.${b.roof.type === 'flat' ? 'FLAT_ROOF' : b.roof.type === 'gable' ? 'GABLE_ROOF' : 'HIP_ROOF'}.)`)
      e(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid()}',${owner},$,$,(${roof}),${storeys[storeys.length - 1]})`)
    }
  }
  const now = new Date().toISOString().slice(0, 19)
  const text = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');
FILE_NAME(${str(`${b.name}.ifc`)},'${now}',('Sketcheaze'),('Sketcheaze'),'Sketcheaze','Sketcheaze','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
${lines.join('\n')}
ENDSEC;
END-ISO-10303-21;
`
  return new Blob([text], { type: 'application/x-step' })
}
