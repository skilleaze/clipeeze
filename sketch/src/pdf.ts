// Vector PDF of every floor plan (A3 landscape, one page per level).
import { jsPDF } from 'jspdf'
import { svg2pdf } from 'svg2pdf.js'
import type { Building } from './model'
import { SHEET, sheetSvg } from './sheet'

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
  doc.setProperties({ title: `${b.name} plans`, creator: 'Sketcheaze' })
  return doc.output('blob')
}
