import { useEffect, useMemo, useRef, useState } from 'react'
import type { Building } from './model'
import { sheetSvg } from './sheet'

/** The A3 drawing sheet on screen, with pan, zoom and click-to-select. */
export default function PlanView({ building, level, selected, onSelect, furniture }: { building: Building; level: string; selected: string | null; onSelect: (ref: string | null) => void; furniture: boolean }) {
  const { svg } = useMemo(() => {
    const idx = [...building.levels].sort((x, y) => x.elevation - y.elevation).findIndex(l => l.id === level)
    return sheetSvg(building, level, { selected, furniture, drawingNo: `A-${101 + Math.max(0, idx)}` })
  }, [building, level, selected, furniture])
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)

  const fit = () => setView({ x: 0, y: 0, k: 1 })
  useEffect(fit, [level])

  useEffect(() => {
    const el = box.current; if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect(), mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2
      setView(v => {
        const k = Math.min(12, Math.max(0.5, v.k * Math.exp(-e.deltaY * 0.0015)))
        return { k, x: mx - (mx - v.x) * k / v.k, y: my - (my - v.y) * k / v.k }
      })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  // Two-finger pinch on touch screens.
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<number | null>(null)

  return (
    <div className="plan" ref={box}
      onPointerDown={e => { touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); drag.current = { x: e.clientX, y: e.clientY, moved: false }; (e.target as Element).setPointerCapture?.(e.pointerId) }}
      onPointerMove={e => {
        const t = touches.current
        if (t.has(e.pointerId)) t.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (t.size === 2) {
          const [a, b] = [...t.values()], d = Math.hypot(a.x - b.x, a.y - b.y)
          if (pinch.current) setView(v => ({ ...v, k: Math.min(12, Math.max(0.5, v.k * d / pinch.current!)) }))
          pinch.current = d; if (drag.current) drag.current.moved = true; return
        }
        const d = drag.current; if (!d) return
        const dx = e.clientX - d.x, dy = e.clientY - d.y
        if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true
        if (d.moved) { setView(v => ({ ...v, x: v.x + dx, y: v.y + dy })); d.x = e.clientX; d.y = e.clientY }
      }}
      onPointerUp={e => {
        touches.current.delete(e.pointerId); if (touches.current.size < 2) pinch.current = null
        const d = drag.current; drag.current = null
        if (d && !d.moved) {
          const ref = (e.target as Element).closest?.('[data-ref]')?.getAttribute('data-ref') ?? null
          onSelect(ref)
        }
      }}>
      <div className="paper" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }} dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="zoom">
        <button onClick={() => setView(v => ({ ...v, k: Math.min(12, v.k * 1.3) }))} title="Zoom in">+</button>
        <button onClick={() => setView(v => ({ ...v, k: Math.max(0.5, v.k / 1.3) }))} title="Zoom out">−</button>
        <button onClick={fit} title="Fit the sheet">Fit</button>
      </div>
    </div>
  )
}
