import { useEffect, useRef, useState } from 'react'

export type Clip = { id: string; title: string; cat: Cat; prompt: string; aspect: string; tall?: boolean }
type Cat = 'Cinematic' | 'Fashion' | 'Nature' | 'City'

export const CLIPS: Clip[] = [
  { id: '4332', title: 'Neon rain', cat: 'City', aspect: '16:9', prompt: 'Rainy night in Times Square, neon signs reflecting on wet asphalt, a yellow cab passes, people with umbrellas, handheld tracking shot, cinematic, 35mm film grain' },
  { id: '44542', title: 'Night drive', cat: 'Fashion', aspect: '9:16', tall: true, prompt: 'Stylish woman in a black leather jacket stepping out of a sports car in a magenta-lit tunnel, slow push-in, fashion editorial, moody neon lighting' },
  { id: '48525', title: 'Shoreline', cat: 'Nature', aspect: '16:9', prompt: 'Top-down drone shot of a long wave crashing onto a dark rocky shore, white foam spreading across deep teal water, slow motion, ultra detailed' },
  { id: '51283', title: 'Silhouette', cat: 'Fashion', aspect: '9:16', tall: true, prompt: 'Silhouette of a dancer raising her arms in front of glowing rainbow light stripes, slow graceful movement, music video aesthetic' },
  { id: '49845', title: 'Glass city', cat: 'City', aspect: '16:9', prompt: 'Aerial drone flight over glass skyscrapers at blue hour, office lights glowing, slow forward glide, cinematic real estate film' },
  { id: '52055', title: 'Beauty close-up', cat: 'Fashion', aspect: '16:9', prompt: 'Close-up of a makeup artist brushing eyeshadow on a model with closed eyes, warm golden bokeh light, beauty commercial, shallow depth of field' },
  { id: '44974', title: 'Reef', cat: 'Nature', aspect: '16:9', prompt: 'Underwater shot gliding over a vibrant coral reef, tropical fish swimming close to the lens, sunlight rays, crystal clear blue water' },
  { id: '4451', title: 'Tokyo alley', cat: 'City', aspect: '16:9', prompt: 'Quiet Tokyo side street at night, glowing izakaya signs, a man walks past the camera, warm lantern light, street photography feel' },
  { id: '9582', title: 'Golden hour', cat: 'Cinematic', aspect: '16:9', prompt: 'Timelapse of sun rays bursting through dramatic clouds at sunset, golden light, epic wide shot, film trailer opening' },
  { id: '50641', title: 'Studio shoot', cat: 'Cinematic', aspect: '16:9', prompt: 'Behind the scenes of a fashion photo shoot in a white studio, model in a red dress, softbox flashes firing, photographer moving, documentary style' },
]

export const applyClip = (c: Clip) => window.dispatchEvent(new CustomEvent('clipeeze:use', { detail: { prompt: c.prompt, aspect: c.aspect } }))
const src = (id: string) => `/showcase/${id}.mp4`
const hd = (id: string) => `/showcase/${id}-hd.mp4`
const poster = (id: string) => `/showcase/${id}.jpg`

/** Plays only while on screen, to keep the page light. */
function LoopVideo({ id, className }: { id: string; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current; if (!v) return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) v.play().catch(() => {}); else v.pause() }, { threshold: 0.2 })
    io.observe(v); return () => io.disconnect()
  }, [])
  return <video ref={ref} className={className} src={src(id)} poster={poster(id)} muted loop playsInline preload="none" />
}

export function HeroReel({ kind, children }: { kind: 'video' | 'image'; children: React.ReactNode }) {
  const reel = CLIPS.filter(c => !c.tall)
  const [i, setI] = useState(0)
  useEffect(() => { const t = setInterval(() => setI(x => (x + 1) % reel.length), 6000); return () => clearInterval(t) }, [reel.length])
  const cur = reel[i]
  return (
    <section className="reel">
      {reel.map((c, k) => k === i || k === (i + 1) % reel.length
        ? <video key={c.id} className={`reel-v ${k === i ? 'on' : ''}`} src={hd(c.id)} poster={poster(c.id)} muted loop playsInline autoPlay preload={k === i ? 'auto' : 'metadata'} />
        : null)}
      <div className="reel-shade" />
      <div className="reel-body">{children}</div>
      <div className="reel-foot">
        <div className="reel-prompt"><span>Prompt</span><p>{cur.prompt}</p></div>
        <button className="ghost glass" onClick={() => applyClip(cur)}>{kind === 'video' ? 'Use this prompt' : 'Use as image prompt'}</button>
      </div>
      <div className="reel-dots">{reel.map((c, k) => <button key={c.id} aria-label={c.title} className={k === i ? 'on' : ''} onClick={() => setI(k)} />)}</div>
    </section>
  )
}

const CATS: ('All' | Cat)[] = ['All', 'Cinematic', 'Fashion', 'Nature', 'City']

export function Explore({ title = 'Explore' }: { title?: string }) {
  const [cat, setCat] = useState<'All' | Cat>('All')
  const list = CLIPS.filter(c => cat === 'All' || c.cat === cat)
  return (
    <section className="explore">
      <div className="explore-head">
        <h2>{title}</h2>
        <div className="cats">{CATS.map(c => <button key={c} className={c === cat ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
      </div>
      <div className="masonry">
        {list.map(c => (
          <figure key={c.id} className={`tile ${c.tall ? 'tall' : ''}`} onClick={() => applyClip(c)}>
            <LoopVideo id={c.id} />
            <figcaption>
              <b>{c.title}</b>
              <p>{c.prompt}</p>
              
            </figcaption>
          </figure>
        ))}
      </div>
      <p className="credit">Example clips are free stock footage from Mixkit, shown for inspiration. Click any clip to load a matching prompt.</p>
    </section>
  )
}
