// Speech in the browser: dictation (speech to text) and spoken replies (text to speech).
// Uses the browser's own speech service (Chrome, Edge, Safari); nothing is recorded by Sketcheaze.

type Rec = {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number
  start(): void; stop(): void; abort(): void
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}
const Ctor = (): (new () => Rec) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}
export const canListen = () => typeof window !== 'undefined' && !!Ctor()
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window

const MIC_ERRORS: Record<string, string> = {
  'not-allowed': 'Allow the microphone for this site to talk to Sketcheaze.',
  'service-not-allowed': 'Allow the microphone for this site to talk to Sketcheaze.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs an internet connection.',
}

export interface Listener { stop(): void }
/**
 * Listens until stop(). onText gets everything heard so far: the settled words and the words still being heard.
 * The browser ends recognition after a pause on some systems, so it restarts by itself until stopped.
 */
export function listen(o: { lang?: string; onText: (final: string, interim: string) => void; onError?: (msg: string) => void; onEnd?: () => void }): Listener | null {
  const C = Ctor(); if (!C) return null
  let stopped = false, finals = '', rec: Rec
  const start = () => {
    rec = new C()
    rec.lang = o.lang || navigator.language || 'en-US'
    rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1
    rec.onresult = e => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i], t = r[0].transcript
        if (r.isFinal) finals = (finals + ' ' + t).replace(/\s+/g, ' ').trim()
        else interim += t
      }
      o.onText(finals, interim.trim())
    }
    rec.onerror = e => { if (e.error === 'no-speech' || e.error === 'aborted') return; stopped = true; o.onError?.(MIC_ERRORS[e.error] ?? `Voice stopped: ${e.error}.`) }
    rec.onend = () => { if (stopped) o.onEnd?.(); else try { start() } catch { o.onEnd?.() } }
    rec.start()
  }
  try { start() } catch { return null }
  return { stop() { stopped = true; try { rec.stop() } catch { /* already stopped */ } } }
}

/** The most natural voice the system has for this language (the "Natural" and Google voices sound best). */
function bestVoice(lang: string) {
  const vs = speechSynthesis.getVoices(), base = lang.slice(0, 2).toLowerCase()
  const same = vs.filter(v => v.lang.toLowerCase().startsWith(base))
  const pool = same.length ? same : vs
  const score = (v: SpeechSynthesisVoice) => (/natural|neural|online/i.test(v.name) ? 4 : 0) + (/google/i.test(v.name) ? 3 : 0) + (/samantha|daniel|karen|moira|serena/i.test(v.name) ? 2 : 0) + (v.lang.toLowerCase() === lang.toLowerCase() ? 1 : 0)
  return [...pool].sort((a, b) => score(b) - score(a))[0] ?? null
}

let playing: HTMLAudioElement | null = null, token = 0
/** Reads text aloud in a natural voice from the server, or the device's own voice if that fails.
 * onDone runs when it finishes or is stopped. */
export function speak(text: string, onDone?: () => void, lang = navigator.language || 'en-US') {
  stopSpeaking()
  const mine = ++token
  if (!text.trim()) { onDone?.(); return }
  const english = /^en/i.test(lang)
  ;(async () => {
    try {
      if (!english) throw new Error('device voice')
      const { authHeaders } = await import('./api')
      const r = await fetch('/api/sketch/say', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify({ text }) })
      if (!r.ok) throw new Error('no voice')
      const url = URL.createObjectURL(await r.blob())
      if (mine !== token) { URL.revokeObjectURL(url); return }
      const a = new Audio(url); playing = a
      const done = () => { URL.revokeObjectURL(url); if (playing === a) playing = null; if (mine === token) onDone?.() }
      a.onended = done; a.onerror = done; a.onpause = () => { if (a.currentTime < (a.duration || 0) - 0.05) done() }
      await a.play()
    } catch { if (mine === token) deviceSpeak(text, onDone, lang) }
  })()
}

function deviceSpeak(text: string, onDone?: () => void, lang = navigator.language || 'en-US') {
  if (!canSpeak()) { onDone?.(); return }
  speechSynthesis.cancel()
  // Long replies are read in sentences: some browsers stop reading a single long utterance after ~15 s.
  const parts = text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*/g) ?? [text]
  const voice = bestVoice(lang)
  let left = parts.length
  for (const p of parts) {
    const u = new SpeechSynthesisUtterance(p.trim())
    if (voice) u.voice = voice
    u.lang = voice?.lang ?? lang; u.rate = 1.03
    u.onend = u.onerror = () => { if (--left === 0) onDone?.() }
    speechSynthesis.speak(u)
  }
}
export function stopSpeaking() { token++; if (playing) { const a = playing; playing = null; a.onpause = null; a.pause() } if (canSpeak()) speechSynthesis.cancel() }
