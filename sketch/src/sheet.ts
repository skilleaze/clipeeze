// Lays a level's plan out on an A3 sheet with title block, north arrow and scale bar.
// Output is an SVG string in paper millimetres, used on screen and for the PDF.
import type { Building, Pt } from './model'
import { levelOf } from './model'
import type { Prim } from './plan2d'
import { planPrims } from './plan2d'

export const SHEET = { w: 420, h: 297 }
const MARGIN = 10, TB = 78 // title block width
const AREA = { x: MARGIN + 4, y: MARGIN + 4, w: SHEET.w - TB - MARGIN * 2 - 8, h: SHEET.h - MARGIN * 2 - 8 }
const SCALES = [20, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 1000]

export function primPoints(p: Prim): Pt[] {
  switch (p.k) {
    case 'poly': return p.pts
    case 'line': return [p.a, p.b]
    case 'arc': return [[p.c[0] - p.r, p.c[1] - p.r], [p.c[0] + p.r, p.c[1] + p.r]]
    case 'text': { const half = p.text.length * p.size * 0.3; return [[p.p[0] - half, p.p[1] - p.size], [p.p[0] + half, p.p[1] + p.size]] }
    case 'dim': return [p.a, p.b, [p.a[0] + p.off[0] * 1.5, p.a[1] + p.off[1] * 1.5], [p.b[0] + p.off[0] * 1.5, p.b[1] + p.off[1] * 1.5]]
  }
}
export function primBounds(prims: Prim[]) {
  const pts = prims.flatMap(primPoints)
  if (!pts.length) return { minX: 0, minY: 0, maxX: 10, maxY: 10 }
  return { minX: Math.min(...pts.map(p => p[0])), minY: Math.min(...pts.map(p => p[1])), maxX: Math.max(...pts.map(p => p[0])), maxY: Math.max(...pts.map(p => p[1])) }
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const n2 = (n: number) => Math.round(n * 100) / 100

export interface SheetOpts { selected?: string | null; furniture?: boolean; date?: string; drawingNo?: string }

export function sheetSvg(b: Building, levelId: string, opts: SheetOpts = {}) {
  // Every floor uses the same scale: the smallest that fits all of them.
  const fits = (lv: string) => {
    for (const s of SCALES) {
      const bb = primBounds(planPrims(b, lv, { furniture: opts.furniture, textScale: s / 1000 }))
      if ((bb.maxX - bb.minX) * 1000 / s <= AREA.w && (bb.maxY - bb.minY) * 1000 / s <= AREA.h) return s
    }
    return SCALES[SCALES.length - 1]
  }
  const scale = Math.max(...b.levels.map(l => fits(l.id)))
  const prims: Prim[] = planPrims(b, levelId, { furniture: opts.furniture, textScale: scale / 1000 })
  const bb = primBounds(prims)
  const k = 1000 / scale
  const ox = AREA.x + (AREA.w - (bb.maxX - bb.minX) * k) / 2, oy = AREA.y + (AREA.h - (bb.maxY - bb.minY) * k) / 2
  const P = (p: Pt): Pt => [n2(ox + (p[0] - bb.minX) * k), n2(oy + (bb.maxY - p[1]) * k)]
  const out: string[] = []
  const sel = opts.selected
  for (const p of prims) out.push(primSvg(p, P, k, sel))

  const level = levelOf(b, levelId)
  const title = `${level.name} plan`.toUpperCase()
  return {
    scale,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET.w} ${SHEET.h}" width="${SHEET.w}mm" height="${SHEET.h}mm" font-family="Helvetica, Arial, sans-serif">
<rect width="${SHEET.w}" height="${SHEET.h}" fill="#ffffff"/>
<rect x="${MARGIN}" y="${MARGIN}" width="${SHEET.w - MARGIN * 2}" height="${SHEET.h - MARGIN * 2}" fill="none" stroke="#1d2027" stroke-width="0.5"/>
<g stroke-linecap="square" stroke-linejoin="miter">${out.join('')}</g>
${titleBlock(b, title, scale, opts)}
</svg>`,
    /** Converts a screen point (paper mm) back to model metres. */
    toModel: (x: number, y: number): Pt => [bb.minX + (x - ox) / k, bb.maxY - (y - oy) / k],
  }
}

function primSvg(p: Prim, P: (p: Pt) => Pt, k: number, sel?: string | null): string {
  const ref = 'ref' in p && p.ref ? ` data-ref="${p.ref}"` : ''
  switch (p.k) {
    case 'poly': {
      const pts = p.pts.map(P).map(q => q.join(',')).join(' ')
      const selected = sel && p.ref === sel
      const fill = selected ? (p.layer === 'ROOMS' ? '#ffe7b8' : '#e08a1e') : p.fill ?? 'none'
      const stroke = p.layer.startsWith('WALLS') ? 'none' : p.stroke ?? (p.layer === 'ROOMS' ? 'none' : '#3a3f47')
      return `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${p.w ?? 0.13}"${p.dash ? ' stroke-dasharray="1.2 0.8"' : ''}${ref}/>`
    }
    case 'line': { const [a, b] = [P(p.a), P(p.b)]; return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${p.stroke ?? '#1d2027'}" stroke-width="${p.w ?? 0.18}"${p.dash ? ' stroke-dasharray="1.2 0.8"' : ''}/>` }
    case 'arc': {
      const c = P(p.c), r = n2(p.r * k)
      if (p.a1 - p.a0 >= 359.9) return `<circle cx="${c[0]}" cy="${c[1]}" r="${r}" fill="none" stroke="#3a3f47" stroke-width="${p.w ?? 0.13}"/>`
      const pt = (a: number) => P([p.c[0] + p.r * Math.cos(a * Math.PI / 180), p.c[1] + p.r * Math.sin(a * Math.PI / 180)])
      const s = pt(p.a0), e = pt(p.a1), large = ((p.a1 - p.a0 + 360) % 360) > 180 ? 1 : 0
      return `<path d="M${s[0]},${s[1]} A${r},${r} 0 ${large} 0 ${e[0]},${e[1]}" fill="none" stroke="#3a3f47" stroke-width="${p.w ?? 0.13}" stroke-dasharray="0.8 0.6"/>`
    }
    case 'text': {
      const q = P(p.p), size = n2(p.size * k)
      const attrs = `x="${q[0]}" y="${q[1]}" font-size="${size}" text-anchor="${p.anchor ?? 'start'}" font-weight="${p.weight ?? 400}" dominant-baseline="middle"${p.rot ? ` transform="rotate(${n2(-p.rot)} ${q[0]} ${q[1]})"` : ''}`
      // A white halo drawn first keeps labels readable over furniture (two elements, so PDF export keeps it).
      return `<text ${attrs} fill="#ffffff" stroke="#ffffff" stroke-width="${n2(size * 0.3)}" stroke-linejoin="round">${esc(p.text)}</text><text ${attrs} fill="${p.color ?? '#1d2027'}">${esc(p.text)}</text>`
    }
    case 'dim': {
      const a = P(p.a), b = P(p.b), a2 = P([p.a[0] + p.off[0], p.a[1] + p.off[1]]), b2 = P([p.b[0] + p.off[0], p.b[1] + p.off[1]])
      const ol = Math.hypot(a2[0] - a[0], a2[1] - a[1]) || 1
      const ux = (a2[0] - a[0]) / ol, uy = (a2[1] - a[1]) / ol // towards the dimension line
      const g = 1.2, over = 1.5
      const ext = (s: Pt, e: Pt) => `<line x1="${n2(s[0] + ux * g)}" y1="${n2(s[1] + uy * g)}" x2="${n2(e[0] + ux * over)}" y2="${n2(e[1] + uy * over)}"/>`
      const dx = b2[0] - a2[0], dy = b2[1] - a2[1], len = Math.hypot(dx, dy) || 1
      const tx = dx / len, ty = dy / len
      const tick = (q: Pt) => `<line x1="${n2(q[0] - (tx - ty) * 0.9)}" y1="${n2(q[1] - (ty + tx) * 0.9)}" x2="${n2(q[0] + (tx - ty) * 0.9)}" y2="${n2(q[1] + (ty + tx) * 0.9)}" stroke-width="0.3"/>`
      let ang = Math.atan2(dy, dx) * 180 / Math.PI
      if (ang > 90.5) ang -= 180
      if (ang <= -90.5) ang += 180
      const m: Pt = [(a2[0] + b2[0]) / 2 + ux * 1.4, (a2[1] + b2[1]) / 2 + uy * 1.4]
      const small = len < p.text.length * 1.3
      return `<g stroke="#3a3f47" stroke-width="0.13">${ext(a, a2)}${ext(b, b2)}<line x1="${n2(a2[0] - tx * 1.2)}" y1="${n2(a2[1] - ty * 1.2)}" x2="${n2(b2[0] + tx * 1.2)}" y2="${n2(b2[1] + ty * 1.2)}"/>${tick(a2)}${tick(b2)}</g><text x="${n2(m[0])}" y="${n2(m[1])}" font-size="${small ? 1.5 : 1.9}" text-anchor="middle" dominant-baseline="middle" fill="#1d2027" transform="rotate(${n2(ang)} ${n2(m[0])} ${n2(m[1])})">${esc(p.text)}</text>`
    }
  }
}

function titleBlock(b: Building, title: string, scale: number, opts: SheetOpts) {
  const x = SHEET.w - MARGIN - TB, y = MARGIN, h = SHEET.h - MARGIN * 2, cx = x + TB / 2
  const date = opts.date ?? new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  const row = (yy: number, label: string, value: string, size = 3.4) =>
    `<line x1="${x}" y1="${yy}" x2="${x + TB}" y2="${yy}" stroke="#1d2027" stroke-width="0.25"/><text x="${x + 4}" y="${yy + 4.5}" font-size="2" fill="#7a808a" letter-spacing="0.3">${esc(label.toUpperCase())}</text><text x="${x + 4}" y="${yy + 10}" font-size="${size}" font-weight="700" fill="#1d2027">${esc(value)}</text>`
  // Scale bar: 5 m in 1 m steps (or 10/20 m for small scales).
  const step = scale <= 50 ? 1 : scale <= 150 ? 1 : scale <= 300 ? 5 : 10
  const seg = step * 1000 / scale, n = 5
  const sbX = x + (TB - seg * n) / 2, sbY = y + h - 56
  let bar = ''
  for (let i = 0; i < n; i++) bar += `<rect x="${n2(sbX + i * seg)}" y="${sbY}" width="${n2(seg)}" height="1.6" fill="${i % 2 ? '#ffffff' : '#1d2027'}" stroke="#1d2027" stroke-width="0.2"/>`
  for (let i = 0; i <= n; i += n) bar += `<text x="${n2(sbX + i * seg)}" y="${sbY + 5}" font-size="2" text-anchor="middle">${i * step} m</text>`
  const notes = (b.notes ?? []).slice(0, 6)
  const noteText = notes.map((t, i) => `<text x="${x + 4}" y="${y + 120 + i * 4.2}" font-size="2.1" fill="#4a505a">${esc(`• ${t.length > 52 ? t.slice(0, 50) + '…' : t}`)}</text>`).join('')
  return `<g>
<rect x="${x}" y="${y}" width="${TB}" height="${h}" fill="#ffffff" stroke="#1d2027" stroke-width="0.5"/>
<g transform="translate(${x + 4} ${y + 5})"><rect width="10" height="10" rx="2.5" fill="#161C2B"/><path d="M2.4 3.6 L5 2.2 L7.6 3.6 M2.4 3.6 V6.4 L5 7.8 L7.6 6.4 V3.6 M2.4 3.6 L5 5 L7.6 3.6 M5 5 V7.8" fill="none" stroke="#F4EFE6" stroke-width="0.45" stroke-linejoin="round"/><path d="M2.4 3.6 L5 2.2 L7.6 3.6" fill="none" stroke="#C9A35E" stroke-width="0.6" stroke-linejoin="round"/><text x="13" y="7.3" font-size="5" font-weight="700" fill="#0E1119">Sketch<tspan fill="#B98A45">eaze</tspan></text></g>
${row(y + 20, 'Project', trim(b.name, 26), 4)}
${row(y + 35, 'Drawing', trim(title, 30))}
${row(y + 50, 'Scale', `1:${scale} @ A3`)}
${row(y + 65, 'Date', date)}
${row(y + 80, 'Drawing no.', opts.drawingNo ?? 'A-101')}
${row(y + 95, 'Units', 'Metres')}
<line x1="${x}" y1="${y + 110}" x2="${x + TB}" y2="${y + 110}" stroke="#1d2027" stroke-width="0.25"/>
${notes.length ? `<text x="${x + 4}" y="${y + 115}" font-size="2" fill="#7a808a" letter-spacing="0.3">NOTES</text>${noteText}` : ''}
<g transform="translate(${cx} ${y + h - 78})"><circle r="8" fill="none" stroke="#1d2027" stroke-width="0.3"/><path d="M0,-10 L3.2,4 L0,1.8 L-3.2,4 Z" fill="#1d2027"/><text y="-12" font-size="3" text-anchor="middle" font-weight="700">N</text></g>
${bar}
<text x="${cx}" y="${y + h - 40}" font-size="2" text-anchor="middle" fill="#7a808a">All dimensions in metres.</text>
<text x="${cx}" y="${y + h - 36}" font-size="2" text-anchor="middle" fill="#7a808a">Check all dimensions on site.</text>
<text x="${cx}" y="${y + h - 32}" font-size="2" text-anchor="middle" fill="#7a808a">Concept design, not for construction.</text>
<text x="${cx}" y="${y + h - 6}" font-size="2" text-anchor="middle" fill="#9aa0a8">sketcheaze.com</text>
</g>`
}
const trim = (s: string, n: number) => s.length > n ? s.slice(0, n - 1) + '…' : s
