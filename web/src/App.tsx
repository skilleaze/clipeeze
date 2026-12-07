import { useEffect, useMemo, useRef, useState } from 'react'
import { api, catalog, fileToDataUri, fixSettings, fmtCost, keyStore, loadJobs, saveJobs, isValid } from './lib'
import type { Job, Kind, Model, ModeKey, Settings } from './lib'

type Tab = Kind | 'library'
const ASPECT_ICON: Record<string, [number, number]> = { '16:9': [22, 12.4], '9:16': [12.4, 22], '1:1': [16, 16], '4:3': [20, 15], '3:4': [15, 20], '21:9': [24, 10.3] }

export default function App() {
  const [tab, setTab] = useState<Tab>('video')
  const [key, setKey] = useState(keyStore.get())
  const [showKey, setShowKey] = useState(false)
  const [jobs, setJobs] = useState<Job[]>(loadJobs)
  const [handoff, setHandoff] = useState<{ image: string; prompt: string } | null>(null)
  const [viewer, setViewer] = useState<Job | null>(null)

  useEffect(() => { saveJobs(jobs) }, [jobs])
  const update = (id: string, patch: Partial<Job>) => setJobs(js => js.map(j => j.id === id ? { ...j, ...patch } : j))

  // Poll unfinished jobs (also resumes after a reload).
  const keyRef = useRef(key); keyRef.current = key
  useEffect(() => {
    const t = setInterval(async () => {
      const pending = jobsRef.current.filter(j => j.status === 'processing' && j.taskUUID)
      for (const j of pending) {
        if (!keyRef.current) return
        if (Date.now() - j.createdAt > 45 * 60_000) { update(j.id, { status: 'error', error: 'Timed out waiting for the provider.' }); continue }
        try {
          const r = await api<{ status: string; outputs: Job['outputs']; error?: string }>(`/api/task/${j.taskUUID}`, keyRef.current)
          if (r.status === 'success') update(j.id, { status: 'success', outputs: r.outputs })
          else if (r.status === 'error') update(j.id, { status: 'error', error: r.error })
          else if (r.outputs?.length) update(j.id, { outputs: r.outputs })
        } catch { /* transient; try again next tick */ }
      }
    }, 4000)
    return () => clearInterval(t)
  }, [])
  const jobsRef = useRef(jobs); jobsRef.current = jobs

  const submit = async (job: Job, body: Record<string, unknown>) => {
    if (!key) { setShowKey(true); return }
    setJobs(js => [job, ...js])
    try {
      const r = await api<{ taskUUID: string; outputs: Job['outputs'] }>('/api/generate', key, { method: 'POST', body: JSON.stringify(body) })
      update(job.id, { taskUUID: r.taskUUID, status: r.outputs.length ? 'success' : 'processing', outputs: r.outputs })
    } catch (e) { update(job.id, { status: 'error', error: (e as Error).message }) }
  }

  const visible = tab === 'library' ? jobs : jobs.filter(j => j.kind === tab)
  const spent = jobs.reduce((s, j) => s + j.outputs.reduce((a, o) => a + (o.cost ?? 0), 0), 0)

  return (
    <div className="app">
      <header className="top">
        <div className="brand" onClick={() => setTab('video')}><Logo /> <span>clipeeze</span></div>
        <nav className="tabs">
          {(['video', 'image', 'library'] as Tab[]).map(t => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'video' ? 'Video' : t === 'image' ? 'Image' : 'Library'}</button>
          ))}
        </nav>
        <div className="top-right">
          {spent > 0 && <span className="spent" title="Total provider cost of generations on this device">Spent {fmtCost(spent)}</span>}
          <button className={`keybtn ${key ? 'ok' : ''}`} onClick={() => setShowKey(true)}>
            <span className="dot" />{key ? 'Key connected' : 'Connect key'}
          </button>
        </div>
      </header>

      <main className="feed-wrap">
        {visible.length === 0 ? <Hero kind={tab === 'image' ? 'image' : 'video'} hasKey={!!key} onKey={() => setShowKey(true)} /> : (
          <div className="feed">
            {visible.map(j => <Card key={j.id} job={j} onOpen={() => setViewer(j)}
              onRemove={() => setJobs(js => js.filter(x => x.id !== j.id))}
              onAnimate={url => { setHandoff({ image: url, prompt: '' }); setTab('video') }} />)}
          </div>
        )}
      </main>

      {tab !== 'library' && <Composer kind={tab} key={tab} onSubmit={submit} handoff={tab === 'video' ? handoff : null} clearHandoff={() => setHandoff(null)} />}
      {showKey && <KeyModal current={key} onClose={() => setShowKey(false)} onSave={(k, remember) => { keyStore.set(k, remember); setKey(k); setShowKey(false) }} />}
      {viewer && <Viewer job={viewer} onClose={() => setViewer(null)} />}
    </div>
  )
}

function Logo() {
  return <svg width="26" height="26" viewBox="0 0 64 64" aria-hidden><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FF6A3D" /><stop offset="1" stopColor="#B44DFF" /></linearGradient></defs><path d="M22 14 L52 32 L22 50 Z" fill="url(#lg)" /><rect x="10" y="14" width="6" height="36" rx="3" fill="url(#lg)" /></svg>
}

function Hero({ kind, hasKey, onKey }: { kind: Kind; hasKey: boolean; onKey: () => void }) {
  const picks = catalog.filter(m => m.kind === kind).slice(0, 8)
  return (
    <section className="hero">
      <div className="hero-glow" />
      <p className="eyebrow">No subscription · No markup · Pay providers directly</p>
      <h1>{kind === 'video' ? <>Direct cinematic AI video<br />with the world's best models</> : <>Create stunning AI images<br />in seconds</>}</h1>
      <p className="sub">Seedance 2.5, Veo 3.1, Kling, Wan, Nano Banana, FLUX and more — in one studio. Connect your own Runware key and pay only API prices for what you make.</p>
      {!hasKey && <button className="cta" onClick={onKey}>Connect your key to start</button>}
      <div className="model-strip">
        {picks.map((m, i) => <div className="chipcard" key={m.id} style={{ ['--i' as string]: i }}><b>{m.name}</b><span>{m.maker}</span></div>)}
      </div>
    </section>
  )
}

function Card({ job, onOpen, onRemove, onAnimate }: { job: Job; onOpen: () => void; onRemove: () => void; onAnimate: (url: string) => void }) {
  const [w, h] = (job.aspect || '16:9').split(':').map(Number)
  const out = job.outputs[0]
  const cost = job.outputs.reduce((a, o) => a + (o.cost ?? 0), 0)
  const elapsed = useElapsed(job.status === 'processing' || job.status === 'submitting' ? job.createdAt : null)
  return (
    <article className={`card ${job.status}`}>
      <div className="media" style={{ aspectRatio: `${w} / ${h}` }} onClick={() => out && onOpen()}>
        {job.status === 'success' && out ? (
          job.kind === 'video'
            ? <video src={out.url} muted loop playsInline autoPlay preload="metadata" />
            : <img src={out.url} alt={job.prompt} loading="lazy" />
        ) : job.status === 'error' ? (
          <div className="state err"><b>Failed</b><span>{job.error}</span></div>
        ) : (
          <div className="state busy"><div className="shimmer" /><b>{job.status === 'submitting' ? 'Sending…' : 'Generating…'}</b><span>{elapsed}{job.kind === 'video' ? ' · videos take 1–5 min' : ''}</span></div>
        )}
        {job.outputs.length > 1 && <span className="count">{job.outputs.length}</span>}
      </div>
      <div className="meta">
        <p title={job.prompt}>{job.prompt || <i>No prompt</i>}</p>
        <div className="row">
          <span className="tag">{job.modelName}</span>
          {[job.aspect, job.tier, job.duration ? `${job.duration}s` : null].filter(Boolean).map(t => <span key={t} className="tag dim">{t}</span>)}
          {cost > 0 && <span className="tag cost">{fmtCost(cost)}</span>}
          <span className="spacer" />
          {out && job.kind === 'image' && <button className="ic" title="Animate this image" onClick={() => onAnimate(out.url)}>▶ Animate</button>}
          {out && <a className="ic" href={out.url} target="_blank" rel="noreferrer" download>↓</a>}
          <button className="ic" title="Remove" onClick={onRemove}>✕</button>
        </div>
      </div>
    </article>
  )
}

function useElapsed(since: number | null) {
  const [, tick] = useState(0)
  useEffect(() => { if (!since) return; const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t) }, [since])
  if (!since) return ''
  const s = Math.floor((Date.now() - since) / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function Composer({ kind, onSubmit, handoff, clearHandoff }: { kind: Kind; onSubmit: (j: Job, b: Record<string, unknown>) => void; handoff: { image: string } | null; clearHandoff: () => void }) {
  const models = useMemo(() => catalog.filter(m => m.kind === kind), [kind])
  const [modelId, setModelId] = useState(() => localStorage.getItem(`clipeeze.model.${kind}`) || models[0].id)
  const model = models.find(m => m.id === modelId) || models[0]
  const [picker, setPicker] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [start, setStart] = useState<string | null>(null)
  const [end, setEnd] = useState<string | null>(null)
  const [refs, setRefs] = useState<string[]>([])
  const [audio, setAudio] = useState(true)
  const [count, setCount] = useState(1)
  const [err, setErr] = useState('')
  const [s, setS] = useState<Settings>({ aspect: kind === 'video' ? '16:9' : '1:1', tier: null, duration: null })

  useEffect(() => { if (handoff) { setStart(handoff.image); clearHandoff() } }, [handoff, clearHandoff])
  useEffect(() => { localStorage.setItem(`clipeeze.model.${kind}`, model.id) }, [kind, model.id])

  const modeKey: ModeKey = kind === 'image' ? (refs.length ? 'ref' : 'text') : start && end ? 'startEnd' : start ? 'start' : 'text'
  const mode = model.modes[modeKey] || model.modes.text!
  const supportsStart = kind === 'video' && !!model.modes.start
  const supportsEnd = kind === 'video' && !!model.modes.startEnd
  const supportsRefs = kind === 'image' && !!model.modes.ref
  const settings = useMemo(() => fixSettings(mode, s), [mode, s])
  const set = (k: keyof Settings, v: string | number) => setS(fixSettings(mode, { ...settings, [k]: v } as Settings, k))

  const upload = async (f: File | undefined, apply: (d: string) => void) => {
    if (!f) return
    setErr('')
    try { apply(await fileToDataUri(f)) } catch (e) { setErr((e as Error).message) }
  }

  const go = () => {
    if (!prompt.trim() && !start && !refs.length) { setErr('Describe what you want to create.'); return }
    setErr('')
    const effStart = supportsStart ? start : null, effEnd = supportsEnd ? end : null
    const job: Job = {
      id: crypto.randomUUID(), kind, modelId: model.id, modelName: model.name, prompt: prompt.trim(),
      aspect: settings.aspect, tier: settings.tier, duration: settings.duration,
      status: 'submitting', outputs: [], createdAt: Date.now(), startImage: effStart || undefined,
    }
    onSubmit(job, {
      modelId: model.id, prompt: prompt.trim(), aspect: settings.aspect, tier: settings.tier, duration: settings.duration ?? undefined,
      startImage: effStart || undefined, endImage: effEnd || undefined, refImages: supportsRefs && refs.length ? refs : undefined,
      audio: model.audio ? audio : undefined, count: kind === 'image' ? count : 1,
    })
  }

  return (
    <div className="composer-wrap">
      <div className="composer">
        <div className="frames">
          {kind === 'video' ? <>
            <Slot label="Start frame" img={start} disabled={!supportsStart} onFile={f => upload(f, setStart)} onClear={() => { setStart(null); setEnd(null) }} />
            {start && <Slot label="End frame" img={end} disabled={!supportsEnd} onFile={f => upload(f, setEnd)} onClear={() => setEnd(null)} />}
          </> : <>
            {refs.map((r, i) => <Slot key={i} label="Reference" img={r} onFile={() => {}} onClear={() => setRefs(rs => rs.filter((_, x) => x !== i))} />)}
            {refs.length < Math.max(model.maxRefs, 0) && <Slot label={refs.length ? 'Add' : 'Reference'} img={null} disabled={!supportsRefs} onFile={f => upload(f, d => setRefs(rs => [...rs, d]))} onClear={() => {}} />}
          </>}
        </div>
        <div className="main-col">
          <textarea value={prompt} maxLength={model.promptMax} placeholder={kind === 'video' ? 'Describe the scene, the camera move and the mood…' : 'Describe the image you want…'}
            onChange={e => setPrompt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) go() }} rows={2} />
          <div className="controls">
            <button className="model-pill" onClick={() => setPicker(true)}>
              <span className="mdot" />{model.name}<span className="caret">▾</span>
            </button>
            {mode.aspects.length > 0 && <Menu label={<><AspectIcon a={settings.aspect!} />{settings.aspect}</>} options={mode.aspects} value={settings.aspect!} onPick={v => set('aspect', v)} disabledFn={v => !isValid(mode, { ...settings, aspect: v }) && !mode.aspects.includes(v)} render={v => <><AspectIcon a={v} />{v}</>} />}
            {mode.aspects.length === 0 && start && <span className="hint">Aspect follows your image</span>}
            {mode.tiers.length > 0 && <Menu label={settings.tier!} options={mode.tiers} value={settings.tier!} onPick={v => set('tier', v)} />}
            {mode.durations.length > 0 && <Menu label={`${settings.duration}s`} options={mode.durations.map(String)} value={String(settings.duration)} onPick={v => set('duration', Number(v))} render={v => `${v}s`} />}
            {model.audio && <button className={`toggle ${audio ? 'on' : ''}`} onClick={() => setAudio(a => !a)}>♪ Audio {audio ? 'on' : 'off'}</button>}
            {kind === 'image' && model.maxCount > 1 && <Menu label={`×${count}`} options={['1', '2', '3', '4'].slice(0, model.maxCount)} value={String(count)} onPick={v => setCount(Number(v))} render={v => `×${v}`} />}
            <span className="spacer" />
            <button className="generate" onClick={go}>Generate <span>⌘↵</span></button>
          </div>
          {err && <p className="err-line">{err}</p>}
        </div>
      </div>
      {picker && <ModelPicker models={models} current={model.id} onPick={id => { setModelId(id); setPicker(false) }} onClose={() => setPicker(false)} />}
    </div>
  )
}

function AspectIcon({ a }: { a: string }) {
  const [w, h] = ASPECT_ICON[a] || [16, 16]
  return <span className="aspect-ic"><span style={{ width: w * 0.7, height: h * 0.7 }} /></span>
}

function Menu({ label, options, value, onPick, render, disabledFn }: { label: React.ReactNode; options: string[]; value: string; onPick: (v: string) => void; render?: (v: string) => React.ReactNode; disabledFn?: (v: string) => boolean }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h)
  }, [open])
  return (
    <div className="menu" ref={ref}>
      <button className="chip" onClick={() => setOpen(o => !o)}>{label}</button>
      {open && <div className="pop">{options.map(o => (
        <button key={o} className={o === value ? 'sel' : ''} disabled={disabledFn?.(o)} onClick={() => { onPick(o); setOpen(false) }}>{render ? render(o) : o}</button>
      ))}</div>}
    </div>
  )
}

function Slot({ label, img, disabled, onFile, onClear }: { label: string; img: string | null; disabled?: boolean; onFile: (f?: File) => void; onClear: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  if (img) return <div className="slot filled"><img src={img} alt={label} /><button onClick={onClear} title="Remove">✕</button><span>{label}</span></div>
  return (
    <button className="slot" disabled={disabled} title={disabled ? 'This model does not accept images here' : `Add ${label.toLowerCase()}`} onClick={() => input.current?.click()}
      onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); onFile(e.dataTransfer.files[0]) }}>
      <span className="plus">+</span><span>{label}</span>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => { onFile(e.target.files?.[0]); e.target.value = '' }} />
    </button>
  )
}

function ModelPicker({ models, current, onPick, onClose }: { models: Model[]; current: string; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const shown = models.filter(m => `${m.name} ${m.maker} ${m.tagline}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal picker" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><h3>Choose a model</h3><input autoFocus placeholder="Search models…" value={q} onChange={e => setQ(e.target.value)} /><button className="x" onClick={onClose}>✕</button></div>
        <div className="grid">
          {shown.map(m => {
            const opts = Object.values(m.modes)
            const durs = [...new Set(opts.flatMap(o => o!.durations))]
            const tiers = [...new Set(opts.flatMap(o => o!.tiers))]
            return (
              <button key={m.id} className={`mcard ${m.id === current ? 'sel' : ''}`} onClick={() => onPick(m.id)}>
                <div className="mtop"><b>{m.name}</b>{m.badge && <span className={`badge b-${m.badge.toLowerCase()}`}>{m.badge}</span>}</div>
                <span className="maker">{m.maker}</span>
                <p>{m.tagline}</p>
                <div className="mfeat">
                  {tiers.length > 0 && <span>{tiers[tiers.length - 1]} max</span>}
                  {durs.length > 0 && <span>up to {Math.max(...durs)}s</span>}
                  {m.audio && <span>audio</span>}
                  {m.modes.start && <span>image→video</span>}
                  {m.modes.ref && <span>edit / refs</span>}
                </div>
              </button>
            )
          })}
        </div>
        <p className="fine">Prices are set by each provider and charged to your own Runware account. Draft with Fast/Mini/Lite models, then render finals with the top models.</p>
      </div>
    </div>
  )
}

function KeyModal({ current, onClose, onSave }: { current: string; onClose: () => void; onSave: (k: string, remember: boolean) => void }) {
  const [k, setK] = useState(current)
  const [remember, setRemember] = useState(current ? keyStore.remembered() : true)
  const [state, setState] = useState<'idle' | 'checking' | 'error'>('idle')
  const [msg, setMsg] = useState('')
  const save = async () => {
    const v = k.trim()
    if (!v) { onSave('', false); return }
    setState('checking'); setMsg('')
    try { await api('/api/key/check', v, { method: 'POST', body: '{}' }); onSave(v, remember) }
    catch (e) { setState('error'); setMsg((e as Error).message) }
  }
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal keymodal" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><h3>Connect your Runware key</h3><button className="x" onClick={onClose}>✕</button></div>
        <ol className="steps">
          <li>Create a free account at <a href="https://runware.ai" target="_blank" rel="noreferrer">runware.ai</a> and add a small balance.</li>
          <li>Open <b>API Keys</b> in the Runware dashboard and create a key.</li>
          <li>Paste it below. One key unlocks every model in Clipeeze.</li>
        </ol>
        <input className="keyinput" type="password" autoComplete="off" spellCheck={false} placeholder="Paste your Runware API key" value={k} onChange={e => { setK(e.target.value); setState('idle') }} onKeyDown={e => e.key === 'Enter' && save()} />
        <label className="check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember on this device</label>
        {msg && <p className="err-line">{msg}</p>}
        <div className="privacy">🔒 Your key stays in this browser. Clipeeze passes it to Runware for each request and never stores or logs it. You pay Runware directly — Clipeeze adds no fees.</div>
        <div className="modal-actions">
          {current && <button className="ghost" onClick={() => onSave('', false)}>Disconnect</button>}
          <span className="spacer" />
          <button className="generate" onClick={save} disabled={state === 'checking'}>{state === 'checking' ? 'Checking…' : 'Save key'}</button>
        </div>
      </div>
    </div>
  )
}

function Viewer({ job, onClose }: { job: Job; onClose: () => void }) {
  const [i, setI] = useState(0)
  const out = job.outputs[i]
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [onClose])
  return (
    <div className="overlay viewer" onClick={onClose}>
      <div className="viewer-body" onClick={e => e.stopPropagation()}>
        {job.kind === 'video' ? <video src={out.url} controls autoPlay loop playsInline /> : <img src={out.url} alt={job.prompt} />}
        <div className="viewer-meta">
          <p>{job.prompt}</p>
          <div className="row">
            <span className="tag">{job.modelName}</span>
            {job.outputs.length > 1 && job.outputs.map((_, x) => <button key={x} className={`tag ${x === i ? 'cost' : 'dim'}`} onClick={() => setI(x)}>{x + 1}</button>)}
            <span className="spacer" />
            <a className="generate small" href={out.url} target="_blank" rel="noreferrer" download>Download</a>
            <button className="ghost" onClick={onClose}>Close</button>
          </div>
          <p className="fine">Provider links can expire — download anything you want to keep.</p>
        </div>
      </div>
    </div>
  )
}
