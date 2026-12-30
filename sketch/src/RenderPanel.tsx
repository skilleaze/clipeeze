import { useEffect, useMemo, useState } from 'react'
import type { ApiError } from './api'
import { authHeaders, download, fileName } from './api'
import type { Building } from './model'
import type { Render, View } from './renders'
import { autoViews, captureViews, filmOrder, generate, joinFilm, looksLikePhoto, RENDER_MODELS, renderPrompt, STYLES, transitionPrompt, VIDEO_MODEL, videoPrompt } from './renders'
import { saveFilm } from './cloud'
import { newId } from './store'

/** Renders tab: pick views, choose a style, and turn the 3D model into photos and short videos. */
export default function RenderPanel({ building, renders, customViews, name, projectId, sources, styleRefs, onStyleRefs, onAdd, onRemoveView, onNeed, onCharged }: {
  building: Building; renders: Render[]; customViews: View[]; name: string; projectId: string; sources?: string[]
  styleRefs: string[]; onStyleRefs: (refs: string[]) => void
  onAdd: (r: Render) => void; onRemoveView: (id: string) => void; onNeed: (code: string) => void; onCharged: () => void
}) {
  const views = useMemo(() => [...customViews, ...autoViews(building)], [building, customViews])
  const [clay, setClay] = useState<Record<string, string>>({})
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [style, setStyle] = useState(STYLES[0].text)
  const [model, setModel] = useState(RENDER_MODELS[0].label)
  const [jobs, setJobs] = useState<Record<string, { kind: 'image' | 'video'; s: number; error?: string }>>({})
  const [open, setOpen] = useState<Render | null>(null)
  const [film, setFilm] = useState<{ step: string; done: number; total: number; error?: string } | null>(null)

  // Plain 3D images of every camera, redrawn when the design changes.
  useEffect(() => {
    const t = setTimeout(() => { try { setClay(captureViews(building, views, 672, 384, 'day', false)) } catch { /* no WebGL */ } }, 50)
    return () => clearTimeout(t)
  }, [building, views])
  useEffect(() => { setPicked(p => p.size ? p : new Set(['ext-front', ...views.filter(v => v.kind === 'interior').slice(0, 2).map(v => v.id)])) }, [views])
  // A view just saved from the 3D tab is picked straight away.
  const newest = customViews[0]?.id
  useEffect(() => { if (newest) setPicked(p => new Set([...p, newest])) }, [newest])

  const latest = (viewId: string, kind: 'image' | 'video') => [...renders].reverse().find(r => r.viewId === viewId && r.kind === kind && !r.film)
  const busy = Object.values(jobs).some(j => !j.error)

  // Another finished render of the same room, used so every angle of a room shows the very same design.
  const sibling = (v: View, list: Render[] = renders) => v.room ? [...list].reverse().find(r => r.kind === 'image' && !r.film && r.viewId !== v.id && views.find(x => x.id === r.viewId)?.room === v.room) ?? null : null
  const runImage = async (v: View, anchor: Render | null = sibling(v)): Promise<Render | null> => {
    const key = `${v.id}:image`
    setJobs(j => ({ ...j, [key]: { kind: 'image', s: 0 } }))
    try {
      const night = /dusk|night|evening/i.test(style), inside = v.kind === 'interior' || !!v.interior
      const full = v.image && v.kind === 'custom' ? v.image : captureViews(building, [v], 1536, 864, night ? (inside ? 'night' : 'golden') : 'day')[v.id]
      const m = RENDER_MODELS.find(x => x.label === model) ?? RENDER_MODELS[0]
      // For outside views, the user's original photo (not a drawing) guides the materials.
      const photo = !inside && sources?.length ? (await Promise.all(sources.map(async d => (await looksLikePhoto(d)) ? d : null))).find(Boolean) ?? null : null
      const refs = styleRefs.slice(0, MAX_REFS)
      const prompt = renderPrompt(building, v, style, !!photo, { match: !!anchor, refs: refs.length })
      const images = [full, ...(photo ? [photo] : []), ...(anchor ? [anchor.url] : []), ...refs]
      const url = await generate({ modelId: m.id, prompt, aspect: '16:9', tier: m.tier, refImages: images }, s => setJobs(j => ({ ...j, [key]: { kind: 'image', s } })))
      const r: Render = { id: newId(), viewId: v.id, label: v.label, kind: 'image', url, prompt: style, at: Date.now() }
      onAdd(r)
      setJobs(j => { const n = { ...j }; delete n[key]; return n })
      onCharged()
      return r
    } catch (e) {
      const err = e as ApiError
      if (err.code && ['signin', 'credit', 'plan', 'topping_up'].includes(err.code)) onNeed(err.code)
      setJobs(j => ({ ...j, [key]: { kind: 'image', s: 0, error: err.message } }))
      return null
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
  // Renders a set of views. For each room, the first angle is made first, then the other angles copy its design,
  // so all four views of a room match (same furniture, finishes, colours and light).
  const renderSet = async (list: View[]): Promise<(Render | null)[]> => {
    const groups = new Map<string, View[]>()
    for (const v of list) { const k = v.room ?? v.id; groups.set(k, [...(groups.get(k) ?? []), v]) }
    const out = await pool([...groups.values()], 3, async g => {
      let anchor = sibling(g[0])
      const first = await runImage(g[0], anchor)
      if (first && !anchor) anchor = first
      const rest = await Promise.all(g.slice(1).map(v => runImage(v, anchor)))
      return [first, ...rest]
    })
    return out.flat()
  }
  const renderPicked = () => renderSet(views.filter(v => picked.has(v.id)))
  const renderAll = () => { setPicked(new Set(views.map(v => v.id))); return renderSet(views) }
  const MAIN = /living|lounge|family|sitting|majlis|bed|master|kitchen|pantry|dining/i
  const mainViews = views.filter(v => v.kind === 'interior' && v.room && MAIN.test(building.rooms.find(r => r.id === v.room)?.name ?? ''))
  const renderMain = () => { setPicked(new Set(mainViews.map(v => v.id))); return renderSet(mainViews) }
  const addRefs = async (files: FileList | null) => {
    if (!files) return
    const next = [...styleRefs]
    for (const f of Array.from(files)) { if (next.length >= MAX_REFS) break; if (f.type.startsWith('image/')) next.push(await shrink(f)) }
    onStyleRefs(next)
  }

  // ---- walkthrough film: a first-person clip between each pair of neighbouring renders, joined into one video ----
  const stills = useMemo(() => { const m = new Map<string, Render>(); for (const r of renders) if (r.kind === 'image') m.set(r.viewId, r); return m }, [renders])
  const route = useMemo(() => filmOrder(building, views, stills), [building, views, stills])
  const films = renders.filter(r => r.film)
  const lastFilm = films[films.length - 1]
  const makeFilm = async (stops = route) => {
    if (stops.length < 2) return
    const pairs = stops.slice(0, -1).map((a, i) => [a, stops[i + 1]] as const)
    let done = 0
    setFilm({ step: `Filming clip 1 of ${pairs.length}`, done: 0, total: pairs.length })
    try {
      const clips = await pool(pairs, 3, async ([a, b]) => {
        const body = { modelId: VIDEO_MODEL.id, prompt: transitionPrompt(a.view, b.view, style), aspect: '16:9', tier: VIDEO_MODEL.tier, duration: VIDEO_MODEL.duration, startImage: a.still.url, endImage: b.still.url }
        let url: string | null = null
        for (let attempt = 0; attempt < 2 && !url; attempt++) {
          try { url = await generate(body) } catch (e) { const err = e as ApiError; if (err.code && ['signin', 'credit', 'plan', 'topping_up'].includes(err.code)) { onNeed(err.code); throw err } }
        }
        done++; setFilm(f => f && { ...f, done, step: done < pairs.length ? `Filming clip ${Math.min(done + 1, pairs.length)} of ${pairs.length}` : 'Joining the film' })
        return url
      })
      onCharged()
      const ok = clips.filter((c): c is string => !!c)
      if (ok.length < 1) throw new Error("The clips couldn't be made. You were not charged for the ones that failed.")
      const joined = await joinFilm(ok, name, step => setFilm(f => f && { ...f, step }))
      setFilm(f => f && { ...f, step: 'Saving the film' })
      const id = newId()
      let url: string | null = null
      try { const blob = await (await fetch(joined.url)).blob(); url = await saveFilm(blob, projectId, id) } catch { /* keep the temporary link */ }
      onAdd({ id, viewId: 'film', label: 'Walkthrough film', kind: 'video', url: url ?? joined.url, prompt: `${ok.length} clips${ok.length < pairs.length ? ` (${pairs.length - ok.length} skipped)` : ''}`, at: Date.now(), film: true, seconds: joined.seconds, expires: url ? undefined : Date.now() + 6 * 3600_000 })
      setFilm(null)
    } catch (e) {
      setFilm(f => ({ step: '', done: f?.done ?? 0, total: f?.total ?? 0, error: (e as Error).message }))
    }
  }
  const renderAllAndFilm = async () => {
    const missing = views.filter(v => !stills.has(v.id))
    const made = await renderSet(missing)
    const fresh = new Map(stills); for (const r of made) if (r) fresh.set(r.viewId, r)
    await makeFilm(filmOrder(building, views, fresh))
  }
  const save = async (r: Render) => {
    try {
      const direct = r.film || !/runware\.ai/.test(r.url)
      const res = direct ? await fetch(r.url) : await fetch(`/api/account/media?url=${encodeURIComponent(r.url)}`, { headers: await authHeaders() })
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
          {RENDER_MODELS.map(m => <option key={m.label} value={m.label} title={m.note}>{m.label}</option>)}
        </select>
        <button className="ghost" disabled={!picked.size} onClick={renderPicked}>Render {picked.size || ''} picked</button>
        <button className="primary" onClick={renderAll} disabled={busy}>Render all {views.length} views</button>
      </div>

      <section className="rrefs">
        <div>
          <h4>Your design references</h4>
          <p className="fine">Add up to {MAX_REFS} images of the look you want (style, furniture, materials, colours, lighting). Every render follows them exactly, on your own layout.</p>
        </div>
        <div className="rrefs-list">
          {styleRefs.map((r, i) => <span key={i}><img src={r} alt={`Reference ${i + 1}`} /><button className="link" onClick={() => onStyleRefs(styleRefs.filter((_, j) => j !== i))}>Remove</button></span>)}
          {styleRefs.length < MAX_REFS && <label className="ghost sm rrefs-add">+ Add image<input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={e => { addRefs(e.target.files); e.target.value = '' }} /></label>}
        </div>
        {mainViews.length > 0 && <button className="primary" disabled={busy} onClick={renderMain} title="Living, bedrooms, kitchen and dining: four matching views of each">Render main rooms · 4 views each ({mainViews.length})</button>}
      </section>

      <section className="film">
        <div className="film-head">
          <div>
            <h4>Walkthrough film</h4>
            <p className="fine">{route.length >= 2
              ? `A cinematic first-person video that flies in, walks through ${route.filter(r => r.view.kind === 'interior').length} room${route.filter(r => r.view.kind === 'interior').length === 1 ? '' : 's'} and out again: ${route.length - 1} clips of ${VIDEO_MODEL.duration} seconds joined into one film of about ${(route.length - 1) * VIDEO_MODEL.duration} seconds. Each clip uses credits like a video.`
              : 'Render at least two views, or press "Render everything + film" to make every photo and the film in one go.'}</p>
          </div>
          <div className="film-actions">
            <button className="ghost" disabled={!!film && !film.error || route.length < 2} onClick={() => makeFilm()}>{lastFilm ? 'Make the film again' : 'Make film from renders'}</button>
            <button className="primary" disabled={(!!film && !film.error) || busy} onClick={renderAllAndFilm} title="Renders every view that has no photo yet, then makes the film">Render everything + film</button>
          </div>
        </div>
        {route.length >= 2 && <div className="film-route">{route.map((r, i) => <span key={r.view.id}><img src={r.still.url} alt="" /><em>{i + 1}. {r.view.label}</em></span>)}</div>}
        {film && !film.error && <div className="film-progress"><div className="spinner" /><div><b>{film.step}</b><div className="bar-track"><i style={{ width: `${film.total ? Math.round(film.done / film.total * 100) : 5}%` }} /></div><p className="fine">Clips are made a few at a time, usually 3–6 minutes in all. You can keep working.</p></div></div>}
        {film?.error && <p className="verr">{film.error}</p>}
        {lastFilm && !film && <div className="film-player">
          <video src={`${lastFilm.url}#t=1.5`} controls playsInline preload="metadata" onError={() => lastFilm.expires && setFilm({ step: '', done: 0, total: 0, error: 'This film has expired. Press "Make the film again".' })} />
          <div className="row"><b>{name} · walkthrough</b><span className="fine">{lastFilm.seconds ? `${lastFilm.seconds} s · ` : ''}{lastFilm.expires ? 'Download it now: it is kept for 6 hours.' : 'Saved to your account.'}</span><div className="grow" /><button className="primary sm" onClick={() => save(lastFilm)}>Download film</button></div>
        </div>}
      </section>
      <p className="fine rnote">Every room has four camera angles; the four views of a room are made to show exactly the same design. Each photo keeps your exact layout and takes about 20–60 seconds. Turn any photo into a 5-second video, or make one walkthrough film from all of them above.</p>

      <div className="vgrid">
        {views.map(v => {
          const img = latest(v.id, 'image'), vid = latest(v.id, 'video')
          const ji = jobs[`${v.id}:image`], jv = jobs[`${v.id}:video`]
          return (
            <div key={v.id} className={picked.has(v.id) ? 'vcard on' : 'vcard'}>
              <div className="vimg" onClick={() => setPicked(p => { const n = new Set(p); if (n.has(v.id)) n.delete(v.id); else n.add(v.id); return n })}>
                {vid ? <video src={vid.url} autoPlay muted loop playsInline /> : img ? <img src={img.url} alt={v.label} /> : (v.image ?? clay[v.id]) ? <img src={v.image ?? clay[v.id]} alt={v.label} className="clay" /> : <span className="fine">Preparing…</span>}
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

const MAX_REFS = 3

/** Makes an uploaded reference image a JPEG of at most 1600 px, so it is quick to send and to keep. */
async function shrink(f: File): Promise<string> {
  const bmp = await createImageBitmap(f)
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.88)
}

/** Runs fn over items, a few at a time, and keeps the results in order. */
async function pool<T, R>(items: readonly T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let next = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]) } }))
  return out
}
