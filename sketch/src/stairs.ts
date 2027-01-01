// Staircases worked out like a builder would: risers from the floor-to-floor height (15–18 cm),
// 28 cm treads, straight / L / U flights with landings, and the opening it needs in the floor above.
import type { Building, Detail, Pt } from './model'
import { levelOf } from './model'

export interface Flight { from: Pt; dir: Pt; width: number; treads: number; firstRiser: number } // steps 1..treads, top of step k at (firstRiser + k − 1) risers
export interface StairPlan {
  d: Detail; bottom: string; top: string | null
  rise: number; risers: number; riser: number; tread: number; width: number
  shape: 'straight' | 'l' | 'u'; turn: 1 | -1
  flights: Flight[]
  landing: Pt[] | null; landingRisers: number
  footprint: Pt[]
  railing: 'glass' | 'metal' | 'wood' | 'balusters' | 'solid'
  floating: boolean
  /** Height of the stair's foot above its level's floor (a flight that starts on a landing). */
  z0: number
  /** False for a flight that stops at a landing below the floor above. */
  reaches: boolean
}

const add = (p: Pt, d: Pt, s: number): Pt => [p[0] + d[0] * s, p[1] + d[1] * s]

export function stairPlan(b: Building, d: Detail): StairPlan | null {
  if (!d.a || !d.b) return null
  const lv = levelOf(b, d.level)
  const above = [...b.levels].sort((x, y) => x.elevation - y.elevation).find(l => l.elevation > lv.elevation + 0.5)
  const rise = d.rise ?? (above ? above.elevation - lv.elevation : lv.height + 0.3)
  const risers = Math.max(2, Math.round(d.count ?? Math.ceil(rise / 0.175)))
  const riser = rise / risers
  const tread = d.depth ?? 0.28, width = d.width ?? 1.1
  const st = (d.style ?? '').toLowerCase()
  const shape: StairPlan['shape'] = /\bu\b|u-|u_|dog|return/.test(st) ? 'u' : /\bl\b|l-|l_|quarter/.test(st) ? 'l' : 'straight'
  const turn: 1 | -1 = d.side === 'right' || /right/.test(st) ? -1 : 1
  const railing = (['glass', 'metal', 'wood', 'balusters', 'solid'] as const).find(k => st.includes(k)) ?? 'glass'
  const floating = /float|cantilever|open/.test(st)
  const l = Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) || 1
  const u: Pt = [(d.b[0] - d.a[0]) / l, (d.b[1] - d.a[1]) / l], v: Pt = [-u[1] * turn, u[0] * turn] // v points to the turn side
  const a = d.a, hw = width / 2
  const flights: Flight[] = []
  let landing: Pt[] | null = null, landingRisers = 0, footprint: Pt[]
  if (shape === 'straight') {
    flights.push({ from: a, dir: u, width, treads: risers - 1, firstRiser: 1 })
    const L = (risers - 1) * tread
    footprint = [add(a, v, -hw), add(add(a, v, -hw), u, L), add(add(a, v, hw), u, L), add(a, v, hw)]
  } else {
    const n1 = Math.ceil(risers / 2), n2 = risers - n1 // landing is reached by riser n1
    const L1 = (n1 - 1) * tread
    flights.push({ from: a, dir: u, width, treads: n1 - 1, firstRiser: 1 })
    landingRisers = n1
    const lc = add(a, u, L1) // landing starts here (centre of flight width)
    if (shape === 'l') {
      landing = [add(lc, v, -hw), add(add(lc, v, -hw), u, width), add(add(lc, v, hw), u, width), add(lc, v, hw)]
      const start = add(add(lc, u, width / 2), v, hw) // second flight starts at the landing's turn-side edge
      flights.push({ from: start, dir: v, width, treads: n2 - 1, firstRiser: n1 + 1 })
      const L2 = (n2 - 1) * tread
      footprint = [add(a, v, -hw), add(add(a, v, -hw), u, L1 + width), add(add(add(a, v, hw), u, L1 + width), v, L2), add(add(add(a, v, hw), u, L1), v, L2), add(add(a, v, hw), u, L1), add(a, v, hw)]
    } else {
      const gap = 0.1
      landing = [add(lc, v, -hw), add(add(lc, v, -hw), u, width), add(add(lc, v, hw * 3 + gap), u, width), add(lc, v, hw * 3 + gap)]
      const start = add(add(lc, v, width + gap), u, 0) // second flight runs back alongside the first
      const L2 = (n2 - 1) * tread
      flights.push({ from: start, dir: [-u[0], -u[1]], width, treads: n2 - 1, firstRiser: n1 + 1 })
      footprint = [add(a, v, -hw), add(add(a, v, -hw), u, L1 + width), add(add(a, v, hw * 3 + gap), u, L1 + width), add(add(add(a, v, hw * 3 + gap), u, L1 - L2), u, 0), add(add(a, v, hw + gap), u, L1 - L2), add(add(a, v, hw + gap), u, 0), add(a, v, hw)]
      // Simplify: the U's outline is the whole rectangle when the flights are the same length.
      if (Math.abs(L1 - L2) < 0.01) footprint = [add(a, v, -hw), add(add(a, v, -hw), u, L1 + width), add(add(a, v, hw * 3 + gap), u, L1 + width), add(a, v, hw * 3 + gap)]
    }
  }
  const z0 = d.z ?? 0, reaches = !!above && Math.abs(lv.elevation + z0 + rise - above.elevation) < 0.12
  return { z0, reaches, d, bottom: lv.id, top: above?.id ?? null, rise, risers, riser, tread, width, shape, turn, flights, landing, landingRisers, footprint, railing, floating }
}

/** Corners of tread k (1-based) of a flight, in plan. */
export function treadQuad(f: Flight, k: number, tread: number): Pt[] {
  const v: Pt = [-f.dir[1], f.dir[0]], hw = f.width / 2, s0 = (k - 1) * tread, s1 = k * tread
  return [add(add(f.from, f.dir, s0), v, -hw), add(add(f.from, f.dir, s1), v, -hw), add(add(f.from, f.dir, s1), v, hw), add(add(f.from, f.dir, s0), v, hw)]
}

/** Stairs whose top arrives on this level: their footprint is cut out of its floor. */
export function stairVoids(b: Building, levelId: string): Pt[][] {
  return b.details.filter(d => d.type === 'stair').map(d => stairPlan(b, d)).filter((s): s is StairPlan => !!s && s.top === levelId).map(s => s.footprint)
}
