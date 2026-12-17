import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Building } from './model'
import type { LightMode, ViewMode } from './viewer3d'
import { Viewer } from './viewer3d'

export interface View3DHandle { snapshot: () => string | null; topView: () => void; pose: () => ReturnType<Viewer['pose']> | null }

/** Wraps the three.js viewer: orbit and walk modes, roof and furniture switches. */
const View3D = forwardRef<View3DHandle, { building: Building; roof: boolean; furniture: boolean; maxLevel?: number; onReady?: (thumb: string) => void }>(
  function View3D({ building, roof, furniture, maxLevel, onReady }, ref) {
    const box = useRef<HTMLDivElement>(null)
    const viewer = useRef<Viewer | null>(null)
    const [mode, setMode] = useState<ViewMode>('orbit')
    const [light, setLight] = useState<LightMode>('day')
    const [err, setErr] = useState('')
    const keep = useRef(false)

    useEffect(() => {
      if (!box.current) return
      try {
        const v = new Viewer(box.current); viewer.current = v; (window as unknown as { __viewer?: Viewer }).__viewer = v
        v.onModeChange = setMode
      } catch { setErr('3D needs WebGL. Try a recent version of Chrome, Safari or Edge.') }
      return () => { viewer.current?.dispose(); viewer.current = null }
    }, [])
    useEffect(() => {
      const v = viewer.current; if (!v) return
      v.setModel(building, { roof: roof && v.mode !== 'walk', furniture, maxLevel, keepCamera: keep.current, ceilings: v.mode === 'walk' })
      keep.current = true
      if (onReady) { const t = setTimeout(() => { const s = viewer.current?.snapshot(); if (s) shrink(s).then(t => t && onReady(t)) }, 400); return () => clearTimeout(t) }
    }, [building, roof, furniture, maxLevel]) // eslint-disable-line react-hooks/exhaustive-deps

    useImperativeHandle(ref, () => ({ snapshot: () => viewer.current?.snapshot() ?? null, topView: () => viewer.current?.topView(), pose: () => viewer.current?.pose() ?? null }), [])
    const go = (m: ViewMode) => {
      const v = viewer.current; if (!v) return
      v.setMode(m)
      v.setModel(building, { roof: roof && m !== 'walk', furniture, maxLevel, keepCamera: true, ceilings: m === 'walk' })
    }
    const hold = (f: number, r: number) => ({
      onPointerDown: () => { if (viewer.current) viewer.current.touchMove = { f, r } },
      onPointerUp: () => { if (viewer.current) viewer.current.touchMove = { f: 0, r: 0 } },
      onPointerLeave: () => { if (viewer.current) viewer.current.touchMove = { f: 0, r: 0 } },
    })

    return (
      <div className="three">
        <div ref={box} className="three-canvas" />
        {err && <div className="three-err">{err}</div>}
        <div className="modes">
          <button className={mode === 'orbit' ? 'on' : ''} onClick={() => go('orbit')}>Orbit</button>
          <button className={mode === 'walk' ? 'on' : ''} onClick={() => go('walk')}>Walk</button>
        </div>
        <div className="modes lightmodes">
          {([['day', 'Day'], ['golden', 'Golden hour'], ['night', 'Night']] as const).map(([k, t]) => <button key={k} className={light === k ? 'on' : ''} onClick={() => { setLight(k); viewer.current?.setLight(k) }}>{t}</button>)}
        </div>
        {mode === 'walk'
          ? <>
            <div className="hint">Drag to look · W A S D or arrow keys to move · Shift to go faster</div>
            <div className="pad">
              <button {...hold(1, 0)}>▲</button>
              <div><button {...hold(0, -1)}>◀</button><button {...hold(-1, 0)}>▼</button><button {...hold(0, 1)}>▶</button></div>
            </div>
          </>
          : <div className="hint">Drag to orbit · right-drag or two fingers to pan · scroll or pinch to zoom</div>}
      </div>
    )
  })
export default View3D

function shrink(dataUrl: string): Promise<string> {
  return new Promise(resolve => {
    const src = new Image()
    src.onload = () => {
      const c = document.createElement('canvas'); c.width = 480; c.height = 300
      const ctx = c.getContext('2d'); if (!ctx) return resolve('')
      const k = Math.max(480 / src.width, 300 / src.height)
      ctx.drawImage(src, (480 - src.width * k) / 2, (300 - src.height * k) / 2, src.width * k, src.height * k)
      resolve(c.toDataURL('image/jpeg', 0.75))
    }
    src.onerror = () => resolve('')
    src.src = dataUrl
  })
}
