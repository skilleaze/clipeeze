import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, authHeaders, fileToDataUri, putBlob } from './lib'
import { Close, Download, Plus, Replay } from './icons'
import type { Job, Keys } from './lib'

type Mode = 'poster' | 'motion' | 'edit'
type ModelKey = 'sonnet' | 'opus' | 'haiku'
interface Turn { prompt: string; html: string; note: string }
interface Session { kind: 'poster' | 'motion'; aspect: string; duration: number; turns: Turn[] }

const POSTER_ASPECTS: Record<string, [number, number]> = { '4:5': [1080, 1350], '1:1': [1080, 1080], '9:16': [1080, 1920], '16:9': [1920, 1080], '3:4': [1080, 1440], 'A4': [1240, 1754] }
const MOTION_ASPECTS: Record<string, [number, number]> = { '9:16': [720, 1280], '1:1': [720, 720], '4:5': [720, 900], '16:9': [1280, 720] }
const MODELS: { key: ModelKey; label: string; hint: string }[] = [
  { key: 'sonnet', label: 'Claude Sonnet', hint: 'Best balance' },
  { key: 'opus', label: 'Claude Opus', hint: 'Top quality' },
  { key: 'haiku', label: 'Claude Haiku', hint: 'Fastest, cheapest' },
]
const POSTER_IDEAS = ['Luxury real-estate launch poster, gold on black, "Now Selling" with phone number', 'Instagram post for a 20% off weekend sale, bold and colourful', 'Event flyer for a property investment seminar in Dubai, date and RSVP']
const MOTION_IDEAS = ['10s promo: brand name reveal, three key benefits, call-to-action at the end', 'Kinetic typography quote, bold words punching in one by one', 'Logo reveal with light sweep and tagline']
const EDIT_IDEAS = ['Make a 30-second vertical reel from the best moments', 'Cut to 15 seconds, add a big title at the start and a call-to-action at the end', 'Remove the dull parts, speed up slow sections, add my logo top-right']

async function api(path: string, headers: Record<string, string>, body: unknown) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()), ...headers }, body: JSON.stringify(body) })
  if (!r.ok) { const b = await r.json().catch(() => ({})); throw new ApiError(b.error || `Request failed (${r.status})`, b.code) }
  return r
}

export default function Design({ keys, onNeedKey, onSaved, platform = false }: { keys: Keys; onNeedKey: () => void; onSaved: (j: Job) => void; platform?: boolean }) {
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem('clipeeze.design.mode') as Mode) || 'poster')
  useEffect(() => { localStorage.setItem('clipeeze.design.mode', mode) }, [mode])
  const anthropic = platform ? 'platform' : (keys as Keys & { anthropic?: string }).anthropic || ''
  return (
    <div className="design">
      <div className="design-modes">
        {(['poster', 'motion', 'edit'] as Mode[]).map(m => <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{m === 'poster' ? 'Poster' : m === 'motion' ? 'Motion' : 'Video edit'}</button>)}
        <span className="spacer" />
        <span className="hint">Powered by Claude</span>
      </div>
      {!anthropic && !platform && <div className="needkey"><span>Add your Anthropic API key to use Design. You pay Anthropic directly, usually a few cents per design.</span><button className="cta small" onClick={onNeedKey}>Add key</button></div>}
      {mode === 'edit' ? <VideoEditor apiKey={anthropic} onNeedKey={onNeedKey} onSaved={onSaved} /> : <Designer key={mode} kind={mode} apiKey={anthropic} onNeedKey={onNeedKey} onSaved={onSaved} />}
    </div>
  )
}

function Designer({ kind, apiKey, onNeedKey, onSaved }: { kind: 'poster' | 'motion'; apiKey: string; onNeedKey: () => void; onSaved: (j: Job) => void }) {
  const store = `clipeeze.design.${kind}`
  const [s, setS] = useState<Session>(() => { try { return JSON.parse(localStorage.getItem(store) || '') } catch { return { kind, aspect: kind === 'poster' ? '4:5' : '9:16', duration: 8, turns: [] } } })
  const [assets, setAssets] = useState<string[]>([])
  const [prompt, setPrompt] = useState('')
  const [model, setModel] = useState<ModelKey>('sonnet')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [replay, setReplay] = useState(0)
  useEffect(() => { try { localStorage.setItem(store, JSON.stringify(s)) } catch { /* full */ } }, [s, store])
  const aspects = kind === 'poster' ? POSTER_ASPECTS : MOTION_ASPECTS
  const [W, H] = aspects[s.aspect] || Object.values(aspects)[0]
  const current = s.turns[s.turns.length - 1]
  const input = useRef<HTMLInputElement>(null)

  const generate = async () => {
    if (!apiKey) { onNeedKey(); return }
    if (!prompt.trim()) { setErr(current ? 'Describe what to change.' : 'Describe what you want to make.'); return }
    setErr(''); setBusy(current ? 'Claude is revising your design…' : 'Claude is designing…'); setSaved(null)
    try {
      const r = await api('/api/design/generate', { 'x-anthropic-key': apiKey }, { kind, prompt: prompt.trim(), aspect: s.aspect, duration: s.duration, model, assets, history: s.turns.map(t => ({ prompt: t.prompt, html: t.html })) })
      const b = await r.json()
      setS(x => ({ ...x, turns: [...x.turns, { prompt: prompt.trim(), html: b.html, note: b.note }].slice(-8) }))
      setPrompt('')
    } catch (e) { setErr((e as Error).message) } finally { setBusy('') }
  }

  const exportIt = async () => {
    if (!current) return
    setErr(''); setSaved(null)
    const id = crypto.randomUUID()
    try {
      let blob: Blob
      if (kind === 'poster') {
        setBusy('Rendering high-resolution PNG…')
        const r = await api('/api/design/render', {}, { kind, html: current.html, aspect: s.aspect, assets })
        blob = await r.blob()
      } else {
        setBusy('Rendering MP4… 0%')
        const r = await api('/api/design/render', {}, { kind, html: current.html, aspect: s.aspect, duration: s.duration, assets })
        const { id: jobId } = await r.json()
        for (;;) {
          await new Promise(res => setTimeout(res, 2000))
          const p = await fetch(`/api/design/render/${jobId}`)
          if ((p.headers.get('content-type') || '').startsWith('video/')) { blob = await p.blob(); break }
          const j = await p.json()
          if (j.status === 'error') throw new Error(j.error || 'Render failed')
          setBusy(`Rendering MP4… ${Math.round((j.progress || 0) * 100)}%`)
        }
      }
      const ref = await putBlob(id, blob)
      setSaved(URL.createObjectURL(blob))
      const [aw, ah] = s.aspect === 'A4' ? [3, 4] : s.aspect.split(':').map(Number)
      onSaved({ id, kind: kind === 'poster' ? 'image' : 'video', provider: 'claude' as Job['provider'], modelId: `claude-${model}`, modelName: kind === 'poster' ? 'Claude Poster' : 'Claude Motion', prompt: s.turns[0]?.prompt || '', aspect: `${aw}:${ah}`, tier: null, duration: kind === 'motion' ? s.duration : null, status: 'success', outputs: [{ url: ref, cost: null }], createdAt: Date.now() })
    } catch (e) { setErr((e as Error).message) } finally { setBusy('') }
  }

  return (
    <div className="studio">
      <aside className="panel">
        {current ? <>
          <div className="turns">{s.turns.map((t, i) => <div key={i} className="turn"><b>{i === 0 ? 'Brief' : `Change ${i}`}</b><span>{t.prompt}</span>{t.note && <i>{t.note}</i>}</div>)}</div>
          <label className="lbl">What should change?</label>
          <textarea rows={3} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="e.g. Make the headline bigger, use our gold colour #C8A24A, add the phone number at the bottom" />
        </> : <>
          <label className="lbl">{kind === 'poster' ? 'Describe your poster or graphic' : 'Describe your motion graphic'}</label>
          <textarea rows={5} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder={kind === 'poster' ? 'Brand, headline, details, colours, mood…' : 'What happens, the message, brand colours, style…'} />
          <div className="ideas">{(kind === 'poster' ? POSTER_IDEAS : MOTION_IDEAS).map(i => <button key={i} onClick={() => setPrompt(i)}>{i}</button>)}</div>
        </>}
        <label className="lbl">Images to use (logo, photos) <span className="opt">optional</span></label>
        <div className="assets">
          {assets.map((a, i) => <div key={i} className="asset"><img src={a} alt="" /><button onClick={() => setAssets(x => x.filter((_, j) => j !== i))} title="Remove"><Close size={10} /></button></div>)}
          {assets.length < 6 && <button className="asset add" onClick={() => input.current?.click()} title="Add image"><Plus /></button>}
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden multiple onChange={async e => {
            const files = [...(e.target.files || [])].slice(0, 6 - assets.length); e.target.value = ''
            for (const f of files) { try { const d = await fileToDataUri(f, true); setAssets(x => [...x, d]) } catch (er) { setErr((er as Error).message) } }
          }} />
        </div>
        <label className="lbl">Size</label>
        <div className="chips">{Object.keys(aspects).map(a => <button key={a} className={s.aspect === a ? 'on' : ''} onClick={() => setS(x => ({ ...x, aspect: a }))}>{a}</button>)}</div>
        {kind === 'motion' && <><label className="lbl">Length</label>
          <div className="chips">{[5, 8, 10, 15, 20].map(d => <button key={d} className={s.duration === d ? 'on' : ''} onClick={() => setS(x => ({ ...x, duration: d }))}>{d}s</button>)}</div></>}
        <label className="lbl">Claude model</label>
        <div className="chips">{MODELS.map(m => <button key={m.key} title={m.hint} className={model === m.key ? 'on' : ''} onClick={() => setModel(m.key)}>{m.label.replace('Claude ', '')}</button>)}</div>
        {err && <p className="err-line">{err}</p>}
        <div className="row gap">
          <button className="generate" disabled={!!busy} onClick={generate}>{current ? 'Apply change' : 'Generate with Claude'}</button>
          {current && <button className="ghost" disabled={!!busy} onClick={() => { setS(x => ({ ...x, turns: [] })); setSaved(null) }}>Start over</button>}
        </div>
        {current && <p className="fine">Changed the size? Type “fit the new size” and click Apply change so Claude re-lays it out.</p>}
      </aside>
      <section className="stage">
        <div className="stage-bar">
          <span>{current ? `${W}×${H}${kind === 'motion' ? ` · ${s.duration}s` : ''}` : 'Preview'}</span>
          <span className="spacer" />
          {current && kind === 'motion' && <button className="ghost" onClick={() => setReplay(r => r + 1)}><Replay /> Replay</button>}
          {current && <button className="generate small" disabled={!!busy} onClick={exportIt}>{kind === 'poster' ? 'Save PNG' : 'Render MP4'}</button>}
          {saved && <a className="ghost" href={saved} download={`clipeeze-${kind}.${kind === 'poster' ? 'png' : 'mp4'}`}><Download /> Download</a>}
        </div>
        <div className="canvas-wrap">
          {current ? <Preview html={current.html} assets={assets} w={W} h={H} replay={replay} /> : <div className="empty-stage"><b>{kind === 'poster' ? 'Your poster appears here' : 'Your animation plays here'}</b><span>Claude writes the design as code, so text, colours and logos come out exact. Ask for changes in plain words.</span></div>}
          {busy && <div className="busy-over"><div className="spinner" /><span>{busy}</span></div>}
        </div>
        {saved && <p className="fine center">Saved to your Library{kind === 'motion' ? '' : ''}.</p>}
      </section>
    </div>
  )
}

function Preview({ html, assets, w, h, replay }: { html: string; assets: string[]; w: number; h: number; replay: number }) {
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [scale, setScale] = useState(0.3)
  const key = useMemo(() => `${html.length}-${replay}-${Math.random()}`, [html, replay])
  useEffect(() => {
    const el = box.current; if (!el) return
    const fit = () => setScale(Math.min(el.clientWidth / w, el.clientHeight / h, 1))
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect()
  }, [w, h])
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.data?.type !== 'clipeeze-frame-ready') return
      frame.current?.contentWindow?.postMessage({ type: 'clipeeze-design', html, assets }, '*')
    }
    window.addEventListener('message', onMsg); return () => window.removeEventListener('message', onMsg)
  }, [html, assets, key])
  return (
    <div className="preview-box" ref={box}>
      <div style={{ width: w * scale, height: h * scale }} className="preview-scale">
        <iframe key={key} ref={frame} title="Design preview" src="/design-frame.html" sandbox="allow-scripts" style={{ width: w, height: h, transform: `scale(${scale})` }} />
      </div>
    </div>
  )
}

interface Clip { id: string; name: string; duration: number; width: number; height: number; progress?: number }
function VideoEditor({ apiKey, onNeedKey, onSaved }: { apiKey: string; onNeedKey: () => void; onSaved: (j: Job) => void }) {
  const [clips, setClips] = useState<Clip[]>([])
  const [uploading, setUploading] = useState<{ name: string; pct: number } | null>(null)
  const [logo, setLogo] = useState<string | null>(null)
  const [aspect, setAspect] = useState('9:16')
  const [model, setModel] = useState<ModelKey>('sonnet')
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [result, setResult] = useState<{ url: string; summary: string } | null>(null)
  const vid = useRef<HTMLInputElement>(null)
  const lg = useRef<HTMLInputElement>(null)

  const upload = (file: File) => new Promise<void>((resolve) => {
    if (file.size > 300 * 1024 * 1024) { setErr('Videos must be under 300 MB.'); resolve(); return }
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/edit/upload')
    xhr.setRequestHeader('Content-Type', file.type || 'video/mp4')
    xhr.upload.onprogress = e => setUploading({ name: file.name, pct: e.total ? Math.round(e.loaded / e.total * 100) : 0 })
    xhr.onload = () => {
      setUploading(null)
      try { const b = JSON.parse(xhr.responseText); if (xhr.status >= 400) setErr(b.error || 'Upload failed'); else setClips(c => [...c, { id: b.id, name: file.name, duration: b.duration, width: b.width, height: b.height }]) } catch { setErr('Upload failed') }
      resolve()
    }
    xhr.onerror = () => { setUploading(null); setErr('Upload failed. Check your connection.'); resolve() }
    setUploading({ name: file.name, pct: 0 }); xhr.send(file)
  })

  const run = async () => {
    if (!apiKey) { onNeedKey(); return }
    if (!clips.length) { setErr('Upload at least one clip.'); return }
    if (!instruction.trim()) { setErr('Tell Claude how to edit it.'); return }
    setErr(''); setResult(null); setBusy('Starting…')
    try {
      const r = await api('/api/edit/run', { 'x-anthropic-key': apiKey }, { clips: clips.map(c => c.id), instruction: instruction.trim(), aspect, logo, model })
      const { id } = await r.json()
      let summary = ''
      for (;;) {
        await new Promise(res => setTimeout(res, 2500))
        const p = await fetch(`/api/edit/job/${id}`)
        const j = await p.json()
        if (j.status === 'error') throw new Error(j.error || 'Edit failed')
        summary = j.summary || summary
        if (j.status === 'success') break
        setBusy(j.step || 'Working…')
      }
      setBusy('Downloading result…')
      const blob = await (await fetch(`/api/edit/job/${id}?download=1`)).blob()
      const jobId = crypto.randomUUID()
      const ref = await putBlob(jobId, blob)
      setResult({ url: URL.createObjectURL(blob), summary })
      onSaved({ id: jobId, kind: 'video', provider: 'claude' as Job['provider'], modelId: `claude-edit-${model}`, modelName: 'Claude Edit', prompt: instruction.trim(), aspect: aspect === 'auto' ? null : aspect, tier: null, duration: null, status: 'success', outputs: [{ url: ref, cost: null }], createdAt: Date.now() })
    } catch (e) { setErr((e as Error).message) } finally { setBusy('') }
  }

  return (
    <div className="studio">
      <aside className="panel">
        <label className="lbl">Your clips</label>
        <div className="clips">
          {clips.map((c, i) => <div key={c.id} className="clipitem"><b>Clip {i + 1}</b><span>{c.name}</span><em>{c.duration.toFixed(1)}s · {c.width}×{c.height}</em><button onClick={() => setClips(x => x.filter(y => y.id !== c.id))} title="Remove"><Close size={12} /></button></div>)}
          {uploading && <div className="clipitem"><b>Uploading</b><span>{uploading.name}</span><em>{uploading.pct}%</em></div>}
          {clips.length < 8 && !uploading && <button className="ghost" onClick={() => vid.current?.click()}><Plus /> Add video</button>}
          <input ref={vid} type="file" accept="video/mp4,video/quicktime,video/webm" hidden multiple onChange={async e => { const files = [...(e.target.files || [])]; e.target.value = ''; for (const f of files) await upload(f) }} />
        </div>
        <label className="lbl">Logo <span className="opt">optional</span></label>
        <div className="assets">
          {logo ? <div className="asset"><img src={logo} alt="" /><button onClick={() => setLogo(null)} title="Remove"><Close size={10} /></button></div> : <button className="asset add" onClick={() => lg.current?.click()} title="Add logo"><Plus /></button>}
          <input ref={lg} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setLogo(await fileToDataUri(f, true)) }} />
        </div>
        <label className="lbl">Output</label>
        <div className="chips">{['9:16', '16:9', '1:1', '4:5', 'auto'].map(a => <button key={a} className={aspect === a ? 'on' : ''} onClick={() => setAspect(a)}>{a === 'auto' ? 'Original' : a}</button>)}</div>
        <label className="lbl">How should Claude edit it?</label>
        <textarea rows={4} value={instruction} onChange={e => setInstruction(e.target.value)} placeholder="e.g. Make a 30s reel, start with the drone shot, add the title 'Marina Heights — now selling', end with our phone number" />
        <div className="ideas">{EDIT_IDEAS.map(i => <button key={i} onClick={() => setInstruction(i)}>{i}</button>)}</div>
        <label className="lbl">Claude model</label>
        <div className="chips">{MODELS.map(m => <button key={m.key} title={m.hint} className={model === m.key ? 'on' : ''} onClick={() => setModel(m.key)}>{m.label.replace('Claude ', '')}</button>)}</div>
        {err && <p className="err-line">{err}</p>}
        <button className="generate" disabled={!!busy || !!uploading} onClick={run}>Edit with Claude</button>
        <p className="fine">Claude watches frames from your clips and plans the cuts, order, speed, framing, titles, logo and fades. It can't hear speech, so captions of what's said aren't automatic yet.</p>
      </aside>
      <section className="stage">
        <div className="stage-bar"><span>{result ? result.summary || 'Edited video' : 'Result'}</span><span className="spacer" />{result && <a className="generate small" href={result.url} download="clipeeze-edit.mp4"><Download /> Download</a>}</div>
        <div className="canvas-wrap">
          {result ? <video className="result-video" src={result.url} controls autoPlay playsInline /> : <div className="empty-stage"><b>Your edited video appears here</b><span>Upload clips (up to 8, 300 MB each), describe the edit, and Claude does the rest. Saved to your Library automatically.</span></div>}
          {busy && <div className="busy-over"><div className="spinner" /><span>{busy}</span></div>}
        </div>
      </section>
    </div>
  )
}
