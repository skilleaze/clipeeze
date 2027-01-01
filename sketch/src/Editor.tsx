import { fileToPdf } from './upload'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AiImage } from './api'
import { ApiError, download, draft, fileName, fileToImage, shrinkImage, svgToPng, videoFrames } from './api'
import { captureViews, frontOf } from './renders'
import type { View as RView } from './renders'
import type { Building } from './model'
import { area, buildingBounds, fmt, netPolygon, normalize, polygonArea, round, setWallLength, wallLength } from './model'
import type { Message, Project } from './store'
import { copyProject, newId, saveProject } from './store'
import { SaveDialog } from './Projects'
import PlanView from './PlanView'
import View3D from './View3D'
import type { View3DHandle } from './View3D'
import { sheetSvg } from './sheet'
import { designIssues } from './lint'
import RenderPanel from './RenderPanel'
import { dxfToImage, isDxf, isModel, modelToImages } from './cadImport'
import { colourSchedule, coloursCsv } from './colours'
import { saveModel } from './cloud'
import type { Listener } from './voice'
import { canListen, listen, speak, stopSpeaking } from './voice'

// Retry once: a dropped connection can fail a single load.
const once = <T,>(f: () => Promise<T>) => () => f().catch(() => new Promise<T>((ok, bad) => setTimeout(() => f().then(ok, bad), 800)))
const LAZY = {
  pdf: once(() => import('./pdf')), planImage: once(() => import('./planImage')), dxf: once(() => import('./dxf')),
  export3d: once(() => import('./export3d')), ifc: once(() => import('./ifc')),
}

export interface Start { sketch?: string; prompt?: string }
interface Attachment { id: string; role: AiImage['role']; data: string; name: string; video?: boolean; note?: string; cad?: string; file?: File }

const SUGGESTIONS = [
  'Make the 3D realistic: add columns, bands, balconies, steps, real finishes and the garden, wall and gate',
  'Add a second floor with 3 bedrooms and a family lounge',
  'Make the front facade full height glass',
  'Change the roof to a hip roof with grey tiles',
  'Add a swimming pool and garden in the back',
  'Add a double garage on the east side',
  'Make the kitchen open plan with an island',
  'Modern white villa with wood accents',
]

export default function Editor({ initial, start, signedIn, onSaved, onNeed, onCharged, onOpenCopy }: {
  initial: Project; start?: Start; signedIn: boolean; onSaved: () => void; onNeed: (code: string) => void; onCharged: () => void; onOpenCopy: (p: Project) => void
}) {
  const [p, setP] = useState<Project>(initial)
  const [redo, setRedo] = useState<Building[]>([])
  const [tab, setTab] = useState<'plan' | '3d' | 'render'>(initial.building ? '3d' : 'plan')
  const [level, setLevel] = useState(initial.building?.levels[0]?.id ?? 'L1')
  const [cut, setCut] = useState<string>('all')
  const [sel, setSel] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [atts, setAtts] = useState<Attachment[]>([])
  const [busy, setBusy] = useState<number | null>(null)
  const [roof, setRoof] = useState(true)
  const [furniture, setFurniture] = useState(true)
  const [menu, setMenu] = useState(false)
  const [sheet, setSheet] = useState(!initial.building)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(initial.building ? initial.updatedAt : null)
  const view3d = useRef<View3DHandle>(null)
  const chat = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | null>(null)
  const b = p.building

  // Save whenever the project changes.
  useEffect(() => { if (p.building || p.messages.length) { saveProject(p); onSaved(); setSavedAt(Date.now()) } }, [p]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!menu) return
    const close = (e: PointerEvent) => { if (!(e.target as Element).closest?.('.dl')) setMenu(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc) }
  }, [menu])
  const msgCount = p.messages.length
  const seen = useRef(msgCount)
  useEffect(() => { if (msgCount <= seen.current) return; seen.current = msgCount; if ( window.matchMedia('(max-width: 900px)').matches && p.messages[msgCount - 1]?.role !== 'user') setSheet(true) }, [msgCount]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { chat.current?.scrollTo({ top: chat.current.scrollHeight, behavior: 'smooth' }) }, [p.messages.length, busy !== null])
  useEffect(() => { if (b && !b.levels.some(l => l.id === level)) setLevel(b.levels[0].id) }, [b, level])
  useEffect(() => { if (note) { const t = setTimeout(() => setNote(''), 3500); return () => clearTimeout(t) } }, [note])

  // A small picture of the plan for the projects list, until the 3D view provides one.
  useEffect(() => {
    if (!b || p.thumb) return
    const t = setTimeout(() => planThumb(b).then(thumb => thumb && setP(x => x.thumb ? x : { ...x, thumb })), 600)
    return () => clearTimeout(t)
  }, [b]) // eslint-disable-line react-hooks/exhaustive-deps

  // Start straight away when opened from the home page with a sketch or a description.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || !start || (!start.sketch && !start.prompt)) return
    started.current = true
    run(start.prompt || '', start.sketch ? [{ id: newId(), role: 'sketch', data: start.sketch, name: 'sketch' }] : [])
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const say = (m: Omit<Message, 'id' | 'at'>) => setP(x => ({ ...x, messages: [...x.messages, { ...m, id: newId(), at: Date.now() }], updatedAt: Date.now() }))
  const commit = (next: Building, rename?: string) => {
    setP(x => ({ ...x, building: x.named ? { ...next, name: x.name } : next, versions: x.building ? [...x.versions, x.building].slice(-20) : x.versions, name: x.named ? x.name : rename ?? x.name, updatedAt: Date.now() }))
    setRedo([])
  }

  async function run(prompt: string, images: Attachment[]) {
    if (busy !== null) return
    const sketch = images.find(i => i.role === 'sketch')
    say({ role: 'user', text: prompt || (sketch ? 'Convert my sketch into a measured plan.' : 'Use these references.'), images: images.filter(i => !i.video || i.role === 'frame').slice(0, 4).map(i => i.data.startsWith('data:application/pdf') ? 'data:application/pdf;base64,' : i.data) })
    setBusy(0)
    const ctrl = new AbortController(); abort.current = ctrl
    try {
      const history = p.messages.filter(m => m.role === 'user').map(m => m.text).slice(-6)
      const notes = images.map(i => i.note).filter(Boolean)
      const out = await draft({ prompt: notes.length ? `${prompt || (sketch ? 'Convert my drawing into a measured plan.' : 'Use these references.')}\n\n${notes.join('\n\n')}` : prompt, images: images.map(({ role, data }) => ({ role, data })), building: sketch ? undefined : p.building ?? undefined, history }, s => setBusy(s), ctrl.signal)
      const next = normalize(out.building)
      if (p.building || p.named) next.name = p.name
      if (!next.walls.length) throw new ApiError("Claude couldn't find any walls. Try a clearer, straight-on photo of the sketch.")
      const firstTime = !p.building
      commit(next, firstTime && next.name && next.name !== 'Untitled project' ? next.name : undefined)
      say({ role: 'ai', text: out.summary || 'Done.', assumptions: out.assumptions })
      if (firstTime) setTab('plan')
      onCharged()
      // Keep the originals, then check the model against them and fix any differences.
      // Then check it (against the originals when there are any, otherwise against the brief) and fix what's wrong or missing.
      const originals = images.filter(i => i.role === 'sketch' || (firstTime && i.role === 'reference')).map(i => i.data).filter(d => d.length < 4_000_000)
      if (firstTime) {
        const sources = originals.length ? await Promise.all(originals.slice(0, 3).map(d => shrinkImage(d, 1400))) : []
        if (sources.length) setP(x => ({ ...x, sources }))
        setP(x => ({ ...x, brief: prompt || x.brief }))
        await check(next, sources, ctrl.signal, prompt)
      }
    } catch (e) {
      const err = e as ApiError
      if (err.code === 'signin' || err.code === 'credit' || err.code === 'plan' || err.code === 'topping_up') onNeed(err.code)
      if (err.message !== 'Cancelled.') say({ role: 'error', text: err.message })
    } finally { setBusy(null); abort.current = null }
  }

  /** Compares the model's own plan and 3D with the user's original upload and fixes every difference. */
  async function check(model: Building, sources: string[], signal?: AbortSignal, brief = p.brief ?? '') {
    say({ role: 'ai', text: sources.length ? 'Checking the model against your original…' : 'Checking the design: layout, sizes, finishes and every detail…' })
    setBusy(0)
    try {
      const levels = [...model.levels].sort((x, y) => x.elevation - y.elevation).slice(0, 3)
      const plans = await Promise.all(levels.map(l => svgToPng(sheetSvg(model, l.id, { furniture: true }).svg)))
      const bb = model.walls.reduce((a, w) => ({ x0: Math.min(a.x0, w.a[0], w.b[0]), x1: Math.max(a.x1, w.a[0], w.b[0]), y0: Math.min(a.y0, w.a[1], w.b[1]), y1: Math.max(a.y1, w.a[1], w.b[1]) }), { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity })
      const f = frontOf(model), cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2, span = Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0), H = Math.max(...model.levels.map(l => l.elevation + l.height))
      const d = span * 1.25 + 6
      const views: RView[] = [
        { id: 'front', label: 'Front', kind: 'exterior', pos: [cx + f[0] * d, cy + f[1] * d, Math.max(1.7, H * 0.45)], target: [cx, cy, H * 0.45], fov: 45 },
        { id: 'corner', label: 'Corner', kind: 'exterior', pos: [cx + f[0] * d * 0.75 + f[1] * d * 0.6, cy + f[1] * d * 0.75 - f[0] * d * 0.6, H + span * 0.4], target: [cx, cy, H * 0.35], fov: 45 },
      ]
      const shots = captureViews(model, views, 1280, 720, 'day', false)
      const result = [...plans, shots.front, shots.corner].filter(Boolean).map(data => ({ role: 'result' as const, data }))
      const issues = designIssues(model, brief)
      const out = await draft({ prompt: 'CHECK', check: true, quality: 'best', building: model, brief, issues, images: [...sources.map(data => ({ role: 'sketch' as const, data })), ...result] }, s => setBusy(s), signal)
      const fixed = normalize(out.building)
      fixed.name = model.name
      if (JSON.stringify(fixed) !== JSON.stringify(normalize(model)) && fixed.walls.length) { commit(fixed); say({ role: 'ai', text: out.summary || (sources.length ? 'Corrected the model to match your original.' : 'Refined the design.'), assumptions: out.assumptions }) }
      else say({ role: 'ai', text: out.summary || (sources.length ? 'Checked: the model matches your original.' : 'Checked: the design is ready.') })
      onCharged()
    } catch (e) {
      const err = e as ApiError
      if (err.message !== 'Cancelled.') say({ role: 'error', text: `The check didn't finish: ${err.message}` })
    } finally { setBusy(null) }
  }

  const send = () => {
    const t = text.trim()
    if (!t && !atts.length) return
    if (!b && !atts.some(a => a.role === 'sketch') && !t) return
    run(t, atts); setText(''); setAtts([])
  }

  const addFiles = async (files: FileList | null) => {
    if (!files) return
    for (const f of Array.from(files).slice(0, 6)) {
      try {
        if (isDxf(f) || isModel(f)) {
          setNote(`Reading ${f.name}…`)
          const out = isDxf(f) ? await dxfToImage(f) : await modelToImages(f)
          const role = (b ? 'reference' : 'sketch') as AiImage['role'], kind = isDxf(f) ? 'DXF' : '3D'
          setAtts(a => [...a, ...out.images.map((d, i) => ({ id: newId(), role, data: d, name: f.name, note: i === 0 ? out.note : undefined, cad: kind, file: i === 0 && isModel(f) ? f : undefined }))].slice(0, 8))
          setNote('')
        } else if (f.type.startsWith('video/')) {
          const frames = await videoFrames(f)
          setAtts(a => [...a, ...frames.map(d => ({ id: newId(), role: 'frame' as const, data: d, name: f.name, video: true }))].slice(0, 8))
        } else if (f.type.startsWith('image/')) {
          const d = await fileToImage(f, b ? 1280 : 2000)
          setAtts(a => [...a, { id: newId(), role: (b ? 'reference' : 'sketch') as AiImage['role'], data: d, name: f.name }].slice(0, 8))
        } else if (f.type === 'application/pdf') {
          const d = await fileToPdf(f)
          setAtts(a => [...a, { id: newId(), role: (b ? 'reference' : 'sketch') as AiImage['role'], data: d, name: f.name }].slice(0, 8))
        }
      } catch (e) { setNote((e as Error).message) }
    }
  }

  // A GLB of a car can stand in the scene itself: it replaces the first car, or is parked in front of the house.
  const [placing, setPlacing] = useState(false)
  const placeCar = async () => {
    const f = atts.find(a => a.file)?.file; if (!f || !b) return
    setPlacing(true); setNote(`Saving ${f.name}…`)
    try {
      const url = await saveModel(f, p.id)
      patch(x => {
        const i = x.details.findIndex(d => d.type === 'car')
        if (i >= 0) return { ...x, details: x.details.map((d, j) => j === i ? { ...d, model: url } : d) }
        const bb = buildingBounds(x)
        return { ...x, details: [...x.details, { id: `car_${newId()}`, type: 'car' as const, level: x.levels[0].id, at: [(bb.minX + bb.maxX) / 2, bb.minY - 5] as [number, number], rotation: -90, model: url }] }
      })
      setAtts(a => a.filter(y => y.name !== f.name)); setNote('Your car model is in the 3D view. If it faces the wrong way, ask to turn the car 180 degrees.'); setTab('3d')
    } catch (e) { setNote((e as Error).message) } finally { setPlacing(false) }
  }

  // ---- Dropping, pasting, dictating and talking ----
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const addRef2 = useRef(addFiles); addRef2.current = addFiles
  // Drop files anywhere on the page (chat, plan or 3D): they are attached to the next message.
  const busyRef = useRef(busy); busyRef.current = busy
  useEffect(() => {
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); dragDepth.current++; setDragging(true) }
    const over = (e: DragEvent) => { if (files(e)) e.preventDefault() }
    const leave = (e: DragEvent) => { if (!files(e)) return; if (--dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false) } }
    const drop = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); dragDepth.current = 0; setDragging(false); if (busyRef.current === null && e.dataTransfer) addRef2.current(e.dataTransfer.files) }
    window.addEventListener('dragenter', enter); window.addEventListener('dragover', over); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop) }
  }, [])
  const onPaste = (e: React.ClipboardEvent) => {
    const files = e.clipboardData?.files
    if (files?.length) { e.preventDefault(); addFiles(files) }
  }
  // Dictation: the mic button writes what you say into the box.
  const [dictating, setDictating] = useState(false)
  const dict = useRef<Listener | null>(null)
  const toggleDictate = () => {
    if (dict.current) { dict.current.stop(); dict.current = null; setDictating(false); return }
    if (!canListen()) { setNote('Voice typing needs Chrome, Edge or Safari.'); return }
    const before = text.trim()
    dict.current = listen({
      onText: (f, i) => setText([before, f, i].filter(Boolean).join(' ')),
      onError: m => { setNote(m); dict.current = null; setDictating(false) },
      onEnd: () => { dict.current = null; setDictating(false) },
    })
    setDictating(!!dict.current)
  }
  // Voice mode: talk, and it answers out loud, like a call. You speak, it sends after a short pause,
  // reads the answer to you, then listens again.
  const [voice, setVoice] = useState<null | 'listening' | 'thinking' | 'speaking'>(null)
  const [heard, setHeard] = useState('')
  const vListen = useRef<Listener | null>(null), vTimer = useRef(0), spokenUpTo = useRef(0), voiceOn = useRef(false)
  const sendRef = useRef<(t: string) => void>(() => {}); sendRef.current = (t: string) => { run(t, atts); setAtts([]) }
  const startListening = () => {
    if (!voiceOn.current) return
    setHeard(''); setVoice('listening')
    vListen.current?.stop()
    vListen.current = listen({
      onText: (f, i) => {
        const all = [f, i].filter(Boolean).join(' ')
        setHeard(all)
        clearTimeout(vTimer.current)
        // A pause of about 1.6 s ends your turn.
        if (all) vTimer.current = window.setTimeout(() => {
          vListen.current?.stop(); vListen.current = null
          if (/^(stop|end|exit|goodbye|bye)( voice| voice mode)?[.!]?$/i.test(all.trim())) { endVoice(); return }
          setVoice('thinking'); speak('On it.'); sendRef.current(all)
        }, 1600)
      },
      onError: m => { setNote(m); endVoice() },
    })
    if (!vListen.current) { setNote('Voice mode needs Chrome, Edge or Safari.'); endVoice() }
  }
  const startVoice = () => {
    if (!canListen()) { setNote('Voice mode needs Chrome, Edge or Safari.'); return }
    dict.current?.stop(); voiceOn.current = true; spokenUpTo.current = p.messages.length
    startListening()
  }
  const endVoice = () => { voiceOn.current = false; clearTimeout(vTimer.current); vListen.current?.stop(); vListen.current = null; stopSpeaking(); setVoice(null); setHeard('') }
  const interrupt = () => { stopSpeaking(); startListening() }
  // Paste works anywhere on the page, not only in the box.
  const addRef = useRef(addFiles); addRef.current = addFiles
  useEffect(() => {
    const h = (e: ClipboardEvent) => { if ((e.target as HTMLElement)?.closest?.('aside.side, input, textarea')) return; const f = e.clipboardData?.files; if (f?.length) { e.preventDefault(); addRef.current(f) } }
    document.addEventListener('paste', h); return () => document.removeEventListener('paste', h)
  }, [])
  useEffect(() => () => { voiceOn.current = false; vListen.current?.stop(); dict.current?.stop(); stopSpeaking() }, [])
  // When the answer arrives, read it out, then listen again.
  useEffect(() => {
    if (!voiceOn.current || voice !== 'thinking' || busy !== null) return
    const fresh = p.messages.slice(spokenUpTo.current).filter(m => m.role === 'ai' || m.role === 'error')
    if (!fresh.length) return
    spokenUpTo.current = p.messages.length
    setVoice('speaking')
    speak(fresh.map(m => m.text).join(' '), () => { if (voiceOn.current) startListening() })
  }, [busy, p.messages, voice]) // eslint-disable-line react-hooks/exhaustive-deps

  const undo = () => setP(x => { const prev = x.versions[x.versions.length - 1]; if (!prev) return x; if (x.building) setRedo(r => [...r, x.building!]); return { ...x, building: prev, versions: x.versions.slice(0, -1), updatedAt: Date.now() } })
  const redoIt = () => { const next = redo[redo.length - 1]; if (!next) return; setRedo(r => r.slice(0, -1)); setP(x => ({ ...x, versions: x.building ? [...x.versions, x.building] : x.versions, building: next, updatedAt: Date.now() })) }

  const levelIdx = b ? Math.max(0, [...b.levels].sort((x, y) => x.elevation - y.elevation).findIndex(l => l.id === level)) : 0
  const cutIdx = cut === 'all' || !b ? -1 : [...b.levels].sort((x, y) => x.elevation - y.elevation).findIndex(l => l.id === cut)
  const sortedLevels = useMemo(() => b ? [...b.levels].sort((x, y) => x.elevation - y.elevation) : [], [b])

  const [colours, setColours] = useState(false)
  // ---- downloads ----
  const base = fileName(p.name)
  // The download tools load on demand. Load them as soon as the editor is idle, so a new version of the site
  // published while this tab is open cannot leave them missing ("Failed to fetch dynamically imported module").
  useEffect(() => {
    const t = setTimeout(() => { for (const m of Object.values(LAZY)) m().catch(() => {}) }, 3000)
    return () => clearTimeout(t)
  }, [])
  const exportAs = async (kind: string) => {
    setMenu(false)
    if (!b) return
    try {
      if (kind === 'pdf') { setNote('Preparing PDF…'); const { planPdf } = await LAZY.pdf(); download(await planPdf(b), `${base} plans.pdf`); setNote('') }
      if (kind === 'colours') { setNote('Preparing colour schedule…'); const { coloursPdf } = await LAZY.pdf(); download(await coloursPdf(b), `${base} colours.pdf`); setNote('') }
      if (kind === 'colourscsv') download(new Blob([coloursCsv(b)], { type: 'text/csv' }), `${base} colours.csv`)
      if (kind === 'planpng') { setNote('Preparing high-resolution images…'); const { planImages } = await LAZY.planImage(); const r = await planImages(b, base); download(r.blob, r.name); setNote('') }
      if (kind === 'dxf') { const { planDxf } = await LAZY.dxf(); download(new Blob([planDxf(b)], { type: 'application/dxf' }), `${base}.dxf`) }
      if (kind === 'svg') download(new Blob([sheetSvg(b, level).svg], { type: 'image/svg+xml' }), `${base} ${sortedLevels[levelIdx]?.name ?? ''}.svg`)
      if (kind === 'dae') { const { exportDAE } = await LAZY.export3d(); download(exportDAE(b), `${base}.dae`) }
      if (kind === 'glb') { const { exportGLB } = await LAZY.export3d(); download(await exportGLB(b), `${base}.glb`) }
      if (kind === 'ifc') { const { exportIFC } = await LAZY.ifc(); download(exportIFC(b), `${base}.ifc`) }
      if (kind === 'json') download(new Blob([JSON.stringify(b, null, 2)], { type: 'application/json' }), `${base}.sketcheaze.json`)
      if (kind === 'png') { const s = view3d.current?.snapshot(); if (s) { const blob = await (await fetch(s)).blob(); download(blob, `${base} 3D view.jpg`) } else setNote('Open the 3D view first.') }
    } catch (e) {
      const msg = (e as Error).message || ''
      // This tab is older than the site: reload it (the project is saved) and the download works.
      if (/dynamically imported module|Importing a module script failed|error loading dynamically/i.test(msg)) {
        setNote('Sketcheaze was just updated. Reloading the page, then press Download again…')
        setTimeout(() => location.reload(), 1800)
      } else setNote(`Download failed: ${msg}`)
    }
  }

  const renderThisView = () => {
    const h = view3d.current, pose = h?.pose(); if (!h || !pose) return
    const n = (p.customViews?.length ?? 0) + 1
    // Elevations and the bird's-eye view are orthographic: keep the exact image to render from.
    const ortho = h.isOrtho()
    const v = { id: `custom-${newId()}`, label: ortho ? `${h.viewLabel()} ${n}` : `My view ${n}`, kind: 'custom' as const, ...pose, ...(ortho ? { ortho: true, image: h.snapshot(1536, 864) ?? undefined } : {}) }
    setP(x => ({ ...x, customViews: [v, ...(x.customViews ?? [])], updatedAt: Date.now() }))
    setTab('render')
  }

  // ---- selection ----
  const wall = b && sel ? b.walls.find(w => w.id === sel) : null
  const room = b && sel ? b.rooms.find(r => r.id === sel) : null
  const patch = (fn: (x: Building) => Building) => { if (b) commit(normalize(fn(b))) }

  return (
    <div className="editor">
      <aside className={sheet ? 'side open' : 'side'} onPaste={onPaste}>
        {dragging && createPortal(<div className="dropzone"><div><b>Drop to attach</b><span>Images, GIFs, PDF plans, DXF drawings, GLB models and videos</span></div></div>, document.body)}

        <button className="handle" onClick={() => setSheet(o => !o)} aria-expanded={sheet}>
          <i />
          <span>{busy !== null ? <><span className="dots"><i /><i /><i /></span> {b ? 'Updating the design' : 'Drawing your plan'}… {busy > 0 ? `${busy}s` : ''}</> : <><b>Chat</b> · {p.messages.length ? `${p.messages.length} message${p.messages.length > 1 ? 's' : ''}` : 'ask for a plan or a change'}</>}</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="m6 15 6-6 6 6" /></svg>
        </button>
        <div className="convo">
        <div className="proj">
          <input className="name" value={p.name} onChange={e => { const name = e.target.value.slice(0, 60); setP(x => ({ ...x, name, named: true, building: x.building ? { ...x.building, name } : x.building, updatedAt: Date.now() })) }} aria-label="Project name" title="Click to rename" />
          {savedAt && <span className="saved" title="Your work saves automatically">✓ Saved</span>}
          <button className="primary sm save" onClick={() => setSaving(true)} disabled={!b && !p.messages.length}>Save</button>
        </div>
        <div className="chat" ref={chat}>
          {!p.messages.length && !b && (
            <div className="empty">
              <b>Start your project</b>
              <p>Upload a photo of your sketch with the paperclip, or describe the building you want.</p>
            </div>
          )}
          {p.messages.map(m => (
            <div key={m.id} className={`msg ${m.role}`}>
              {m.images?.length ? <div className="imgs">{m.images.map((s, i) => s.startsWith('data:application/pdf') ? <span key={i} className="pdfchip">PDF</span> : <img key={i} src={s} alt="" />)}</div> : null}
              <p>{m.text}</p>
              {m.assumptions?.length ? <details><summary>What I assumed ({m.assumptions.length})</summary><ul>{m.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></details> : null}
            </div>
          ))}
          {busy !== null && (
            <div className="msg ai working">
              <span className="dots"><i /><i /><i /></span>
              <p>{b ? 'Updating the design' : 'Reading your sketch and drawing the plan'}… {busy > 0 ? `${busy}s` : ''}</p>
              <p className="fine">{b ? 'Usually 30–90 seconds.' : 'Usually 1–3 minutes for a full plan.'}</p>
              <button className="link" onClick={() => abort.current?.abort()}>Stop waiting</button>
            </div>
          )}
        </div>
        {b && busy === null && <div className="chips"><button className="chk" onClick={() => { setSheet(false); check(b, p.sources ?? []) }}>{p.sources?.length ? '✓ Check against my original' : '✓ Check and refine the design'}</button>{SUGGESTIONS.slice(0, 4).map(s => <button key={s} onClick={() => { setText(s); setSheet(false) }}>{s}</button>)}</div>}
        </div>
        {voice ? <div className="composer voicebar">
          <div className={`vb-wave ${voice}`}><i /><i /><i /><i /><i /></div>
          <div className="vb-text">
            <b>{voice === 'listening' ? (heard ? 'Listening…' : "Listening. Go ahead.") : voice === 'thinking' ? (busy !== null ? `Working on it${busy ? ` · ${busy}s` : '…'}` : 'Thinking…') : 'Speaking'}</b>
            {heard && <span>{heard}</span>}
            {atts.length > 0 && <span className="fine">{atts.length} attachment{atts.length > 1 ? 's' : ''} will go with what you say</span>}
          </div>
          {voice === 'speaking' && <button className="ghost sm" onClick={interrupt}>Interrupt</button>}
          <button className="vb-end" onClick={endVoice} title="End voice mode" aria-label="End voice mode">✕</button>
        </div> : <div className="composer">
          {atts.length > 0 && <div className="atts">{atts.map(a => (
            <span key={a.id} className="att">{a.data.startsWith('data:application/pdf') ? <span className="pdfchip">PDF</span> : <img src={a.data} alt="" />}<em>{a.cad ?? (a.role === 'sketch' ? 'Sketch' : a.role === 'frame' ? 'Video' : 'Reference')}</em><button onClick={() => setAtts(x => x.filter(y => y.id !== a.id))}>×</button></span>
          ))}</div>}
          {b && atts.some(a => a.file) && <button className="ghost sm usecar" disabled={busy !== null || placing} onClick={placeCar}>{placing ? 'Placing the car…' : 'Use this 3D model as the car'}</button>}
          <textarea value={text} onChange={e => setText(e.target.value)} rows={3} disabled={busy !== null}
            placeholder={b ? 'Ask for a change: "move the kitchen to the back", "make bedroom 2 bigger", or add reference photos…' : 'Describe the building, or attach your sketch…'}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
          <div className="row">
            <button className="icon" title="Attach a sketch, reference photo or video" onClick={() => file.current?.click()} disabled={busy !== null}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 11.5 12.5 20a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8" /></svg>
            </button>
            <input ref={file} type="file" accept="image/*,video/*,application/pdf,.dxf,.glb,.gltf,.gif" multiple hidden onChange={e => { addFiles(e.target.files); e.target.value = '' }} />
            <button className={dictating ? 'icon mic on' : 'icon mic'} title={dictating ? 'Stop voice typing' : 'Voice typing: speak and it writes'} onClick={toggleDictate} disabled={busy !== null}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
            </button>
            <button className="icon talk" title="Voice mode: talk to Sketcheaze and hear the answers" onClick={startVoice}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" /></svg>
            </button>
            <span className="fine">{dictating ? 'Listening… speak now' : 'Drop images, PDFs, DXF or GLB files here'}</span>
            <div className="grow" />
            <button className="primary" onClick={send} disabled={busy !== null || (!text.trim() && !atts.length)}>{b ? 'Apply' : 'Draw plan'}</button>
          </div>
        </div>}
      </aside>

      <section className="stage">
        <div className="bar">
          <div className="seg">
            <button className={tab === 'plan' ? 'on' : ''} onClick={() => setTab('plan')}>2D Plan</button>
            <button className={tab === '3d' ? 'on' : ''} onClick={() => setTab('3d')}>3D</button>
            <button className={tab === 'render' ? 'on' : ''} onClick={() => b && setTab('render')} disabled={!b}>Renders</button>
          </div>
          <div className="tools">
          {b && sortedLevels.length > 1 && tab === 'plan' && <div className="seg levels">{sortedLevels.map(l => <button key={l.id} className={l.id === level ? 'on' : ''} onClick={() => setLevel(l.id)}>{l.name}</button>)}</div>}
          {b && sortedLevels.length > 1 && tab === '3d' && <div className="seg levels" title="Show the building up to this floor">
            <button className={cut === 'all' ? 'on' : ''} onClick={() => setCut('all')}>All floors</button>
            {sortedLevels.slice(0, -1).map(l => <button key={l.id} className={l.id === cut ? 'on' : ''} onClick={() => setCut(l.id)}>{l.name}</button>)}
          </div>}
          {b && tab === '3d' && <>
            <label className="tog"><input type="checkbox" checked={roof} onChange={e => setRoof(e.target.checked)} /> Roof</label>
            <label className="tog"><input type="checkbox" checked={furniture} onChange={e => setFurniture(e.target.checked)} /> Furniture</label>
            <button className="ghost sm" onClick={() => { setRoof(false); view3d.current?.topView() }}>Top view</button>
            <button className="ghost sm" onClick={renderThisView} title="Make a photoreal render from exactly this camera">Render this view</button>
          </>}
          {b && tab === 'plan' && <label className="tog"><input type="checkbox" checked={furniture} onChange={e => setFurniture(e.target.checked)} /> Furniture</label>}
          </div>
          <div className="grow" />
          {b && <>
            <button className="ghost sm" onClick={() => setColours(true)} title="Every colour used, with its code and where it is used">Colours</button>
            <button className="ghost sm" onClick={undo} disabled={!p.versions.length} title="Undo">↶</button>
            <button className="ghost sm" onClick={redoIt} disabled={!redo.length} title="Redo">↷</button>
            <div className="dl">
              <button className="primary sm dlbtn" onClick={() => setMenu(m => !m)} aria-label="Download"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg><span className="wide-only">Download</span></button>
              {menu && <div className="menu-back" onClick={() => setMenu(false)} />}
              {menu && <div className="menu">
                <p className="menu-title">Download</p>
                <button onClick={() => exportAs('pdf')}><b>PDF drawings</b><span>All floors and the colour schedule, A3</span></button>
                <button onClick={() => exportAs('colours')}><b>Colour schedule (PDF)</b><span>Every colour, its code and where it is used</span></button>
                <button onClick={() => exportAs('colourscsv')}><b>Colour schedule (Excel/CSV)</b><span>The same list as a table</span></button>
                <button onClick={() => exportAs('planpng')}><b>2D plan images (PNG)</b><span>All floors, high resolution, same as the PDF</span></button>
                <button onClick={() => exportAs('dxf')}><b>DXF for AutoCAD</b><span>Plans with layers, in metres</span></button>
                <button onClick={() => exportAs('dae')}><b>SketchUp (.dae)</b><span>In SketchUp: File → Import</span></button>
                <button onClick={() => exportAs('ifc')}><b>IFC for BIM</b><span>Revit, ArchiCAD: walls, doors, rooms</span></button>
                <button onClick={() => exportAs('glb')}><b>3D model (.glb)</b><span>Blender, Rhino, Unreal, web</span></button>
                <button onClick={() => exportAs('svg')}><b>SVG drawing</b><span>This floor, for Illustrator or Figma</span></button>
                <button onClick={() => exportAs('png')}><b>3D view image</b><span>What you see in the 3D view</span></button>
                <button onClick={() => exportAs('json')}><b>Project file</b><span>Full model as JSON</span></button>
              </div>}
            </div>
          </>}
        </div>

        {b && colours && <Colours b={b} onClose={() => setColours(false)} onExport={k => exportAs(k)} />}
        <div className="view">
          {!b ? (
            <div className="placeholder">
              {busy !== null ? <><div className="spinner" /><p>Drawing your plan…</p></> : <><b>Your plan will appear here</b><p>Upload a sketch or describe the building on the left.</p></>}
            </div>
          ) : tab === 'render'
            ? <RenderPanel building={b} renders={p.renders ?? []} customViews={p.customViews ?? []} name={p.name} projectId={p.id} sources={p.sources} styleRefs={p.renderRefs ?? []} onStyleRefs={refs => setP(x => ({ ...x, renderRefs: refs, updatedAt: Date.now() }))}
                onAdd={r => setP(x => ({ ...x, renders: [...(x.renders ?? []), r], thumb: r.kind === 'image' ? x.thumb : x.thumb, updatedAt: Date.now() }))}
                onRemoveView={id => setP(x => ({ ...x, customViews: (x.customViews ?? []).filter(v => v.id !== id), updatedAt: Date.now() }))}
                onNeed={onNeed} onCharged={onCharged} />
          : tab === 'plan'
            ? <PlanView building={b} level={level} selected={sel} onSelect={setSel} furniture={furniture} />
            : <View3D ref={view3d} building={b} roof={roof} furniture={furniture} name={p.name} maxLevel={cutIdx < 0 ? undefined : cutIdx} onReady={thumb => setP(x => x.thumb === thumb ? x : { ...x, thumb })} onChange={next => commit(next)} onUndo={undo} onRedo={redoIt} />}

          {b && tab === 'plan' && (wall || room) && (
            <div className="props">
              <button className="x" onClick={() => setSel(null)}>×</button>
              {wall && <WallProps key={wall.id + wallLength(wall)} wall={wall} b={b} onLength={l => patch(x => setWallLength(x, wall.id, l))}
                onPatch={w => patch(x => ({ ...x, walls: x.walls.map(y => y.id === wall.id ? { ...y, ...w } : y) }))}
                onDelete={() => { patch(x => ({ ...x, walls: x.walls.filter(y => y.id !== wall.id), openings: x.openings.filter(o => o.wall !== wall.id) })); setSel(null) }} />}
              {room && <>
                <h4>Room</h4>
                <label>Name<input key={room.id} defaultValue={room.name} onBlur={e => { const v = e.target.value.trim(); if (v && v !== room.name) patch(x => ({ ...x, rooms: x.rooms.map(r => r.id === room.id ? { ...r, name: v } : r) })) }} /></label>
                <p className="fine">Net area {area(Math.abs(polygonArea(netPolygon(b, room))))}. Click a wall to change its length, or ask on the left to resize this room.</p>
                <label>Floor colour<input type="color" value={room.floor || b.materials.floor} onChange={e => patch(x => ({ ...x, rooms: x.rooms.map(r => r.id === room.id ? { ...r, floor: e.target.value } : r) }))} /></label>
              </>}
            </div>
          )}
          {b && tab === 'plan' && !sel && <div className="tip">Click a wall to change its length · click a room to rename it</div>}
          {sheet && <div className="sheet-back" onClick={() => setSheet(false)} />}
        </div>
      </section>
      {note && <div className="toast" onClick={() => setNote('')}>{note}</div>}
      {saving && <SaveDialog name={p.name} signedIn={signedIn} onClose={() => setSaving(false)}
        onSave={name => { const n = name.trim().slice(0, 60); const next = { ...p, name: n, named: true, building: p.building ? { ...p.building, name: n } : p.building, updatedAt: Date.now() }; saveProject(next); setP(next); setSaving(false); setNote(`Saved “${n}” to ${signedIn ? 'your account' : 'this browser'}. Find it under My projects.`) }}
        onCopy={name => { const c = copyProject(p, name); setSaving(false); onSaved(); onOpenCopy(c) }} />}
    </div>
  )
}

function WallProps({ wall, b, onLength, onPatch, onDelete }: { wall: Building['walls'][number]; b: Building; onLength: (l: number) => void; onPatch: (w: Partial<Building['walls'][number]>) => void; onDelete: () => void }) {
  const [len, setLen] = useState(fmt(wallLength(wall)))
  const n = b.openings.filter(o => o.wall === wall.id).length
  const apply = () => { const v = Number(len); if (Number.isFinite(v) && v >= 0.2 && Math.abs(v - wallLength(wall)) > 0.004) onLength(round(v)) }
  return <>
    <h4>{wall.exterior ? 'External wall' : 'Internal wall'}</h4>
    <label>Length (m)<input value={len} inputMode="decimal" onChange={e => setLen(e.target.value)} onBlur={apply} onKeyDown={e => e.key === 'Enter' && apply()} /></label>
    <label>Thickness (m)
      <select value={String(wall.thickness)} onChange={e => onPatch({ thickness: Number(e.target.value) })}>
        {[...new Set([0.1, 0.15, 0.2, 0.25, 0.3, wall.thickness])].sort().map(t => <option key={t} value={String(t)}>{t.toFixed(2)}</option>)}
      </select>
    </label>
    <label className="tog"><input type="checkbox" checked={!!wall.exterior} onChange={e => onPatch({ exterior: e.target.checked })} /> External wall</label>
    <p className="fine">{n ? `${n} door${n > 1 ? 's' : ''} or window${n > 1 ? 's' : ''} on this wall. ` : ''}Changing the length moves everything beyond its end, so rooms stay square.</p>
    <button className="ghost danger" onClick={onDelete}>Delete wall</button>
  </>
}

function planThumb(b: Building): Promise<string> {
  return new Promise(resolve => {
    try {
      const { svg } = sheetSvg(b, [...b.levels].sort((x, y) => x.elevation - y.elevation)[0].id)
      const img = new Image()
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = 480; c.height = 300
        const ctx = c.getContext('2d'); if (!ctx) return resolve('')
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 480, 300)
        // Crop the drawing area (left of the title block) and fit it.
        const sw = 330, sh = 277, k = Math.min(480 / sw, 300 / sh) * 1.15
        ctx.drawImage(img, 14 * 3, 10 * 3, sw * 3, sh * 3, (480 - sw * k) / 2, (300 - sh * k) / 2, sw * k, sh * k)
        resolve(c.toDataURL('image/jpeg', 0.8))
      }
      img.onerror = () => resolve('')
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/width="420mm" height="297mm"/, 'width="1260" height="891"'))
    } catch { resolve('') }
  })
}

/** Every colour in the design: swatch, code (click to copy), material, and where it is used. */
export function Colours({ b, onClose, onExport }: { b: Building; onClose: () => void; onExport: (kind: string) => void }) {
  const [only, setOnly] = useState<'all' | 'out' | 'in'>('all'), [copied, setCopied] = useState('')
  const list = colourSchedule(b).map(c => ({ ...c, places: c.places.filter(p => only === 'all' || (p.area === 'Outside') === (only === 'out')) })).filter(c => c.places.length)
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  const copy = (hex: string) => navigator.clipboard?.writeText(hex).then(() => { setCopied(hex); setTimeout(() => setCopied(''), 1400) }).catch(() => {})
  return createPortal(<div className="modal" onClick={onClose}><div className="sheet colours" role="dialog" aria-label="Colour schedule" onClick={e => e.stopPropagation()}>
    <div className="chead"><h3>Colours used ({list.length})</h3><button className="ghost sm" onClick={onClose} aria-label="Close">✕</button></div>
    <div className="cbar"><div className="seg">{([['all', 'All'], ['out', 'Outside'], ['in', 'Inside']] as const).map(([k, l]) => <button key={k} className={only === k ? 'on' : ''} onClick={() => setOnly(k)}>{l}</button>)}</div>
      <button className="primary sm" onClick={() => onExport('colours')}>PDF</button><button className="ghost sm" onClick={() => onExport('colourscsv')}>Excel/CSV</button></div>
    <div className="clist">{list.map(c => <div key={c.hex} className="crow">
      <span className="sw" style={{ background: c.hex }} />
      <div><button className="code" onClick={() => copy(c.hex)} title="Copy the code">{c.hex}</button> <small>{copied === c.hex ? 'Copied' : `RGB ${c.rgb}${c.finishes.length ? ` · ${c.finishes.join(', ')}` : ''}`}</small>
        {c.places.map(p => <p key={p.area}><b>{p.area}:</b> {p.items.join(', ')}</p>)}</div>
    </div>)}</div>
    <p className="fine">Codes are screen colours. Match paint and materials to a physical sample before ordering.</p>
  </div></div>, document.body)
}
