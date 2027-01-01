// Vector PDF of every floor plan (A3 landscape, one page per level).
import { jsPDF } from 'jspdf'
import { svg2pdf } from 'svg2pdf.js'
import type { Building } from './model'
import { SHEET, sheetSvg } from './sheet'
import { colourSchedule, rgbOf } from './colours'

/** Colour schedule pages: a swatch, its code and material, and every place it is used. */
function colourPages(doc: jsPDF, b: Building, firstNo: number, newPage: boolean) {
  const X = 18, colW = 188, gap = 8, bottom = 279
  let no = firstNo, col = 0, y = 0
  const page = (add: boolean) => {
    if (add) doc.addPage('a3', 'landscape')
    doc.setDrawColor(20); doc.setLineWidth(0.5); doc.rect(8, 8, SHEET.w - 16, SHEET.h - 16)
    doc.setTextColor(20); doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text('COLOUR SCHEDULE', X, 22)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.text(`${b.name}   |   A-${no}`, SHEET.w - X, 22, { align: 'right' })
    doc.setFontSize(8.5); doc.setTextColor(110); doc.text('Codes are screen colours (HEX / RGB). Match paint and materials to a physical sample before ordering.', X, 28); no++; col = 0; y = 36
  }
  page(newPage)
  for (const c of colourSchedule(b)) {
    doc.setFontSize(9)
    const lines = c.places.flatMap(p => doc.splitTextToSize(`${p.area}: ${p.items.join(', ')}`, colW - 36) as string[]), h = Math.max(24, 12 + lines.length * 4.1 + 4)
    let from = 0
    while (from < lines.length || from === 0) {
      if (y + Math.min(h, 24) > bottom) { if (col === 0) { col = 1; y = 36 } else page(true) }
      const room = Math.max(1, Math.floor((bottom - y - 14) / 4.1)), part = lines.slice(from, from + room), x = X + col * (colW + gap)
      const [r, g, bl] = rgbOf(c.hex); doc.setFillColor(r, g, bl); doc.setDrawColor(150); doc.setLineWidth(0.2); doc.rect(x, y, 28, 18, 'FD')
      doc.setTextColor(20); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(c.hex + (from ? ' (continued)' : ''), x + 33, y + 4.5)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90); doc.text(`RGB ${c.rgb}${c.finishes.length ? '   |   ' + c.finishes.join(', ') : ''}`, x + 62 + (from ? 20 : 0), y + 4.5, { maxWidth: colW - 64 })
      doc.setTextColor(40); doc.text(part, x + 33, y + 10)
      y += Math.max(24, 12 + part.length * 4.1 + 4); from += room
    }
  }
}
export async function coloursPdf(b: Building): Promise<Blob> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3' })
  colourPages(doc, b, 901, false); doc.setProperties({ title: `${b.name} colours`, creator: 'Sketcheaze' })
  return doc.output('blob')
}

export async function planPdf(b: Building): Promise<Blob> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3' })
  const levels = [...b.levels].sort((x, y) => x.elevation - y.elevation)
  for (const [i, lv] of levels.entries()) {
    if (i) doc.addPage('a3', 'landscape')
    const { svg } = sheetSvg(b, lv.id, { drawingNo: `A-${101 + i}` })
    const el = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
    // svg2pdf needs the element in the page to measure text.
    const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:-99999px;top:0'
    host.appendChild(el); document.body.appendChild(host)
    try { await svg2pdf(el, doc, { x: 0, y: 0, width: SHEET.w, height: SHEET.h }) } finally { host.remove() }
  }
  colourPages(doc, b, 901, true)
  doc.setProperties({ title: `${b.name} plans`, creator: 'Sketcheaze' })
  return doc.output('blob')
}
