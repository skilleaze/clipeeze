import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import * as THREE from 'three'
import type { Building } from './model'
import type { LightMode, ViewMode } from './viewer3d'
import { Viewer } from './viewer3d'
import { autoViews } from './renders'
import { download } from './api'
import { zipSync } from 'fflate'
import type { Sel, Size } from './edit'
import { copySel, deleteSel, exists, moveSel, resizeSel, rotateSel, selName, sizeOf } from './edit'

export interface View3DHandle { snapshot: (w?: number, h?: number) => string | null; topView: () => void; pose: () => ReturnType<Viewer['pose']> | null; isOrtho: () => boolean; viewLabel: () => string }

/** Wraps the three.js viewer: orbit and walk modes, roof and furniture switches. */
const View3D = forwardRef<View3DHandle, { building: Building; roof: boolean; furniture: boolean; maxLevel?: number; name?: string; onReady?: (thumb: string) => void; onChange?: (b: Building) => void; onUndo?: () => void; onRedo?: () => void }>(
  function View3D({ building, roof, furniture, maxLevel, name = 'sketcheaze', onReady, onChange, onUndo, onRedo }, ref) {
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
    // ---- Edit tool: pick, move, rotate, resize, copy, delete ----
    const [editing, setEditing] = useState(false)
    const [sel, setSel] = useState<Sel | null>(null)
    const [floor, setFloor] = useState('')
    const bRef = useRef(building); bRef.current = building
    const change = useRef(onChange); change.current = onChange
    const edit = (f: (b: Building) => Building) => { const n = f(bRef.current); if (n !== bRef.current) change.current?.(n) }
    const toggleEdit = () => { const on = !editing; setEditing(on); viewer.current?.setEditing(on); if (!on) setSel(null) }
    const del = () => { if (!sel) return; edit(b => deleteSel(b, sel)); viewer.current?.select(null) }
    const copy = () => { if (!sel) return; const [n, s2] = copySel(bRef.current, sel); change.current?.(n); setSel(s2); if (viewer.current) viewer.current.selected = s2 }
    useEffect(() => { if (sel && !exists(building, sel)) { setSel(null); viewer.current?.select(null, false) } }, [building, sel])
    useEffect(() => {
      const key = (e: KeyboardEvent) => {
        if ((e.target as HTMLElement)?.closest?.('input,textarea,select')) return
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); (e.shiftKey ? onRedo : onUndo)?.(); return }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); onRedo?.(); return }
        if (!editing || !sel) return
        const k = e.key, step = e.shiftKey ? 0.25 : 0.05
        if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); del() }
        else if (k.toLowerCase() === 'r') { e.preventDefault(); edit(b => rotateSel(b, sel, e.shiftKey ? -15 : 15)) }
        else if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'd') { e.preventDefault(); copy() }
        else if (k === 'Escape') { viewer.current?.select(null) }
        else if (viewer.current?.mode !== 'walk' && k.startsWith('Arrow')) {
          e.preventDefault()
          // Nudge on the plan relative to the screen: up moves away from the camera.
          const v = viewer.current, cam = v?.camera; if (!cam) return
          const f = new THREE.Vector3(); cam.getWorldDirection(f); f.y = 0; f.normalize()
          const r = new THREE.Vector3(-f.z, 0, f.x)
          const m = k === 'ArrowUp' ? f : k === 'ArrowDown' ? f.clone().negate() : k === 'ArrowRight' ? r : r.clone().negate()
          const ax = Math.abs(m.x) > Math.abs(m.z) ? [Math.sign(m.x), 0] : [0, -Math.sign(m.z)]
          edit(b => moveSel(b, sel, ax[0] * step, ax[1] * step))
        }
      }
      window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
    }) // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
      if (!box.current) return
      try {
        const v = new Viewer(box.current); viewer.current = v; (window as unknown as { __viewer?: Viewer }).__viewer = v
        v.onModeChange = setMode
        v.onSelect = setSel
        v.onLevel = setFloor
        v.onMoveSel = (s2, dx, dy) => { const n = moveSel(bRef.current, s2, dx, dy); change.current?.(n) }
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
          {onChange && <button className={editing ? 'on edit-on' : ''} onClick={toggleEdit} title="Pick any object to move, turn, resize, copy or delete it">✎ Edit</button>}
        </div>
        {editing && <EditBar building={building} sel={sel} walk={mode === 'walk'}
          onRotate={d => sel && edit(b => rotateSel(b, sel, d))}
          onSize={z => sel && edit(b => resizeSel(b, sel, z))}
          onMove={(dx, dy) => sel && edit(b => moveSel(b, sel, dx, dy))}
          onCopy={copy} onDelete={del} onDone={toggleEdit} onUndo={onUndo} onRedo={onRedo} />}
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
            <div className="hint">Drag to look · W A S D or arrow keys to move · walk up the stairs · click a door or curtain to open or close it</div>
            {building.levels.length > 1 && <div className="floorpad">
              <button onClick={() => viewer.current?.changeFloor(1)} title="Go to the floor above">▲ Upstairs</button>
              <span>{floor || viewer.current?.floorName() || building.levels[0].name}</span>
              <button onClick={() => viewer.current?.changeFloor(-1)} title="Go to the floor below">▼ Downstairs</button>
            </div>}
            <div className="pad">
              <button {...hold(1, 0)}>▲</button>
              <div><button {...hold(0, -1)}>◀</button><button {...hold(-1, 0)}>▼</button><button {...hold(0, 1)}>▶</button></div>
            </div>
          </>
          : <div className="hint">{editing ? 'Click an object to pick it · drag it to move · R to turn · Delete to remove · Ctrl+Z to undo' : 'Drag to orbit · right-drag or two fingers to pan · scroll or pinch to zoom · click a door or curtain to open or close it'}</div>}
      </div>
    )
  })
export default View3D

/** The edit bar: what is picked, and buttons and sizes to change it. */
function EditBar({ building, sel, walk, onRotate, onSize, onMove, onCopy, onDelete, onDone, onUndo, onRedo }: {
  building: Building; sel: Sel | null; walk: boolean
  onRotate: (deg: number) => void; onSize: (z: Size) => void; onMove: (dx: number, dy: number) => void
  onCopy: () => void; onDelete: () => void; onDone: () => void; onUndo?: () => void; onRedo?: () => void
}) {
  const size = sel ? sizeOf(building, sel) : {}
  const key = sel ? `${sel.kind}:${sel.id}:${size.w}:${size.d}:${size.h}` : ''
  const [z, setZ] = useState<Record<'w' | 'd' | 'h', string>>({ w: '', d: '', h: '' })
  useEffect(() => { setZ({ w: size.w != null ? String(size.w) : '', d: size.d != null ? String(size.d) : '', h: size.h != null ? String(size.h) : '' }) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (k: 'w' | 'd' | 'h') => { const v = Number(z[k]); if (z[k] !== '' && Number.isFinite(v) && v > 0 && v !== size[k]) onSize({ [k]: v }) }
  const field = (k: 'w' | 'd' | 'h', label: string) => sel && (size[k] != null || sel.kind === 'furniture' || (k === 'h' && sel.kind !== 'opening')) ? (
    <label>{label}<input inputMode="decimal" value={z[k]} placeholder="—" onChange={e => setZ(x => ({ ...x, [k]: e.target.value }))} onBlur={() => commit(k)} onKeyDown={e => { if (e.key === 'Enter') commit(k) }} />m</label>
  ) : null
  const n = 0.1
  return (
    <div className="editbar" onPointerDown={e => e.stopPropagation()}>
      {!sel ? <p className="eb-hint"><b>Edit</b> · click any object: furniture, plants, stairs, doors, windows, walls</p> : <>
        <b className="eb-name">{selName(building, sel)}</b>
        <div className="eb-group" title="Turn">
          <button onClick={() => onRotate(90)} title="Turn 90° left">⟲ 90°</button>
          <button onClick={() => onRotate(15)} title="Turn 15° left">⟲ 15°</button>
          <button onClick={() => onRotate(-15)} title="Turn 15° right">15° ⟳</button>
          <button onClick={() => onRotate(-90)} title="Turn 90° right">90° ⟳</button>
        </div>
        <div className="eb-group" title={sel.kind === 'opening' ? 'Slide along the wall' : 'Move 10 cm'}>
          {sel.kind === 'opening' ? <>
            <button onClick={() => { const o = building.openings.find(x => x.id === sel.id), w = o && building.walls.find(x => x.id === o.wall); if (w) { const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]); onMove(-(w.b[0] - w.a[0]) / L * n, -(w.b[1] - w.a[1]) / L * n) } }}>◀</button>
            <button onClick={() => { const o = building.openings.find(x => x.id === sel.id), w = o && building.walls.find(x => x.id === o.wall); if (w) { const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]); onMove((w.b[0] - w.a[0]) / L * n, (w.b[1] - w.a[1]) / L * n) } }}>▶</button>
          </> : <>
            <button onClick={() => onMove(-n, 0)} title="West 10 cm">←</button>
            <button onClick={() => onMove(0, n)} title="North 10 cm">↑</button>
            <button onClick={() => onMove(0, -n)} title="South 10 cm">↓</button>
            <button onClick={() => onMove(n, 0)} title="East 10 cm">→</button>
          </>}
        </div>
        <div className="eb-size">
          {field('w', sel.kind === 'wall' ? 'Length' : 'Width')}
          {sel.kind !== 'opening' && field('d', sel.kind === 'wall' ? 'Thick' : 'Depth')}
          {field('h', 'Height')}
        </div>
        <button onClick={onCopy} title="Copy (Ctrl+D)">⧉ Copy</button>
        <button className="danger" onClick={onDelete} title="Delete (Delete key)">🗑 Delete</button>
        {!walk && <span className="eb-tip">Drag it to move</span>}
      </>}
      <div className="eb-end">
        <button onClick={onUndo} title="Undo (Ctrl+Z)">↶</button>
        <button onClick={onRedo} title="Redo (Ctrl+Shift+Z)">↷</button>
        <button className="eb-done" onClick={onDone}>Done</button>
      </div>
    </div>
  )
}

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
