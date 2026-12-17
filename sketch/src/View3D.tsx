import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Building } from './model'
import type { LightMode, ViewMode } from './viewer3d'
import { Viewer } from './viewer3d'
import { autoViews } from './renders'
import { download } from './api'
import { zipSync } from 'fflate'

export interface View3DHandle { snapshot: (w?: number, h?: number) => string | null; topView: () => void; pose: () => ReturnType<Viewer['pose']> | null; isOrtho: () => boolean; viewLabel: () => string }

/** Wraps the three.js viewer: orbit and walk modes, roof and furniture switches. */
const View3D = forwardRef<View3DHandle, { building: Building; roof: boolean; furniture: boolean; maxLevel?: number; name?: string; onReady?: (thumb: string) => void }>(
  function View3D({ building, roof, furniture, maxLevel, name = 'sketcheaze', onReady }, ref) {
    const box = useRef<HTMLDivElement>(null)
    const viewer = useRef<Viewer | null>(null)
    const [mode, setMode] = useState<ViewMode>('orbit')
    const [light, setLight] = useState<LightMode>('day')
    const [err, setErr] = useState('')
    const [view, setView] = useState('free')
    const [menu, setMenu] = useState<'' | 'views' | 'save'>('')
    const [saving, setSaving] = useState('')
    const rooms = autoViews(building).filter(v => v.kind === 'interior')
    const EXT = [['persp-left', 'Perspective · front left'], ['persp-right', 'Perspective · front right'], ['front', 'Front elevation'], ['rear', 'Rear elevation'], ['left', 'Left elevation'], ['right', 'Right elevation'], ['aerial', 'Aerial view'], ['birds', "Bird's-eye (top)"]] as const
    const label = (id: string) => EXT.find(e => e[0] === id)?.[1] ?? rooms.find(r => r.id === id)?.label ?? '3D view'
    const pick = (id: string) => {
      const v = viewer.current; if (!v) return
      const walk = id.startsWith('room-')
      if (walk !== (v.mode === 'walk')) go(walk ? 'walk' : 'orbit')
      v.goView(id); setView(id); setMenu('')
    }
    const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    const toBytes = (url: string) => Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0))
    const saveOne = async (w: number, h: number) => {
      const v = viewer.current; if (!v) return
      setMenu(''); setSaving(`Rendering ${w} × ${h}…`)
      await new Promise(r => setTimeout(r, 30))
      try { const url = v.snapshot(w, h); download(new Blob([toBytes(url)], { type: 'image/jpeg' }), `${slug(name)}-${slug(label(view))}-${w}x${h}.jpg`) } finally { setSaving('') }
    }
    const saveAll = async () => {
      const v = viewer.current; if (!v) return
      setMenu('')
      const ids = [...EXT.map(e => e[0] as string), ...rooms.map(r => r.id)], files: Record<string, Uint8Array> = {}
      for (const [i, id] of ids.entries()) {
        setSaving(`Rendering view ${i + 1} of ${ids.length}…`)
        pick(id); await new Promise(r => setTimeout(r, 250))
        files[`${String(i + 1).padStart(2, '0')}-${slug(label(id))}.jpg`] = toBytes(v.snapshot(3840, 2160))
      }
      setSaving('Packing the ZIP…'); await new Promise(r => setTimeout(r, 30))
      download(new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }), `${slug(name)}-views-4k.zip`)
      setSaving('')
    }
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

    useImperativeHandle(ref, () => ({ snapshot: (w?: number, h?: number) => viewer.current?.snapshot(w, h) ?? null, topView: () => viewer.current?.topView(), pose: () => viewer.current?.pose() ?? null, isOrtho: () => !!viewer.current?.ortho, viewLabel: () => label(viewer.current?.view ?? 'free') }))
    const go = (m: ViewMode) => {
      const v = viewer.current; if (!v) return
      v.setMode(m); setView('free')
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
        <div className="viewbar">
          <div className="vb">
            <button className={menu === 'views' ? 'on' : ''} onClick={() => setMenu(m => m === 'views' ? '' : 'views')}>▦ {view === 'free' ? 'Views' : label(view)}</button>
            {menu === 'views' && <div className="vmenu">
              <p>Exterior</p>{EXT.map(([id, t]) => <button key={id} className={view === id ? 'on' : ''} onClick={() => pick(id)}>{t}</button>)}
              {rooms.length > 0 && <><p>Interior</p>{rooms.map(r => <button key={r.id} className={view === r.id ? 'on' : ''} onClick={() => pick(r.id)}>{r.label}</button>)}</>}
            </div>}
          </div>
          <div className="vb">
            <button className={menu === 'save' ? 'on' : ''} onClick={() => setMenu(m => m === 'save' ? '' : 'save')} disabled={!!saving}>⤓ {saving || 'Image'}</button>
            {menu === 'save' && <div className="vmenu">
              <p>This view</p>
              <button onClick={() => saveOne(1920, 1080)}>Full HD · 1920 × 1080</button>
              <button onClick={() => saveOne(3840, 2160)}>4K · 3840 × 2160</button>
              <button onClick={() => saveOne(6000, 4000)}>Print · 6000 × 4000</button>
              <p>Presentation set</p>
              <button onClick={saveAll}>All {EXT.length + rooms.length} views · 4K ZIP</button>
            </div>}
          </div>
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
