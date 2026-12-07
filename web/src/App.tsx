import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { allModels, api, deleteMedia, putBlob, estimate, fileToDataUri, fixSettings, fmtCost, getMedia, keyStore, loadJobs, pollinations, pollinationsWait, priceTag, putMedia, saveJobs, toDataUri } from './lib'
import type { Job, Keys, Kind, Model, ModeKey, Settings } from './lib'
import { currentUser, deleteFromLibrary, initCloud, loadLibrary, loadVault, onAuth, saveToLibrary, saveVault, signInWithGoogle, signOut, signedUrl } from './cloud'
import type { User } from '@supabase/supabase-js'
import Design from './Design'

type Tab = Kind | 'design' | 'library'
type Plan = 'all' | 'google'
const ASPECT_ICON: Record<string, [number, number]> = { '16:9': [22, 12.4], '9:16': [12.4, 22], '1:1': [16, 16], '4:3': [20, 15], '3:4': [15, 20], '21:9': [24, 10.3], '3:2': [21, 14], '2:3': [14, 21], '4:5': [16, 20], '5:4': [20, 16] }

export default function App() {
  const [tab, setTab] = useState<Tab>('video')
  const [keys, setKeys] = useState<Keys>(keyStore.get())
  const [showKey, setShowKey] = useState(false)
  const [local, setLocal] = useState(false)
  const [jobs, setJobs] = useState<Job[]>(loadJobs)
  const [handoff, setHandoff] = useState<string | null>(null)
  const [viewer, setViewer] = useState<Job | null>(null)
  const [plan, setPlanState] = useState<Plan>(() => localStorage.getItem('clipeeze.plan') === 'google' ? 'google' : 'all')
  const setPlan = (p: Plan) => { setPlanState(p); localStorage.setItem('clipeeze.plan', p) }
  const models = useMemo(() => allModels(local).filter(m => plan === 'google' ? m.provider === 'google' : m.provider !== 'google'), [local, plan])

  const [user, setUser] = useState<User | null>(null)
  const [cloudOn, setCloudOn] = useState(false)
  const [syncNote, setSyncNote] = useState('')
  useEffect(() => {
    let off = () => {}
    fetch('/api/config').then(r => r.json()).then(async c => {
      setLocal(!!c.local)
      if (initCloud(c.supabaseUrl, c.supabaseKey)) {
        setCloudOn(true)
        setUser(await currentUser())
        off = onAuth(setUser)
      }
    }).catch(() => {})
    return () => off()
  }, [])

  // When someone signs in: restore their saved keys and library from their account.
  const userId = user?.id
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    ;(async () => {
      try {
        const vault = await loadVault()
        const local = keyStore.get()
        if (vault && Object.values(vault).some(Boolean)) {
          const merged = { runware: vault.runware || local.runware, cfToken: vault.cfToken || local.cfToken, cfAccount: vault.cfAccount || local.cfAccount, google: vault.google || local.google, anthropic: vault.anthropic || local.anthropic }
          if (!cancelled) { keyStore.set(merged, true); setKeys(merged) }
          if (JSON.stringify(merged) !== JSON.stringify(vault)) await saveVault(merged)
        } else if (Object.values(local).some(Boolean)) await saveVault(local)
      } catch { /* vault unavailable */ }
      try {
        const lib = await loadLibrary()
        if (!cancelled) setJobs(js => { const ids = new Set(lib.map(j => j.id)); return [...js.filter(j => !ids.has(j.id)), ...lib].sort((a, b) => b.createdAt - a.createdAt) })
      } catch { if (!cancelled) setSyncNote('Couldn’t load your saved library.') }
    })()
    return () => { cancelled = true }
  }, [userId])
  useEffect(() => { saveJobs(jobs) }, [jobs])

  // Save every finished generation to the signed-in user's library.
  const saving = useRef(new Set<string>())
  useEffect(() => {
    if (!userId) return
    for (const j of jobs) {
      if (j.status !== 'success' || j.saved || !j.outputs.length || saving.current.has(j.id)) continue
      saving.current.add(j.id)
      saveToLibrary(j).then(outputs => setJobs(js => js.map(x => x.id === j.id ? { ...x, outputs, saved: true } : x)))
        .catch(() => setSyncNote('Some items couldn’t be saved to your account yet. They’re still on this device.'))
        .finally(() => saving.current.delete(j.id))
    }
  }, [jobs, userId])
  const update = useCallback((id: string, patch: Partial<Job>) => setJobs(js => js.map(j => j.id === id ? { ...j, ...patch } : j)), [])

  const keyRef = useRef(keys); keyRef.current = keys
  const jobsRef = useRef(jobs); jobsRef.current = jobs
  useEffect(() => {
    const t = setInterval(async () => {
      for (const j of jobsRef.current.filter(j => j.status === 'processing' && j.taskUUID)) {
        if (Date.now() - j.createdAt > 45 * 60_000) { update(j.id, { status: 'error', error: 'Timed out waiting for the provider.' }); continue }
        if (j.provider === 'google') {
          if (!keyRef.current.google) continue
          try {
            const r = await fetch(`/api/google/video?id=${encodeURIComponent(j.taskUUID!)}`, { headers: { 'x-goog-key': keyRef.current.google } })
            if ((r.headers.get('content-type') || '').startsWith('video/')) {
              const ref = await putBlob(j.id, await r.blob())
              update(j.id, { status: 'success', outputs: [{ url: ref, cost: null }] })
            } else {
              const b = await r.json().catch(() => ({}))
              if (b.status === 'error' || (!r.ok && b.error)) update(j.id, { status: 'error', error: b.error || 'Google could not finish this video.' })
            }
          } catch { /* transient */ }
          continue
        }
        const key = keyRef.current.runware
        if (!key) continue
        try {
          const r = await api<{ status: string; outputs: Job['outputs']; error?: string }>(`/api/task/${j.taskUUID}`, { 'x-runware-key': key })
          if (r.status === 'success') update(j.id, { status: 'success', outputs: r.outputs })
          else if (r.status === 'error') update(j.id, { status: 'error', error: r.error })
        } catch { /* transient */ }
      }
    }, 4000)
    return () => clearInterval(t)
  }, [update])

  const submit = async (job: Job, model: Model, body: Record<string, unknown>) => {
    const k = keyRef.current
    if (model.provider === 'runware' && !k.runware) { setShowKey(true); return }
    if (model.provider === 'cloudflare' && (!k.cfToken || !k.cfAccount)) { setShowKey(true); return }
    if (model.provider === 'google' && !k.google) { setShowKey(true); return }
    setJobs(js => [job, ...js])
    try {
      if (model.provider === 'runware') {
        const r = await api<{ taskUUID: string; outputs: Job['outputs'] }>('/api/generate', { 'x-runware-key': k.runware }, { method: 'POST', body: JSON.stringify(body) })
        update(job.id, { taskUUID: r.taskUUID, status: r.outputs.length ? 'success' : 'processing', outputs: r.outputs })
      } else if (model.provider === 'google') {
        const gk = { 'x-goog-key': k.google }
        if (model.kind === 'video') {
          const r = await api<{ id: string }>('/api/google/video', gk, { method: 'POST', body: JSON.stringify({ prompt: body.prompt, aspect: body.aspect, tier: body.tier, startImage: body.startImage, endImage: body.endImage }) })
          update(job.id, { taskUUID: r.id, status: 'processing' })
        } else {
          update(job.id, { status: 'processing' })
          const r = await api<{ image?: string }>('/api/google/image', gk, { method: 'POST', body: JSON.stringify({ model: model.googleModel, prompt: body.prompt, aspect: body.aspect, tier: body.tier, refImages: body.refImages }) })
          if (!r.image) throw new Error('Google returned the image in a format Clipeeze cannot show yet.')
          update(job.id, { status: 'success', outputs: [{ url: await putMedia(job.id, r.image), cost: null }] })
        }
      } else if (model.provider === 'pollinations') {
        if (pollinationsWait()) update(job.id, { status: 'processing' })
        const url = await pollinations(String(body.prompt), job.aspect, job.id)
        update(job.id, { status: 'success', outputs: [{ url, cost: 0 }] })
      } else {
        update(job.id, { status: 'processing' })
        const path = model.provider === 'cloudflare' ? '/api/free/cloudflare' : '/api/free/local'
        const headers: Record<string, string> = model.provider === 'cloudflare' ? { 'x-cf-token': k.cfToken } : {}
        const r = await api<{ image: string }>(path, headers, { method: 'POST', body: JSON.stringify({ ...body, accountId: k.cfAccount }) })
        const ref = await putMedia(job.id, r.image)
        update(job.id, { status: 'success', outputs: [{ url: ref, cost: 0 }] })
      }
    } catch (e) { update(job.id, { status: 'error', error: (e as Error).message }) }
  }

  const remove = (j: Job) => { j.outputs.forEach(o => deleteMedia(o.url)); if (j.saved) deleteFromLibrary(j).catch(() => {}); setJobs(js => js.filter(x => x.id !== j.id)) }
  const logout = async () => {
    await signOut()
    keyStore.set({ runware: '', cfToken: '', cfAccount: '', google: '', anthropic: '' }, false)
    setKeys(keyStore.get())
    setJobs(js => js.filter(j => !j.saved))
  }
  const visible = tab === 'library' ? jobs : jobs.filter(j => j.kind === tab && j.provider !== 'claude')
  const spent = jobs.reduce((s, j) => s + j.outputs.reduce((a, o) => a + (o.cost ?? 0), 0), 0)
  const freeCount = jobs.filter(j => j.status === 'success' && j.provider && !['runware', 'google', 'claude'].includes(j.provider)).length
  const anyKey = !!(keys.runware || keys.cfToken || keys.google || keys.anthropic)

  return (
    <div className="app">
      <header className="top">
        <div className="brand" onClick={() => setTab('video')}><Logo /> <span>clipeeze</span></div>
        <nav className="tabs">
          {(['video', 'image', 'design', 'library'] as Tab[]).map(t => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'video' ? 'Video' : t === 'image' ? 'Image' : t === 'design' ? 'Design' : 'Library'}</button>
          ))}
        </nav>
        {tab !== 'design' && <div className="plan" role="radiogroup" aria-label="Model plan">
          <button role="radio" aria-checked={plan === 'all'} className={plan === 'all' ? 'on' : ''} onClick={() => setPlan('all')}>All models</button>
          <button role="radio" aria-checked={plan === 'google'} className={plan === 'google' ? 'on google' : ''} onClick={() => setPlan('google')}>Google AI</button>
        </div>}
        <div className="top-right">
          {(spent > 0 || freeCount > 0) && <span className="spent" title="Provider costs of generations on this device">Spent {spent > 0 ? fmtCost(spent) : '$0'}{freeCount ? ` · ${freeCount} free` : ''}</span>}
          <button className={`keybtn ${anyKey ? 'ok' : ''}`} onClick={() => setShowKey(true)}><span className="dot" />{anyKey ? 'Keys' : 'Connect keys'}</button>
          {cloudOn && (user ? <AccountMenu user={user} onLogout={logout} /> : <button className="gbtn" onClick={() => signInWithGoogle().catch(e => setSyncNote(e.message))}><GoogleG /> Sign in</button>)}
        </div>
      </header>

      {syncNote && <div className="note" onClick={() => setSyncNote('')}>{syncNote} <span>✕</span></div>}
      {tab === 'design' ? <main className="design-wrap"><Design keys={keys} onNeedKey={() => setShowKey(true)} onSaved={j => setJobs(js => [j, ...js])} /></main> :
      <main className="feed-wrap">
        {visible.length === 0 ? <Hero kind={tab === 'image' ? 'image' : 'video'} plan={plan} hasKey={plan === 'google' ? !!keys.google : anyKey} onKey={() => setShowKey(true)} onFree={() => { setPlan('all'); setTab('image') }} models={models} /> : (
          <div className="feed">
            {visible.map(j => <Card key={j.id} job={j} onOpen={() => setViewer(j)} onRemove={() => remove(j)}
              onAnimate={async url => {
                try {
                  let src = url
                  if (url.startsWith('sb:')) {
                    const signed = await signedUrl(url); if (!signed) return
                    const blob = await (await fetch(signed)).blob()
                    src = await new Promise<string>(res => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.readAsDataURL(blob) })
                  }
                  setHandoff(await toDataUri(src)); setTab('video')
                } catch { /* gone */ }
              }} />)}
          </div>
        )}
      </main>}

      {(tab === 'video' || tab === 'image') && models.some(m => m.kind === tab) && <Composer kind={tab} key={`${tab}-${plan}`} plan={plan} models={models.filter(m => m.kind === tab)} keys={keys} onSubmit={submit}
        handoff={tab === 'video' ? handoff : null} clearHandoff={() => setHandoff(null)} />}
      {showKey && <KeyModal current={keys} signedIn={!!user} onClose={() => setShowKey(false)} onSave={(k, remember) => {
        keyStore.set(k, remember || !!user); setKeys(k); setShowKey(false)
        if (user) saveVault(k).catch(() => setSyncNote('Couldn’t save your keys to your account. They’re saved on this device.'))
      }} />}
      {viewer && <Viewer job={viewer} onClose={() => setViewer(null)} />}
      <nav className="legal-links"><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a></nav>
    </div>
  )
}

function GoogleG() {
  return <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>
}

function AccountMenu({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h)
  }, [open])
  const meta = user.user_metadata || {}
  const name = (meta.full_name || meta.name || user.email || 'Account') as string
  const pic = meta.avatar_url as string | undefined
  return (
    <div className="acct" ref={ref}>
      <button className="avatar" onClick={() => setOpen(o => !o)} title={name}>{pic ? <img src={pic} alt="" referrerPolicy="no-referrer" /> : name.slice(0, 1).toUpperCase()}</button>
      {open && <div className="acct-pop">
        <b>{name}</b><span>{user.email}</span>
        <p>Your keys and generations are saved to this account.</p>
        <button className="ghost" onClick={() => { setOpen(false); onLogout() }}>Sign out</button>
      </div>}
    </div>
  )
}

function Logo() {
  return <svg width="26" height="26" viewBox="0 0 64 64" aria-hidden><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FF6A3D" /><stop offset="1" stopColor="#B44DFF" /></linearGradient></defs><path d="M22 14 L52 32 L22 50 Z" fill="url(#lg)" /><rect x="10" y="14" width="6" height="36" rx="3" fill="url(#lg)" /></svg>
}

function Hero({ kind, plan, hasKey, onKey, onFree, models }: { kind: Kind; plan: Plan; hasKey: boolean; onKey: () => void; onFree: () => void; models: Model[] }) {
  const picks = models.filter(m => m.kind === kind).slice(0, 8)
  return (
    <section className="hero">
      <div className="hero-glow" />
      <p className="eyebrow">{plan === 'google' ? 'Google AI Studio · Your own Gemini API key' : 'Free & paid models · No subscription · No markup'}</p>
      <h1>{plan === 'google' ? <>Every Google model<br />with your Gemini key</> : kind === 'video' ? <>Direct cinematic AI video<br />with the world's best models</> : <>Create AI images<br />free, or for fractions of a cent</>}</h1>
      <p className="sub">{plan === 'google'
        ? 'Nano Banana 2.1, Nano Banana 2, Lite, Pro and Gemini Omni video — straight from Google with your AI Studio key. Image and video models need billing enabled on your Google project.'
        : kind === 'video'
          ? 'Seedance 2.5, Veo 3.1, Kling, Wan and budget models from half a cent per second. Connect your own Runware key and pay only API prices.'
          : 'Free models with no signup, your free Cloudflare allowance, or premium models like Nano Banana, Seedream and FLUX — pick “Free” in the model list to stay at $0.'}</p>
      <div className="cta-row">
        {plan === 'google' ? <button className="cta" onClick={onKey}>{hasKey ? 'Manage keys' : 'Add your Google AI Studio key'}</button>
          : kind === 'image' ? <button className="cta" onClick={() => document.querySelector<HTMLTextAreaElement>('textarea')?.focus()}>Make a free image now</button>
            : <button className="cta" onClick={onKey}>{hasKey ? 'Manage keys' : 'Connect your key to start'}</button>}
        {kind === 'video' && <button className="ghost big" onClick={onFree}>Try free images first</button>}
      </div>
      <div className="model-strip">
        {picks.map((m, i) => <div className="chipcard" key={m.id} style={{ ['--i' as string]: i }}><b>{m.name}</b><span>{priceTag(m)}</span></div>)}
      </div>
    </section>
  )
}

function useMediaUrl(url?: string) {
  const [resolved, setResolved] = useState<string | undefined>(url?.startsWith('idb:') || url?.startsWith('sb:') ? undefined : url)
  useEffect(() => {
    if (url?.startsWith('sb:')) { let live = true; signedUrl(url).then(u => { if (live) setResolved(u) }); return () => { live = false } }
    if (!url?.startsWith('idb:')) { setResolved(url); return }
    let obj: string | undefined
    getMedia(url).then(b => { if (b) { obj = URL.createObjectURL(b); setResolved(obj) } })
    return () => { if (obj) URL.revokeObjectURL(obj) }
  }, [url])
  return resolved
}

function Card({ job, onOpen, onRemove, onAnimate }: { job: Job; onOpen: () => void; onRemove: () => void; onAnimate: (url: string) => void }) {
  const [w, h] = (job.aspect || '1:1').split(':').map(Number)
  const out = job.outputs[0]
  const src = useMediaUrl(out?.url)
  const cost = job.outputs.reduce((a, o) => a + (o.cost ?? 0), 0)
  const elapsed = useElapsed(job.status === 'processing' || job.status === 'submitting' ? job.createdAt : null)
  return (
    <article className={`card ${job.status}`}>
      <div className="media" style={{ aspectRatio: `${w} / ${h}` }} onClick={() => out && onOpen()}>
        {job.status === 'success' && src ? (
          job.kind === 'video' ? <video src={src} muted loop playsInline autoPlay preload="metadata" /> : <img src={src} alt={job.prompt} loading="lazy" />
        ) : job.status === 'error' ? (
          <div className="state err"><b>Failed</b><span>{job.error}</span></div>
        ) : (
          <div className="state busy"><div className="shimmer" /><b>{job.status === 'submitting' ? 'Sending…' : 'Generating…'}</b><span>{elapsed}{job.kind === 'video' ? ' · videos take 1–5 min' : job.provider === 'pollinations' ? ' · free queue' : ''}</span></div>
        )}
        {job.outputs.length > 1 && <span className="count">{job.outputs.length}</span>}
      </div>
      <div className="meta">
        <p title={job.prompt}>{job.prompt || <i>No prompt</i>}</p>
        <div className="row">
          <span className="tag">{job.modelName}</span>
          {[job.aspect, job.tier, job.duration ? `${job.duration}s` : null].filter(Boolean).map(t => <span key={t} className="tag dim">{t}</span>)}
          {job.status === 'success' && (job.provider === 'claude' ? <span className="tag dim">Made with Claude</span> : job.provider === 'google' ? <span className="tag dim">Billed by Google</span> : <span className={`tag ${cost > 0 ? 'cost' : 'free'}`}>{cost > 0 ? fmtCost(cost) : 'Free'}</span>)}
          <span className="spacer" />
          {out && src && job.kind === 'image' && <button className="ic" title="Animate this image" onClick={() => onAnimate(out.url)}>▶ Animate</button>}
          {src && <a className="ic" href={src} target="_blank" rel="noreferrer" download={`clipeeze-${job.id.slice(0, 8)}`}>↓</a>}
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

function Composer({ kind, plan, models, keys, onSubmit, handoff, clearHandoff }: { kind: Kind; plan: Plan; models: Model[]; keys: Keys; onSubmit: (j: Job, m: Model, b: Record<string, unknown>) => void; handoff: string | null; clearHandoff: () => void }) {
  const defaultId = () => { const saved = localStorage.getItem(`clipeeze.model.${kind}.${plan}`); return saved && models.some(m => m.id === saved) ? saved : (keys.cfToken && models.find(m => m.provider === 'cloudflare')?.id) || (keys.runware && models.find(m => m.provider === 'runware')?.id) || models[0].id }
  const [modelId, setModelId] = useState(defaultId)
  const model = models.find(m => m.id === modelId) || models[0]
  const [picker, setPicker] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [start, setStart] = useState<string | null>(null)
  const [end, setEnd] = useState<string | null>(null)
  const [refs, setRefs] = useState<string[]>([])
  const [audio, setAudio] = useState(true)
  const [draft, setDraft] = useState(false)
  const [count, setCount] = useState(1)
  const [err, setErr] = useState('')
  const [s, setS] = useState<Settings>({ aspect: kind === 'video' ? '16:9' : '1:1', tier: null, duration: null })

  useEffect(() => { if (handoff) { setStart(handoff); clearHandoff() } }, [handoff, clearHandoff])
  useEffect(() => { localStorage.setItem(`clipeeze.model.${kind}.${plan}`, model.id) }, [kind, plan, model.id])

  const modeKey: ModeKey = kind === 'image' ? (refs.length ? 'ref' : 'text') : start && end ? 'startEnd' : start ? 'start' : 'text'
  const mode = model.modes[modeKey] || model.modes.text!
  const supportsStart = kind === 'video' && !!model.modes.start
  const supportsEnd = kind === 'video' && !!model.modes.startEnd
  const supportsRefs = kind === 'image' && !!model.modes.ref
  const settings = useMemo(() => fixSettings(mode, s), [mode, s])
  const set = (k: keyof Settings, v: string | number) => setS(fixSettings(mode, { ...settings, [k]: v } as Settings, k))
  const useDraft = !!model.draft && draft
  const est = estimate(model, settings, { audio: model.audio ? audio : undefined, draft: useDraft, count: kind === 'image' ? count : 1 })

  const upload = async (f: File | undefined, apply: (d: string) => void) => {
    if (!f) return
    setErr('')
    try { apply(await fileToDataUri(f)) } catch (e) { setErr((e as Error).message) }
  }
  const go = () => {
    if (!prompt.trim() && !start && !refs.length) { setErr('Describe what you want to create.'); return }
    if (model.provider !== 'runware' && !prompt.trim()) { setErr('Describe the image you want.'); return }
    setErr('')
    const effStart = supportsStart ? start : null, effEnd = supportsEnd ? end : null
    const job: Job = {
      id: crypto.randomUUID(), kind, provider: model.provider, modelId: model.id, modelName: model.name, prompt: prompt.trim(),
      aspect: settings.aspect, tier: settings.tier, duration: settings.duration, status: 'submitting', outputs: [], createdAt: Date.now(),
    }
    onSubmit(job, model, {
      modelId: model.id, prompt: prompt.trim(), aspect: settings.aspect, tier: settings.tier, duration: settings.duration ?? undefined,
      startImage: effStart || undefined, endImage: effEnd || undefined, refImages: supportsRefs && refs.length ? refs : undefined,
      audio: model.audio ? audio : undefined, draft: useDraft || undefined, count: kind === 'image' ? count : 1,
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
            {refs.length < Math.max(model.maxRefs, 1) && <Slot label={refs.length ? 'Add' : 'Reference'} img={null} disabled={!supportsRefs} onFile={f => upload(f, d => setRefs(rs => [...rs, d]))} onClear={() => {}} />}
          </>}
        </div>
        <div className="main-col">
          <textarea value={prompt} maxLength={model.promptMax} placeholder={kind === 'video' ? 'Describe the scene, the camera move and the mood…' : 'Describe the image you want…'}
            onChange={e => setPrompt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) go() }} rows={2} />
          <div className="controls">
            <button className="model-pill" onClick={() => setPicker(true)}>
              <span className={`mdot ${model.provider === 'google' ? 'google' : model.provider !== 'runware' ? 'free' : ''}`} />{model.name}<span className="caret">▾</span>
            </button>
            {mode.aspects.length > 0 && <Menu label={<><AspectIcon a={settings.aspect!} />{settings.aspect}</>} options={mode.aspects} value={settings.aspect!} onPick={v => set('aspect', v)} render={v => <><AspectIcon a={v} />{v}</>} />}
            {mode.aspects.length === 0 && start && <span className="hint">Aspect follows your image</span>}
            {mode.tiers.length > 0 && <Menu label={settings.tier!} options={mode.tiers} value={settings.tier!} onPick={v => set('tier', v)} />}
            {mode.durations.length > 0 && <Menu label={`${settings.duration}s`} options={mode.durations.map(String)} value={String(settings.duration)} onPick={v => set('duration', Number(v))} render={v => `${v}s`} />}
            {model.audio && <button className={`toggle ${audio ? 'on' : ''}`} onClick={() => setAudio(a => !a)}>♪ Audio {audio ? 'on' : 'off'}</button>}
            {model.draft && <button className={`toggle ${draft ? 'on' : ''}`} title="Low-cost preview render" onClick={() => setDraft(d => !d)}>✎ Draft {draft ? 'on' : 'off'}</button>}
            {kind === 'image' && model.maxCount > 1 && <Menu label={`×${count}`} options={['1', '2', '3', '4'].slice(0, model.maxCount)} value={String(count)} onPick={v => setCount(Number(v))} render={v => `×${v}`} />}
            <span className="spacer" />
            <span className={`est ${est === 0 ? 'free' : ''}`} title="Estimate from the provider's published price list">{est === 0 ? 'Free' : est == null ? '' : `≈ ${fmtCost(est)}`}</span>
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

function Menu({ label, options, value, onPick, render }: { label: React.ReactNode; options: string[]; value: string; onPick: (v: string) => void; render?: (v: string) => React.ReactNode }) {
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
        <button key={o} className={o === value ? 'sel' : ''} onClick={() => { onPick(o); setOpen(false) }}>{render ? render(o) : o}</button>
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

type Filter = 'all' | 'free' | 'budget' | 'premium'
function ModelPicker({ models, current, onPick, onClose }: { models: Model[]; current: string; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<'featured' | 'price'>('featured')
  const kind = models[0]?.kind
  const budgetMax = kind === 'video' ? 0.04 : 0.01
  let shown = models.filter(m => `${m.name} ${m.maker} ${m.tagline}`.toLowerCase().includes(q.toLowerCase()))
  if (filter === 'free') shown = shown.filter(m => m.provider !== 'runware')
  if (filter === 'budget') shown = shown.filter(m => m.provider === 'runware' && m.from != null && m.from <= budgetMax)
  if (filter === 'premium') shown = shown.filter(m => m.provider === 'runware' && (m.from == null || m.from > budgetMax))
  if (sort === 'price') shown = [...shown].sort((a, b) => (a.provider === 'runware' ? a.from ?? 99 : -1) - (b.provider === 'runware' ? b.from ?? 99 : -1))
  const allFree = models.every(m => m.provider !== 'runware' && m.provider !== 'google')
  const isGoogle = models.every(m => m.provider === 'google')
  const hasFree = models.some(m => m.provider !== 'runware' && m.provider !== 'google')
  const filters: Filter[] = allFree || isGoogle ? [] : hasFree ? ['all', 'free', 'budget', 'premium'] : ['all', 'budget', 'premium']
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal picker" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><h3>Choose a model</h3><input autoFocus placeholder="Search models…" value={q} onChange={e => setQ(e.target.value)} /><button className="x" onClick={onClose}>✕</button></div>
        <div className="filters">
          {filters.map(f => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'free' ? 'Free' : f === 'budget' ? (kind === 'video' ? 'Budget (≤ 4¢/s)' : 'Budget (≤ 1¢)') : 'Premium'}</button>)}
          <span className="spacer" />
          {!allFree && !isGoogle && <button className={sort === 'price' ? 'on' : ''} onClick={() => setSort(s => s === 'price' ? 'featured' : 'price')}>↑ Cheapest first</button>}
        </div>
        <div className="grid">
          {shown.map(m => {
            const opts = Object.values(m.modes)
            const durs = [...new Set(opts.flatMap(o => o!.durations))]
            const tiers = [...new Set(opts.flatMap(o => o!.tiers))]
            return (
              <button key={m.id} className={`mcard ${m.id === current ? 'sel' : ''} ${m.provider !== 'runware' && m.provider !== 'google' ? 'isfree' : ''}`} onClick={() => onPick(m.id)}>
                <div className="mtop"><b>{m.name}</b>{m.badge && <span className={`badge b-${m.badge.toLowerCase()}`}>{m.badge}</span>}</div>
                <span className="maker">{m.maker}</span>
                <p>{m.tagline}</p>
                <div className="mfeat">
                  <span className={`price ${m.provider !== 'runware' ? 'free' : ''}`}>{priceTag(m)}</span>
                  {tiers.length > 0 && <span>{tiers[tiers.length - 1]} max</span>}
                  {durs.length > 0 && <span>up to {Math.max(...durs)}s</span>}
                  {m.audio && <span>audio</span>}
                  {m.draft && <span>draft mode</span>}
                  {m.modes.start && <span>image→video</span>}
                  {m.modes.ref && <span>edit / refs</span>}
                </div>
              </button>
            )
          })}
          {!shown.length && <p className="fine">No models match.</p>}
        </div>
        {isGoogle ? <p className="fine">Google models are billed by Google to the project behind your AI Studio key, at Google's own prices. Free-tier keys can't make images or video.</p> : <p className="fine">{hasFree ? 'Free models cost nothing. ' : ''}Paid models are charged by the provider to your own Runware account at their published API price. Tip: draft on Budget models, then render your final take on a Premium one.</p>}
      </div>
    </div>
  )
}

function KeyModal({ current, signedIn, onClose, onSave }: { current: Keys; signedIn: boolean; onClose: () => void; onSave: (k: Keys, remember: boolean) => void }) {
  const [k, setK] = useState<Keys>(current)
  const [remember, setRemember] = useState(current.runware || current.cfToken || current.google || current.anthropic ? keyStore.remembered() : true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const save = async () => {
    const next = { runware: k.runware.trim(), cfToken: k.cfToken.trim(), cfAccount: k.cfAccount.trim(), google: k.google.trim(), anthropic: (k.anthropic || '').trim() }
    setMsg('')
    if ((next.cfToken && !next.cfAccount) || (!next.cfToken && next.cfAccount)) { setMsg('Cloudflare needs both the account ID and the API token.'); return }
    if (next.cfAccount && !/^[a-f0-9]{32}$/i.test(next.cfAccount)) { setMsg('That Cloudflare account ID should be 32 letters/numbers (find it on your Cloudflare dashboard).'); return }
    if (next.anthropic && next.anthropic !== current.anthropic) {
      setBusy(true)
      try { await api('/api/design/key/check', { 'x-anthropic-key': next.anthropic }, { method: 'POST', body: '{}' }) }
      catch (e) { setBusy(false); setMsg((e as Error).message); return }
      setBusy(false)
    }
    if (next.google && next.google !== current.google) {
      setBusy(true)
      try { await api('/api/google/key/check', { 'x-goog-key': next.google }, { method: 'POST', body: '{}' }) }
      catch (e) { setBusy(false); setMsg((e as Error).message); return }
      setBusy(false)
    }
    if (next.runware && next.runware !== current.runware) {
      setBusy(true)
      try { await api('/api/key/check', { 'x-runware-key': next.runware }, { method: 'POST', body: '{}' }) }
      catch (e) { setBusy(false); setMsg((e as Error).message); return }
      setBusy(false)
    }
    onSave(next, remember)
  }
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal keymodal" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><h3>Your keys</h3><button className="x" onClick={onClose}>✕</button></div>
        <p className="fine top0">“Free Flash” images need no key at all. Add keys to unlock more.</p>

        <section className="keysec">
          <h4>Runware <span className="pill">All premium & budget models</span></h4>
          <ol className="steps">
            <li>Sign up at <a href="https://runware.ai" target="_blank" rel="noreferrer">runware.ai</a> — a business email gets <b>$2 free credit</b>.</li>
            <li>Create a key under <b>API Keys</b> and paste it here.</li>
          </ol>
          <input className="keyinput" type="password" autoComplete="off" spellCheck={false} placeholder="Runware API key" value={k.runware} onChange={e => setK({ ...k, runware: e.target.value })} />
        </section>

        <section className="keysec">
          <h4>Cloudflare <span className="pill free">Free FLUX images every day</span></h4>
          <ol className="steps">
            <li>Create a free account at <a href="https://dash.cloudflare.com/sign-up" target="_blank" rel="noreferrer">cloudflare.com</a> (no card needed).</li>
            <li>Copy your <b>Account ID</b> (dashboard → Workers & Pages, right side).</li>
            <li>Create an API token at <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">API Tokens</a> → Create Token → use the <b>Workers AI</b> template.</li>
          </ol>
          <div className="two">
            <input className="keyinput" autoComplete="off" spellCheck={false} placeholder="Account ID" value={k.cfAccount} onChange={e => setK({ ...k, cfAccount: e.target.value })} />
            <input className="keyinput" type="password" autoComplete="off" spellCheck={false} placeholder="Workers AI API token" value={k.cfToken} onChange={e => setK({ ...k, cfToken: e.target.value })} />
          </div>
        </section>

        <section className="keysec">
          <h4>Google AI Studio <span className="pill">Nano Banana & Gemini Omni video</span></h4>
          <ol className="steps">
            <li>Open <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a> and click <b>Create API key</b>.</li>
            <li>Image and video models need <b>billing turned on</b> for that project (AI Studio → Billing). Google bills you directly.</li>
          </ol>
          <input className="keyinput" type="password" autoComplete="off" spellCheck={false} placeholder="Google AI Studio (Gemini) API key" value={k.google} onChange={e => setK({ ...k, google: e.target.value })} />
        </section>

        <section className="keysec">
          <h4>Anthropic (Claude) <span className="pill">Design: posters, motion graphics, video editing</span></h4>
          <ol className="steps">
            <li>Open <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">console.anthropic.com → API keys</a> and click <b>Create Key</b>.</li>
            <li>Add a little credit under Billing. A poster or animation usually costs a few cents.</li>
          </ol>
          <input className="keyinput" type="password" autoComplete="off" spellCheck={false} placeholder="Anthropic API key (sk-ant-…)" value={k.anthropic || ''} onChange={e => setK({ ...k, anthropic: e.target.value })} />
        </section>

        {!signedIn && <label className="check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember on this device</label>}
        {msg && <p className="err-line">{msg}</p>}
        <div className="privacy">{signedIn
          ? '🔒 Your keys are saved encrypted to your Clipeeze account, so they follow you to any device you sign in on. They are only used to call the provider for your own requests. You pay providers directly — Clipeeze adds no fees.'
          : '🔒 Keys stay in this browser. Clipeeze passes them to the provider for each request and never stores or logs them. Sign in with Google to keep them on every device. You pay providers directly — Clipeeze adds no fees.'}</div>
        <div className="modal-actions">
          {(current.runware || current.cfToken || current.google || current.anthropic) && <button className="ghost" onClick={() => onSave({ runware: '', cfToken: '', cfAccount: '', google: '', anthropic: '' }, false)}>Remove all keys</button>}
          <span className="spacer" />
          <button className="generate" onClick={save} disabled={busy}>{busy ? 'Checking…' : 'Save'}</button>
        </div>
      </div>
    </div>
  )
}

function Viewer({ job, onClose }: { job: Job; onClose: () => void }) {
  const [i, setI] = useState(0)
  const src = useMediaUrl(job.outputs[i]?.url)
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [onClose])
  return (
    <div className="overlay viewer" onClick={onClose}>
      <div className="viewer-body" onClick={e => e.stopPropagation()}>
        {src && (job.kind === 'video' ? <video src={src} controls autoPlay loop playsInline /> : <img src={src} alt={job.prompt} />)}
        <div className="viewer-meta">
          <p>{job.prompt}</p>
          <div className="row">
            <span className="tag">{job.modelName}</span>
            {job.outputs.length > 1 && job.outputs.map((_, x) => <button key={x} className={`tag ${x === i ? 'cost' : 'dim'}`} onClick={() => setI(x)}>{x + 1}</button>)}
            <span className="spacer" />
            {src && <a className="generate small" href={src} target="_blank" rel="noreferrer" download={`clipeeze-${job.id.slice(0, 8)}`}>Download</a>}
            <button className="ghost" onClick={onClose}>Close</button>
          </div>
          <p className="fine">Provider links can expire — download anything you want to keep.</p>
        </div>
      </div>
    </div>
  )
}
