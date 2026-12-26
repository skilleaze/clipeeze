// High-resolution PNG of the plan sheets, drawn from the same sheet as the PDF (nothing changed or redrawn).
import { zipSync } from 'fflate'
import type { Building } from './model'
import { SHEET, sheetSvg } from './sheet'

const PX_W = 7016 // A3 at 425 dpi: every line and dimension stays sharp when zoomed or printed

async function sheetPng(svg: string): Promise<Blob> {
  const h = Math.round(PX_W * SHEET.h / SHEET.w)
  const sized = svg.replace(/width="[^"]*mm" height="[^"]*mm"/, `width="${PX_W}" height="${h}"`)
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }))
  try {
    const img = new Image(); img.decoding = 'sync'
    await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error('Could not draw the plan')); img.src = url })
    const c = document.createElement('canvas'); c.width = PX_W; c.height = h
    const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, PX_W, h); g.drawImage(img, 0, 0, PX_W, h)
    return await new Promise<Blob>((ok, bad) => c.toBlob(b => b ? ok(b) : bad(new Error('Could not make the image')), 'image/png'))
  } finally { URL.revokeObjectURL(url) }
}

/** One PNG for a single floor; a .zip with one PNG per floor when there are several. */
export async function planImages(b: Building, base: string): Promise<{ blob: Blob; name: string }> {
  const levels = [...b.levels].sort((x, y) => x.elevation - y.elevation)
  const pngs = []
  for (const [i, lv] of levels.entries()) {
    const { svg } = sheetSvg(b, lv.id, { drawingNo: `A-${101 + i}` })
    pngs.push({ name: `${base} ${lv.name || `Floor ${i + 1}`}.png`.replace(/[\\/:*?"<>|]/g, ' '), blob: await sheetPng(svg) })
  }
  if (pngs.length === 1) return pngs[0]
  const files: Record<string, Uint8Array> = {}
  for (const p of pngs) files[p.name] = new Uint8Array(await p.blob.arrayBuffer())
  return { blob: new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }), name: `${base} plans (PNG).zip` }
}
