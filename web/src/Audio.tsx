import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api, authHeaders, putBlob } from './lib'
import type { Job } from './lib'
import { Close, Play, Plus } from './icons'

type Voice = { id: string; name: string; preview: string | null; gender: string; accent: string; age: string; about: string }
type Mine = { id: string; name: string; kind: 'clone' | 'design' }
type Info = { available: boolean; voices: Voice[]; mine: Mine[]; maxVoices: number; free: { voicePerDay: number; musicPerDay: number } }
type Mode = 'speak' | 'voice' | 'sfx' | 'music'

const SAY = 'Welcome to Clipeazy. Type anything and hear it in a natural, human voice.'
const SFX_IDEAS = ['Rain on a window with distant thunder', 'Crowd cheering in a stadium', 'Whoosh transition for a video', 'Door creaking open slowly']
const MUSIC_IDEAS = ['Upbeat pop for a product launch reel', 'Calm lo-fi beat for studying', 'Epic cinematic trailer music', 'Warm acoustic guitar for a travel vlog']
const DESIGN_IDEA = 'A warm, friendly young woman with a clear American accent, upbeat and confident, perfect for social media ads.'

const fileToUri = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(f) })

async function audioCall(path: string, body: unknown): Promise<Blob> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify(body) })
  if (!r.ok) {
    const b = await r.json().catch(() => ({}))
    throw new ApiError(b.error || 'Something went wrong. Try again.', b.code)
  }
  return r.blob()
}

export default function Audio({ onCreated, onBilling }: { onCreated: (j: Job) => void; onBilling: (code: string) => void }) {
  const [info, setInfo] = useState<Info | null>(null)
  const [mode, setMode] = useState<Mode>('speak')
  const [text, setText] = useState('')
  const [voice, setVoice] = useState('')
  const [filter, setFilter] = useState<'all' | 'female' | 'male'>('all')
  const [prompt, setPrompt] = useState('')
  const [secs, setSecs] = useState(5)
  const [musicSecs, setMusicSecs] = useState(30)
  const [instrumental, setInstrumental] = useState(false)
  const [tier, setTier] = useState<'free' | 'pro'>('free')
  const [lyrics, setLyrics] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [playing, setPlaying] = useState('')
  const player = useRef<HTMLAudioElement | null>(null)

  const load = () => api<Info>('/api/audio/info', {}).then(setInfo).catch(() => setInfo({ available: false, voices: [], mine: [], maxVoices: 5, free: { voicePerDay: 20, musicPerDay: 3 } }))
  useEffect(() => { load() }, [])
  useEffect(() => { setErr(''); setTier('free') }, [mode])

  const voices = useMemo(() => (info?.voices || []).filter(v => filter === 'all' || v.gender === filter), [info, filter])
  useEffect(() => { if (info && !voice) setVoice(info.mine[0]?.id || info.voices[0]?.id || '') }, [info, voice])

  const play = (id: string, src: string) => {
    player.current?.pause()
    if (playing === id) { setPlaying(''); return }
    const a = new window.Audio(src); player.current = a; setPlaying(id)
    a.onended = () => setPlaying(''); a.play().catch(() => setPlaying(''))
  }
  const sample = async (id: string) => {
    try { const b = await audioCall('/api/audio/sample', { voice: id }); play(id, URL.createObjectURL(b)) }
    catch (e) { setErr((e as Error).message) }
  }

  const finish = async (blob: Blob, name: string, p: string, seconds: number | null) => {
    const id = crypto.randomUUID()
    const ref = await putBlob(id, blob)
    onCreated({ id, kind: 'audio', provider: 'elevenlabs' as Job['provider'], modelId: `audio-${mode}`, modelName: name, prompt: p, aspect: null, tier: null, duration: seconds, status: 'success', outputs: [{ url: ref, cost: null }], createdAt: Date.now() })
  }
  const run = async (fn: () => Promise<void>) => {
    setErr(''); setBusy(true)
    try { await fn() } catch (e) {
      const code = (e as ApiError).code
      if (code) onBilling(code)
      setErr((e as Error).message)
    } finally { setBusy(false) }
  }
  const voiceName = [...(info?.mine || []), ...(info?.voices || [])].find(v => v.id === voice)?.name || 'Voice'

  if (!info) return <div className="avatar-wrap"><div className="glass av-card"><p className="muted">Loading…</p></div></div>
  return (
    <div className="avatar-wrap">
      <div className="av-head">
        <h1>Make audio</h1>
        <p>Free voiceovers and free voice cloning, plus sound effects and music. Just type what you want.</p>
      </div>
      {!info.available && <div className="glass av-note">Audio is being set up and will be ready soon.</div>}
      <div className="seg big audio-modes">
        {([['speak', 'Voiceover'], ['voice', 'My voices'], ['sfx', 'Sound effects'], ['music', 'Music']] as [Mode, string][]).map(([m, l]) =>
          <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{l}</button>)}
      </div>

      {mode === 'speak' && <div className="av-grid two">
        <section className="glass av-card">
          <div className="step"><span>1</span><b>What should it say?</b></div>
          <textarea className="av-script" maxLength={5000} placeholder={SAY} value={text} onChange={e => setText(e.target.value)} />
          <div className="av-meta"><span>{text.trim() ? `About ${Math.max(1, Math.round(text.trim().split(/\s+/).length / 2.5))} seconds` : 'Up to about 5 minutes'}</span>{!text && <button className="link" onClick={() => setText(SAY)}>Use example</button>}</div>
        </section>
        <section className="glass av-card">
          <div className="step"><span>2</span><b>Pick a voice</b></div>
          {info.mine.length > 0 && <>
            <div className="voice-head"><b>Your voices</b></div>
            <div className="voices">{info.mine.map(v => (
              <div key={v.id} className={`voice ${voice === v.id ? 'on' : ''}`} onClick={() => setVoice(v.id)}>
                <button className="play" onClick={e => { e.stopPropagation(); sample(v.id) }} title="Listen">{playing === v.id ? <span className="bars" /> : <Play />}</button>
                <div><b>{v.name}</b><small>{v.kind === 'clone' ? 'Cloned voice' : 'Designed voice'}</small></div>
              </div>))}</div>
          </>}
          <div className="voice-head"><b>Voice library</b><div className="seg small">{(['all', 'female', 'male'] as const).map(f => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'female' ? 'Female' : 'Male'}</button>)}</div></div>
          <div className="voices">{voices.map(v => (
            <div key={v.id} className={`voice ${voice === v.id ? 'on' : ''}`} onClick={() => setVoice(v.id)}>
              <button className="play" onClick={e => { e.stopPropagation(); sample(v.id) }} title="Listen">{playing === v.id ? <span className="bars" /> : <Play />}</button>
              <div><b>{v.name}</b><small>{v.about}</small></div>
            </div>))}</div>
          <Tier tier={tier} setTier={setTier} free={`Free · ${info.free.voicePerDay} a day, up to 1,500 letters`} pro="Pro · faster, up to 5,000 letters" />
          {err && <p className="err-line">{err}</p>}
          <button className="cta wide" disabled={busy || !info.available || !text.trim() || !voice || (tier === 'free' && text.trim().length > 1500)}
            onClick={() => run(async () => { const b = await audioCall('/api/audio/speech', { text: text.trim(), voice, tier }); await finish(b, `Voiceover · ${voiceName}`, text.trim(), null) })}>
            {busy ? 'Creating…' : 'Create voiceover'}</button>
          <button className="link center" onClick={() => setMode('voice')}>Want your own voice? Clone it</button>
        </section>
      </div>}

      {mode === 'voice' && <MyVoices info={info} reload={load} onBilling={onBilling} onUse={id => { setVoice(id); setMode('speak') }} play={play} playing={playing} sample={sample} />}

      {(mode === 'sfx' || mode === 'music') && <div className="av-grid one">
        <section className="glass av-card">
          <div className="step"><span>1</span><b>{mode === 'sfx' ? 'Describe the sound' : 'Describe the music'}</b></div>
          <textarea className="av-script short" maxLength={mode === 'sfx' ? 450 : 2000} placeholder={mode === 'sfx' ? 'e.g. Footsteps on gravel, slow and heavy (up to 10 seconds)' : 'e.g. Energetic electronic track with a catchy beat for a fitness reel'} value={prompt} onChange={e => setPrompt(e.target.value)} />
          <div className="chips">{(mode === 'sfx' ? SFX_IDEAS : MUSIC_IDEAS).map(i => <button key={i} onClick={() => setPrompt(i)}>{i}</button>)}</div>
          <div className="step"><span>2</span><b>{mode === 'music' ? 'Choose' : 'How long?'}</b></div>
          {mode === 'music' && <Tier tier={tier} setTier={setTier} free={`Free · ${info.free.musicPerDay} tracks a day`} pro="Pro · real singing, lyrics, radio quality" />}
          {mode === 'music' && tier === 'pro' && !instrumental && <textarea className="av-script short" maxLength={3000} placeholder="Optional: your own lyrics. Leave empty and we write them for you." value={lyrics} onChange={e => setLyrics(e.target.value)} />}
          {!(mode === 'music' && tier === 'pro') && <div className="seg">{(mode === 'sfx' ? [3, 5, 10] : [30, 60, 120]).map(s => {
            const cur = mode === 'sfx' ? secs : musicSecs
            return <button key={s} className={cur === s ? 'on' : ''} onClick={() => mode === 'sfx' ? setSecs(s) : setMusicSecs(s)}>{s < 60 ? `${s} sec` : `${s / 60} min`}</button>
          })}</div>}
          {mode === 'music' && <label className="check"><input type="checkbox" checked={instrumental} onChange={e => setInstrumental(e.target.checked)} /> Instrumental only (no singing)</label>}
          {err && <p className="err-line">{err}</p>}
          <button className="cta wide" disabled={busy || !info.available || !prompt.trim()} onClick={() => run(async () => {
            const b = mode === 'sfx'
              ? await audioCall('/api/audio/sfx', { prompt: prompt.trim(), seconds: secs })
              : await audioCall('/api/audio/music', { prompt: prompt.trim(), seconds: musicSecs, instrumental, tier, lyrics: tier === 'pro' ? lyrics.trim() : '' })
            await finish(b, mode === 'sfx' ? 'Sound effect' : tier === 'pro' ? 'Music Pro' : 'Music', prompt.trim(), mode === 'sfx' ? secs : tier === 'pro' ? null : musicSecs)
          })}>{busy ? (mode === 'music' ? 'Composing… (up to a minute)' : 'Creating…') : mode === 'sfx' ? 'Create sound' : 'Create music'}</button>
        </section>
      </div>}
    </div>
  )
}

function MyVoices({ info, reload, onBilling, onUse, play, playing, sample }: {
  info: Info; reload: () => void; onBilling: (c: string) => void; onUse: (id: string) => void
  play: (id: string, src: string) => void; playing: string; sample: (id: string) => void
}) {
  const [how, setHow] = useState<'clone' | 'design'>('clone')
  const [name, setName] = useState('')
  const [file, setFile] = useState<{ blob: Blob; label: string } | null>(null)
  const [consent, setConsent] = useState(false)
  const [rec, setRec] = useState<MediaRecorder | null>(null)
  const [recSecs, setRecSecs] = useState(0)
  const [desc, setDesc] = useState('')
  const [made, setMade] = useState<{ name: string; sample: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const timer = useRef<number | null>(null)
  const full = info.mine.length >= info.maxVoices

  const go = async (fn: () => Promise<void>) => {
    setErr(''); setBusy(true)
    try { await fn() } catch (e) { const c = (e as ApiError).code; if (c) onBilling(c); setErr((e as Error).message) } finally { setBusy(false) }
  }
  const record = async () => {
    if (rec) { rec.stop(); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mr = new MediaRecorder(stream); const parts: Blob[] = []
      mr.ondataavailable = e => parts.push(e.data)
      mr.onstop = () => {
        stream.getTracks().forEach(t => t.stop()); if (timer.current) clearInterval(timer.current)
        setRec(null); setFile({ blob: new Blob(parts, { type: mr.mimeType || 'audio/webm' }), label: 'Your recording' })
      }
      mr.start(); setRec(mr); setRecSecs(0)
      timer.current = window.setInterval(() => setRecSecs(s => { if (s >= 119) mr.stop(); return s + 1 }), 1000)
    } catch { setErr('Allow microphone access to record, or upload a file instead.') }
  }
  const clone = () => go(async () => {
    const audio = await fileToUri(file!.blob)
    const r = await api<{ name: string; sample: string }>('/api/audio/clone', {}, { method: 'POST', body: JSON.stringify({ name: name.trim(), audio, consent }) })
    setName(''); setFile(null); setConsent(false); setMade(r); play('made', r.sample); reload()
  })
  const design = () => go(async () => {
    const r = await api<{ name: string; sample: string }>('/api/audio/design', {}, { method: 'POST', body: JSON.stringify({ description: desc.trim(), name: name.trim() }) })
    setName(''); setDesc(''); setMade(r); play('made', r.sample); reload()
  })
  const del = (id: string) => go(async () => { await api(`/api/audio/voices/${id}`, {}, { method: 'DELETE' }); reload() })

  return (
    <div className="av-grid two">
      <section className="glass av-card">
        <div className="step"><span>+</span><b>Add a voice</b></div>
        {made && <div className="made-note"><b>{made.name} is ready.</b> <button className="link" onClick={() => play('made', made.sample)}>{playing === 'made' ? 'Playing…' : 'Listen again'}</button></div>}
        <div className="seg"><button className={how === 'clone' ? 'on' : ''} onClick={() => setHow('clone')}>Clone a real voice <em className="free-tag">Free</em></button><button className={how === 'design' ? 'on' : ''} onClick={() => setHow('design')}>Describe a new voice</button></div>
        {full && <p className="muted">You have {info.maxVoices} voices, the most you can keep. Delete one to add another.</p>}
        {how === 'clone' ? <>
          <p className="muted">Record or upload about 1 minute of clear speech, with no music or background noise.</p>
          <div className="rec-row">
            <button className={`rec ${rec ? 'on' : ''}`} onClick={record} disabled={full}>{rec ? `Stop (${recSecs}s)` : 'Record now'}</button>
            <label className="ghost small upl">Upload file<input type="file" accept="audio/*,.mp3,.wav,.m4a" hidden onChange={e => { const f = e.target.files?.[0]; if (f) setFile({ blob: f, label: f.name }) }} /></label>
          </div>
          {file && <div className="file-pill"><b>{file.label}</b><button onClick={() => setFile(null)} title="Remove"><Close size={12} /></button></div>}
          <input className="av-dir" placeholder="Name this voice, e.g. My voice" maxLength={40} value={name} onChange={e => setName(e.target.value)} />
          <label className="check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> This is my own voice, or I have the person's permission to clone it.</label>
          {err && <p className="err-line">{err}</p>}
          <button className="cta wide" disabled={busy || full || !file || !name.trim() || !consent || !info.available} onClick={clone}>{busy ? 'Cloning…' : 'Clone voice'}</button>
        </> : <>
          <textarea className="av-script short" maxLength={800} placeholder={DESIGN_IDEA} value={desc} onChange={e => setDesc(e.target.value)} />
          {!desc && <button className="link" onClick={() => setDesc(DESIGN_IDEA)}>Use example</button>}
          <input className="av-dir" placeholder="Name this voice, e.g. Ad voice" maxLength={40} value={name} onChange={e => setName(e.target.value)} />
          {err && <p className="err-line">{err}</p>}
          <button className="cta wide" disabled={busy || full || desc.trim().length < 15 || !name.trim() || !info.available} onClick={design}>{busy ? 'Creating your voice…' : 'Create voice'}</button>
        </>}
      </section>
      <section className="glass av-card">
        <div className="step"><span>{info.mine.length}</span><b>Your voices</b></div>
        {info.mine.length === 0 ? <div className="empty-voices"><Plus /><p>No voices yet. Clone your own voice or describe a new one, then use it for voiceovers and talking avatars.</p></div> :
          <div className="voices">{info.mine.map(v => (
            <div key={v.id} className="voice">
              <button className="play" onClick={() => sample(v.id)} title="Listen">{playing === v.id ? <span className="bars" /> : <Play />}</button>
              <div><b>{v.name}</b><small>{v.kind === 'clone' ? 'Cloned voice' : 'Designed voice'}</small></div>
              <button className="ghost small" onClick={() => onUse(v.id)}>Use</button>
              <button className="x-btn" onClick={() => { if (confirm(`Delete "${v.name}"?`)) del(v.id) }} title="Delete"><Close size={12} /></button>
            </div>))}</div>}
        <p className="fine">Your voices are private to your account. They also appear in the Avatar tab.</p>
      </section>
    </div>
  )
}

function Tier({ tier, setTier, free, pro }: { tier: 'free' | 'pro'; setTier: (t: 'free' | 'pro') => void; free: string; pro: string }) {
  return (
    <div className="tiers">
      <button className={tier === 'free' ? 'on' : ''} onClick={() => setTier('free')}><b>Free</b><small>{free.replace(/^Free · /, '')}</small></button>
      <button className={tier === 'pro' ? 'on' : ''} onClick={() => setTier('pro')}><b>Pro</b><small>{pro.replace(/^Pro · /, '')}</small></button>
    </div>
  )
}
