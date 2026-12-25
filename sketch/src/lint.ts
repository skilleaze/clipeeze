// A design check run on every new model: finds layout mistakes (furniture outside rooms, overlaps, blocked doors,
// overlapping openings) and missing finishing layers, so the AI can fix them before the user sees the result.
import type { Building, Furniture, Pt, Room } from './model'
import { levelOf, pointInPolygon, polygonArea, segDist, wallLength, wallNormal } from './model'
import type { Opening } from './model'

/** True when the user asked for a plain or empty interior, so luxury layers are not required. */
export const wantsBasic = (brief: string) => /\b(basic|simple|standard|minimal(ist)?|budget|economy|cheap|plain|empty|unfurnished|no furniture|shell)\b/i.test(brief)

const SOFT = /rug|curtain|drape|art|mirror|pendant|chandelier|light|lamp/
const HABITABLE = /living|lounge|majlis|family|sitting|dining|bed|master|guest|study|office|library|hall|lobby|entrance|foyer|reception|dressing|cinema|games/i
const CURTAINED = /living|lounge|majlis|family|sitting|dining|bed|master|guest|study/i
const DINING = /dining/i, BIG = /living|lounge|majlis|family|sitting|hall|lobby|entrance|foyer|reception/i
const EMPTY_OK = /corridor|passage|store|storage|laundry|utility|shaft|void|lift|stair|garage|parking|balcony|terrace|porch|yard|court|garden|pool|roof/i

function corners(f: Furniture): Pt[] {
  const r = ((f.rotation ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), hw = f.w / 2, hd = f.d / 2
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, y]) => [f.x + x * c - y * s, f.y + x * s + y * c] as Pt)
}
function box(f: Furniture) { const p = corners(f); const xs = p.map(q => q[0]), ys = p.map(q => q[1]); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) } }
const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))
const roomOf = (b: Building, f: Furniture) => b.rooms.find(r => r.level === f.level && pointInPolygon([f.x, f.y], r.polygon))
const near = (b: Building, r: Room, type: RegExp) => b.furniture.some(f => f.level === r.level && type.test(f.type) && pointInPolygon([f.x, f.y], r.polygon))

export function designIssues(b: Building, brief = ''): string[] {
  const out: string[] = []
  const luxury = !wantsBasic(brief)
  const name = (f: Furniture) => `${f.type} ${f.id}`
  // Furniture inside a room, not overlapping, clear of doors.
  for (const f of b.furniture) {
    if (/car|parking|tree|pool|plant|platform/.test(f.type)) continue
    const r = roomOf(b, f)
    if (!r) { out.push(`${name(f)} at (${f.x}, ${f.y}) is not inside any room.`); continue }
    if (!SOFT.test(f.type) && corners(f).some(p => !pointInPolygon(p, r.polygon))) out.push(`${name(f)} sticks out of ${r.name} through a wall.`)
  }
  const solid = b.furniture.filter(f => !SOFT.test(f.type) && !/car|parking|tree|pool|plant/.test(f.type))
  for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
    const a = solid[i], c = solid[j]
    if (a.level !== c.level) continue
    const A = box(a), C = box(c), o = overlap(A, C)
    // Chairs tuck under tables and stools under islands: allow those.
    if (/chair|stool/.test(a.type + c.type) && /table|island|desk|counter/.test(a.type + c.type)) continue
    if (o > 0.12 * Math.min(a.w * a.d, c.w * c.d)) out.push(`${name(a)} and ${name(c)} overlap.`)
  }
  for (const o of b.openings) {
    if (o.type === 'window') continue
    const w = b.walls.find(x => x.id === o.wall); if (!w) continue
    const L = wallLength(w), d: Pt = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L], n = wallNormal(w)
    const c: Pt = [w.a[0] + d[0] * o.at, w.a[1] + d[1] * o.at]
    for (const side of [1, -1]) {
      // The square a door leaf sweeps (and the space to walk through) on each side.
      const reach = Math.min(1.0, o.width)
      const zone = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }
      for (const [u, v] of [[-o.width / 2, w.thickness / 2], [o.width / 2, w.thickness / 2], [-o.width / 2, w.thickness / 2 + reach], [o.width / 2, w.thickness / 2 + reach]]) {
        const p: Pt = [c[0] + d[0] * u + n[0] * v * side, c[1] + d[1] * u + n[1] * v * side]
        zone.x0 = Math.min(zone.x0, p[0]); zone.x1 = Math.max(zone.x1, p[0]); zone.y0 = Math.min(zone.y0, p[1]); zone.y1 = Math.max(zone.y1, p[1])
      }
      const hit = solid.find(f => f.level === w.level && overlap(box(f), zone) > 0.08)
      if (hit) out.push(`${name(hit)} blocks door ${o.id} (keep ${reach.toFixed(1)} m clear in front of it).`)
    }
  }
  const byWall = new Map<string, typeof b.openings>()
  for (const o of b.openings) byWall.set(o.wall, [...(byWall.get(o.wall) ?? []), o])
  for (const [wid, list] of byWall) {
    const s = [...list].sort((x, y) => x.at - y.at)
    for (let i = 1; i < s.length; i++) if (s[i].at - s[i].width / 2 < s[i - 1].at + s[i - 1].width / 2 - 0.01) out.push(`Openings ${s[i - 1].id} and ${s[i].id} overlap on wall ${wid}.`)
  }
  // Finishing layers in every room.
  for (const r of b.rooms) {
    if (EMPTY_OK.test(r.name)) continue
    const lv = levelOf(b, r.level), big = Math.abs(polygonArea(r.polygon)) > 6
    const things = b.furniture.filter(f => f.level === r.level && pointInPolygon([f.x, f.y], r.polygon))
    if (!r.finish) out.push(`${r.name} (${r.id}) has no floor finish.`)
    if (!things.length && !/bath|wc|toilet|powder|shower|kitchen|pantry/i.test(r.name)) out.push(`${r.name} (${r.id}) has no furniture.`)
    if (!luxury) continue
    if (HABITABLE.test(r.name) && big && (!r.ceiling || r.ceiling.style === 'flat')) out.push(`${r.name} (${r.id}) needs a designed ceiling (cove, tray, dome, coffered or panel).`)
    if (r.ceiling && r.ceiling.style !== 'flat' && lv.height - (r.ceiling.drop ?? 0.3) < 2.55) out.push(`${r.name} (${r.id}): the ceiling drop leaves less than 2.6 m clear; reduce the drop.`)
    if (!r.skirting && HABITABLE.test(r.name)) out.push(`${r.name} (${r.id}) has no skirting.`)
    if (CURTAINED.test(r.name)) {
      const wins = b.openings.filter(o => (o.type === 'window' || o.type === 'sliding-door') && onEdge(b, o, r))
      const curtains = things.filter(f => /curtain|drape/.test(f.type)).length
      if (wins.length && curtains < Math.min(wins.length, 1)) out.push(`${r.name} (${r.id}) has ${wins.length} window(s) but no curtains.`)
    }
    if (DINING.test(r.name) && !things.some(f => /chandelier|pendant/.test(f.type))) out.push(`${r.name} (${r.id}) needs a chandelier over the dining table.`)
    if (BIG.test(r.name) && big && !things.some(f => /chandelier|pendant|floor lamp|lamp/.test(f.type))) out.push(`${r.name} (${r.id}) needs decorative lighting (chandelier, pendants or floor lamps).`)
    if ((BIG.test(r.name) || /bed|master/i.test(r.name)) && big && !things.some(f => /rug/.test(f.type))) out.push(`${r.name} (${r.id}) needs a rug.`)
    if ((BIG.test(r.name) || /master/i.test(r.name)) && big && !b.details.some(d => d.type === 'cladding' && d.level === r.level && d.a && d.b && nearRoom(d.a, d.b, r))) out.push(`${r.name} (${r.id}) needs a feature wall (cladding: marble slab, fluted wood or moulded panels).`)
    if (/bed|master|guest/i.test(r.name) && big && !near(b, r, /nightstand|side table/)) out.push(`${r.name} (${r.id}) needs nightstands.`)
  }
  if (luxury && !b.finishes.interiorWall) out.push('Set finishes.interiorWall (smooth or plaster).')
  return [...new Set(out)].slice(0, 30)
}

/** Cladding drawn on a wall face sits on the room's edge, so test against the room polygon grown by 0.3 m. */
function nearRoom(a: Pt, c: Pt, r: Room) {
  const m: Pt = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2]
  const xs = r.polygon.map(p => p[0]), ys = r.polygon.map(p => p[1])
  return m[0] > Math.min(...xs) - 0.3 && m[0] < Math.max(...xs) + 0.3 && m[1] > Math.min(...ys) - 0.3 && m[1] < Math.max(...ys) + 0.3
}

/** Whether an opening lies on one of the room's edges. */
function onEdge(b: Building, o: Opening, r: Room) {
  const w = b.walls.find(x => x.id === o.wall); if (!w || w.level !== r.level) return false
  const L = wallLength(w), c: Pt = [w.a[0] + (w.b[0] - w.a[0]) * o.at / L, w.a[1] + (w.b[1] - w.a[1]) * o.at / L]
  return r.polygon.some((p, i) => segDist(c, p, r.polygon[(i + 1) % r.polygon.length]) < w.thickness / 2 + 0.1)
}
