import { useEffect, useMemo, useState } from 'react'
import type { ApiError } from './api'
import { authHeaders, download, fileName } from './api'
import type { Building } from './model'
import type { Render, View } from './renders'
import { autoViews, captureViews, generate, RENDER_MODELS, renderPrompt, STYLES, VIDEO_MODEL, videoPrompt } from './renders'
import { newId } from './store'

/** Renders tab: pick views, choose a style, and turn the 3D model into photos and short videos. */
export default function RenderPanel({ building, renders, customViews, name, onAdd, onRemoveView, onNeed, onCharged }: {
  building: Building; renders: Render[]; customViews: View[]; name: string
  onAdd: (r: Render) => void; onRemoveView: (id: string) => void; onNeed: (code: string) => void; onCharged: () => void
}) {
  const views = useMemo(() => [...customViews, ...autoViews(building)], [building, customViews])
  const [clay, setClay] = useState<Record<string, string>>({})
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [style, setStyle] = useState(STYLES[0].text)
  const [model, setModel] = useState(RENDER_MODELS[0].id)
  const [jobs, setJobs] = useState<Record<string, { kind: 'image' | 'video'; s: number; error?: string }>>({})
  const [open, setOpen] = useState<Render | null>(null)

  // Plain 3D images of every camera, redrawn when the design changes.
  useEffect(() => {
    const t = setTimeout(() => { try { setClay(captureViews(building, views, 672, 384)) } catch { /* no WebGL */ } }, 50)
    return () => clearTimeout(t)
  }, [building, views])
  useEffect(() => { setPicked(p => p.size ? p : new Set(['ext-front', ...views.filter(v => v.kind === 'interior').slice(0, 2).map(v => v.id)])) }, [views])
  // A view just saved from the 3D tab is picked straight away.
  const newest = customViews[0]?.id
  useEffect(() => { if (newest) setPicked(p => new Set([...p, newest])) }, [newest])

  const latest = (viewId: string, kind: 'image' | 'video') => [...renders].reverse().find(r => r.viewId === viewId && r.kind === kind)
  const busy = Object.values(jobs).some(j => !j.error)

  const runImage = async (v: View) => {
    const key = `${v.id}:image`
    setJobs(j => ({ ...j, [key]: { kind: 'image', s: 0 } }))
    try {
      const full = captureViews(building, [v])[v.id]
      const m = RENDER_MODELS.find(x => x.id === model) ?? RENDER_MODELS[0]
      const prompt = renderPrompt(building, v, style)
      const url = await generate({ modelId: m.id, prompt, aspect: '16:9', tier: m.tier, refImages: [full] }, s => setJobs(j => ({ ...j, [key]: { kind: 'image', s } })))
      onAdd({ id: newId(), viewId: v.id, label: v.label, kind: 'image', url, prompt: style, at: Date.now() })
      setJobs(j => { const n = { ...j }; delete n[key]; return n })
      onCharged()
    } catch (e) {
      const err = e as ApiError
      if (err.code && ['signin', 'credit', 'plan', 'topping_up'].includes(err.code)) onNeed(err.code)
      setJobs(j => ({ ...j, [key]: { kind: 'image', s: 0, error: err.message } }))
    }
  }
  const runVideo = async (v: View, still: Render) => {
    const key = `${v.id}:video`
    setJobs(j => ({ ...j, [key]: { kind: 'video', s: 0 } }))
    try {
      const url = await generate({ modelId: VIDEO_MODEL.id, prompt: videoPrompt(v), aspect: '16:9', tier: VIDEO_MODEL.tier, duration: VIDEO_MODEL.duration, startImage: still.url }, s => setJobs(j => ({ ...j, [key]: { kind: 'video', s } })))
      onAdd({ id: newId(), viewId: v.id, label: v.label, kind: 'video', url, prompt: still.prompt, at: Date.now() })
      setJobs(j => { const n = { ...j }; delete n[key]; return n })
      onCharged()
    } catch (e) {
      const err = e as ApiError
      if (err.code && ['signin', 'credit', 'plan', 'topping_up'].includes(err.code)) onNeed(err.code)
      setJobs(j => ({ ...j, [key]: { kind: 'video', s: 0, error: err.message } }))
    }
  }
  const renderPicked = () => views.filter(v => picked.has(v.id)).forEach(v => runImage(v))
  const save = async (r: Render) => {
    try {
      const res = await fetch(`/api/account/media?url=${encodeURIComponent(r.url)}`, { headers: await authHeaders() })
      if (!res.ok) throw new Error('proxy')
      const blob = await res.blob(); download(blob, `${fileName(name)} ${fileName(r.label)}.${r.kind === 'video' ? 'mp4' : blob.type.includes('png') ? 'png' : 'jpg'}`) }
    catch { window.open(r.url, '_blank', 'noopener') }
  }

  return (
    <div className="renders">
      <div className="rbar">
        <div className="rstyle">
          <div className="chips flat">{STYLES.map(s => <button key={s.id} className={style === s.text ? 'on' : ''} onClick={() => setStyle(s.text)}>{s.label}</button>)}</div>
          <input value={style} onChange={e => setStyle(e.target.value.slice(0, 400))} placeholder="Describe materials, colours and mood…" />
        </div>
        <select value={model} onChange={e => setModel(e.target.value)} title="Render quality">
          {RENDER_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <button className="primary" disabled={!picked.size} onClick={renderPicked}>Render {picked.size || ''} view{picked.size === 1 ? '' : 's'}</button>
      </div>
      <p className="fine rnote">Pick the views to render. Each photo keeps your exact layout and takes about 20–60 seconds. Turn any photo into a 5-second walkthrough video. Download what you want to keep.</p>

      <div className="vgrid">
        {views.map(v => {
          const img = latest(v.id, 'image'), vid = latest(v.id, 'video')
          const ji = jobs[`${v.id}:image`], jv = jobs[`${v.id}:video`]
          return (
            <div key={v.id} className={picked.has(v.id) ? 'vcard on' : 'vcard'}>
              <div className="vimg" onClick={() => setPicked(p => { const n = new Set(p); if (n.has(v.id)) n.delete(v.id); else n.add(v.id); return n })}>
                {vid ? <video src={vid.url} autoPlay muted loop playsInline /> : img ? <img src={img.url} alt={v.label} /> : clay[v.id] ? <img src={clay[v.id]} alt={v.label} className="clay" /> : <span className="fine">Preparing…</span>}
                <span className="check">{picked.has(v.id) ? '✓' : ''}</span>
                {(ji && !ji.error) || (jv && !jv.error) ? <div className="vbusy"><div className="spinner" /><span>{jv && !jv.error ? 'Making video' : 'Rendering'}… {(jv ?? ji)!.s}s</span></div> : null}
              </div>
              <div className="vmeta">
                <b>{v.label}</b><span>{v.kind === 'interior' ? 'Interior' : v.kind === 'custom' ? 'Your view' : 'Exterior'}</span>
                <div className="grow" />
                {v.kind === 'custom' && <button className="link" onClick={() => onRemoveView(v.id)}>Remove</button>}
              </div>
              {(ji?.error || jv?.error) && <p className="verr">{ji?.error || jv?.error}</p>}
              <div className="vact">
                <button className="ghost sm" disabled={!!ji && !ji.error} onClick={() => runImage(v)}>{img ? 'Render again' : 'Render'}</button>
                {img && <button className="ghost sm" disabled={!!jv && !jv.error} onClick={() => runVideo(v, img)}>{vid ? 'New video' : 'Make video'}</button>}
                {img && <button className="ghost sm" onClick={() => setOpen(vid ?? img)}>Open</button>}
              </div>
            </div>
          )
        })}
      </div>

      {renders.length > 0 && <>
        <h4 className="rh">All renders ({renders.length})</h4>
        <div className="gallery">{[...renders].reverse().map(r => (
          <button key={r.id} onClick={() => setOpen(r)} title={r.label}>{r.kind === 'video' ? <video src={r.url} muted playsInline /> : <img src={r.url} alt={r.label} />}<span>{r.kind === 'video' ? '▶ ' : ''}{r.label}</span></button>
        ))}</div>
      </>}
      {busy && <div className="rbusy">Working on {Object.values(jobs).filter(j => !j.error).length} render{Object.values(jobs).filter(j => !j.error).length > 1 ? 's' : ''}… you can keep browsing.</div>}

      {open && (
        <div className="modal" onClick={() => setOpen(null)}>
          <div className="lightbox" onClick={e => e.stopPropagation()}>
            {open.kind === 'video' ? <video src={open.url} controls autoPlay loop playsInline /> : <img src={open.url} alt={open.label} />}
            <div className="row"><b>{open.label}</b><span className="fine">{open.prompt}</span><div className="grow" /><button className="primary sm" onClick={() => save(open)}>Download</button><button className="ghost sm" onClick={() => setOpen(null)}>Close</button></div>
          </div>
        </div>
      )}
    </div>
  )
}
