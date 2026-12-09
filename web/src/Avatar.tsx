import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api, authHeaders, fileToDataUri } from './lib'
import type { Job } from './lib'
import { Close, Play, Plus } from './icons'

type Voice = { id: string; name: string; preview: string | null; gender: string; accent: string; age: string; about: string; mine: boolean }
type Info = { available: boolean; voices: Voice[]; tts: boolean; maxSeconds: number }

const SAMPLE = 'Hi, welcome to our channel. Today I will show you three simple tips to grow your business online.'

export default function Avatar({ onCreated, onBilling }: { onCreated: (j: Job) => void; onBilling: (code: string) => void }) {
  const [info, setInfo] = useState<Info | null>(null)
  const [photo, setPhoto] = useState('')
  const [source, setSource] = useState<'photo' | 'video'>('photo')
  const [vid, setVid] = useState<{ id: string; url: string; duration: number } | null>(null)
  const [upPct, setUpPct] = useState<number | null>(null)
  const [how, setHow] = useState<'type' | 'upload'>('type')
  const [script, setScript] = useState('')
  const [voice, setVoice] = useState('')
  const [audio, setAudio] = useState<{ uri: string; name: string } | null>(null)
  const [quality, setQuality] = useState<'standard' | 'pro'>('standard')
  const [direction, setDirection] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [voiceFilter, setVoiceFilter] = useState<'all' | 'female' | 'male'>('all')
  const player = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState('')

  useEffect(() => {
    fetch('/api/avatar/info').then(r => r.json()).then((i: Info) => {
      setInfo(i)
      if (!i.tts) setHow('upload')
      if (i.voices[0]) setVoice(i.voices[0].id)
    }).catch(() => setInfo({ available: false, voices: [], tts: false, maxSeconds: 60 }))
  }, [])

  const voices = useMemo(() => (info?.voices || []).filter(v => voiceFilter === 'all' || v.gender.toLowerCase() === voiceFilter), [info, voiceFilter])
  const secs = Math.max(1, Math.round(script.trim().length / 15))
  const tooLong = how === 'type' && info && secs > info.maxSeconds

  const listen = (v: Voice) => {
    if (!v.preview) return
    player.current?.pause()
    if (playing === v.id) { setPlaying(''); return }
    const a = new Audio(v.preview); player.current = a; setPlaying(v.id)
    a.onended = () => setPlaying(''); a.play().catch(() => setPlaying(''))
  }

  const pickPhoto = async (f?: File) => {
    if (!f) return
    if (!/^image\//.test(f.type)) { setErr('Choose a photo file.'); return }
    setErr(''); setPhoto(await fileToDataUri(f))
  }
  const pickAudio = async (f?: File) => {
    if (!f) return
    if (!/^audio\//.test(f.type) && !/\.(mp3|wav|m4a)$/i.test(f.name)) { setErr('Choose an MP3, WAV or M4A recording.'); return }
    if (f.size > 20_000_000) { setErr('That recording is too large. Keep it under 20 MB.'); return }
    setErr('')
    const uri = await new Promise<string>(res => { const r = new FileReader(); r.onload = () => res(r.result as string); r.readAsDataURL(f) })
    setAudio({ uri, name: f.name })
  }

  const pickVideo = async (f?: File) => {
    if (!f) return
    if (!/^video\//.test(f.type) && !/\.(mp4|mov|webm|m4v)$/i.test(f.name)) { setErr('Choose an MP4 or MOV video.'); return }
    if (f.size > 150_000_000) { setErr('That video is too large. Keep it under 150 MB.'); return }
    setErr(''); setVid(null); setUpPct(0)
    const headers = await authHeaders()
    const url = URL.createObjectURL(f)
    try {
      const r = await new Promise<{ id: string; duration: number }>((res, rej) => {
        const x = new XMLHttpRequest()
        x.open('POST', '/api/avatar/upload-video')
        Object.entries(headers).forEach(([k, v]) => x.setRequestHeader(k, v))
        x.setRequestHeader('Content-Type', 'application/octet-stream')
        x.upload.onprogress = e => e.lengthComputable && setUpPct(Math.round(e.loaded / e.total * 100))
        x.onload = () => { let b: { error?: string; code?: string; id?: string; duration?: number } = {}; try { b = JSON.parse(x.responseText) } catch { /* empty */ }
          if (x.status >= 400) rej(new ApiError(b.error || 'Upload failed.', b.code)); else res(b as { id: string; duration: number }) }
        x.onerror = () => rej(new Error('Upload failed. Check your connection.'))
        x.send(f)
      })
      setVid({ id: r.id, url, duration: r.duration })
    } catch (e) {
      const code = (e as ApiError).code; if (code) onBilling(code)
      setErr((e as Error).message); URL.revokeObjectURL(url)
    } finally { setUpPct(null) }
  }

  const create = async () => {
    setErr('')
    if (source === 'photo' && !photo) { setErr('Add a photo of the person first.'); return }
    if (source === 'video' && !vid) { setErr('Upload a video of the person first.'); return }
    if (how === 'type' && !script.trim()) { setErr('Type what they should say.'); return }
    if (how === 'upload' && !audio) { setErr('Upload a voice recording.'); return }
    setBusy(true)
    try {
      const body = { ...(source === 'video' ? { videoId: vid!.id } : { image: photo }), model: quality, direction, ...(how === 'type' ? { script: script.trim(), voice } : { audio: audio!.uri }) }
      const r = await api<{ taskUUID: string; seconds: number }>('/api/avatar/create', {}, { method: 'POST', body: JSON.stringify(body) })
      onCreated({
        id: crypto.randomUUID(), taskUUID: r.taskUUID, kind: 'video', provider: 'runware', modelId: `avatar-${quality}`,
        modelName: `${source === 'video' ? 'Video avatar' : 'Avatar'}${quality === 'pro' ? ' Pro' : ''}`, prompt: how === 'type' ? script.trim() : `Voice: ${audio!.name}`,
        aspect: null, tier: null, duration: r.seconds, status: 'processing', outputs: [], createdAt: Date.now(),
      })
    } catch (e) {
      const code = (e as ApiError).code
      if (code) onBilling(code)
      setErr((e as Error).message)
    } finally { setBusy(false) }
  }

  if (!info) return <div className="avatar-wrap"><div className="glass av-card"><p className="muted">Loading…</p></div></div>
  return (
    <div className="avatar-wrap">
      <div className="av-head">
        <h1>Make a talking video</h1>
        <p>Add a photo, write what they should say, and Clipeazy brings it to life with a real voice and lip-sync.</p>
      </div>
      {!info.available && <div className="glass av-note">Avatars are being set up and will be ready soon.</div>}
      <div className="av-grid">
        <section className="glass av-card">
          <div className="step"><span>1</span><b>Your avatar</b></div>
          <div className="seg"><button className={source === 'photo' ? 'on' : ''} onClick={() => setSource('photo')}>Photo</button><button className={source === 'video' ? 'on' : ''} onClick={() => setSource('video')}>Video</button></div>
          {source === 'photo' ? (
            <label className={`photo-drop ${photo ? 'has' : ''}`}>
              {photo ? <><img src={photo} alt="" /><button className="x" onClick={e => { e.preventDefault(); setPhoto('') }} title="Remove"><Close size={14} /></button></>
                : <><Plus /><b>Upload a photo</b><small>A clear, front-facing photo of one person works best.</small></>}
              <input type="file" accept="image/*" hidden onChange={e => pickPhoto(e.target.files?.[0])} />
            </label>
          ) : (
            <label className={`photo-drop ${vid ? 'has' : ''}`}>
              {vid ? <><video src={vid.url} muted loop autoPlay playsInline /><button className="x" onClick={e => { e.preventDefault(); setVid(null) }} title="Remove"><Close size={14} /></button></>
                : upPct != null ? <><b>Uploading {upPct}%</b><div className="upbar"><i style={{ width: `${upPct}%` }} /></div></>
                : <><Plus /><b>Upload a video of the person</b><small>5 to 15 seconds of them facing the camera, with natural movement. Their lips will be synced to the new words.</small></>}
              <input type="file" accept="video/*,.mp4,.mov" hidden disabled={upPct != null} onChange={e => pickVideo(e.target.files?.[0])} />
            </label>
          )}
        </section>

        <section className="glass av-card">
          <div className="step"><span>2</span><b>What should they say?</b></div>
          {info.tts && <div className="seg"><button className={how === 'type' ? 'on' : ''} onClick={() => setHow('type')}>Type it</button><button className={how === 'upload' ? 'on' : ''} onClick={() => setHow('upload')}>Use my recording</button></div>}
          {how === 'type' ? <>
            <textarea className="av-script" maxLength={1500} placeholder={SAMPLE} value={script} onChange={e => setScript(e.target.value)} />
            <div className="av-meta"><span>{script.trim() ? `About ${secs} seconds` : 'Up to about 1 minute'}</span>{tooLong && <span className="err-line">Too long, keep it under {info.maxSeconds} seconds</span>}{!script && <button className="link" onClick={() => setScript(SAMPLE)}>Use example</button>}</div>
            <div className="voice-head"><b>Voice</b><div className="seg small">{(['all', 'female', 'male'] as const).map(f => <button key={f} className={voiceFilter === f ? 'on' : ''} onClick={() => setVoiceFilter(f)}>{f === 'all' ? 'All' : f === 'female' ? 'Female' : 'Male'}</button>)}</div></div>
            <div className="voices">
              {voices.map(v => (
                <div key={v.id} className={`voice ${voice === v.id ? 'on' : ''}`} onClick={() => setVoice(v.id)}>
                  <button className="play" onClick={e => { e.stopPropagation(); listen(v) }} title="Listen" disabled={!v.preview}>{playing === v.id ? <span className="bars" /> : <Play />}</button>
                  <div><b>{v.name}</b><small>{[v.gender, v.accent, v.mine ? 'your voice' : ''].filter(Boolean).join(' · ')}</small></div>
                </div>
              ))}
            </div>
          </> : (
            <label className="audio-drop">
              {audio ? <><b>{audio.name}</b><small>Ready</small></> : <><Plus /><b>Upload a recording</b><small>MP3, WAV or M4A, up to 1 minute</small></>}
              <input type="file" accept="audio/*,.mp3,.wav,.m4a" hidden onChange={e => pickAudio(e.target.files?.[0])} />
            </label>
          )}
        </section>

        <section className="glass av-card">
          <div className="step"><span>3</span><b>Quality</b></div>
          <div className="quality">
            <button className={quality === 'standard' ? 'on' : ''} onClick={() => setQuality('standard')}><b>Standard</b><small>Great for most videos</small></button>
            <button className={quality === 'pro' ? 'on' : ''} onClick={() => setQuality('pro')}><b>Pro</b><small>{source === 'video' ? 'Sharper, more accurate lip-sync' : 'More natural movement and gestures'}</small></button>
          </div>
          {quality === 'pro' && source === 'photo' && <input className="av-dir" placeholder="Optional: how should they act? e.g. smiling, using hand gestures" value={direction} onChange={e => setDirection(e.target.value)} maxLength={500} />}
          {err && <p className="err-line">{err}</p>}
          <button className="cta wide" disabled={busy || !info.available || !!tooLong} onClick={create}>{busy ? 'Starting…' : 'Create video'}</button>
          <p className="fine">Takes 2 to 6 minutes. You can leave this page; it appears below when ready.</p>
        </section>
      </div>
    </div>
  )
}

