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

export type Still = { id: string; title: string; cat: ICat; prompt: string; aspect: string; shape: 'wide' | 'tall' | 'portrait' }
type ICat = 'Cities' | 'Product' | 'Studio' | 'Cinematic'
export const STILLS: Still[] = [
  { id: 'dubai', title: 'Dubai blue hour', cat: 'Cities', aspect: '16:9', shape: 'wide', prompt: 'Dubai skyline at blue hour seen from a high terrace, city lights glowing warm gold, deep navy sky, cinematic, premium editorial photography, no text' },
  { id: 'liongarden', title: 'Palace garden', cat: 'Cinematic', aspect: '9:16', shape: 'tall', prompt: 'Photorealistic cinematic film still of a lion standing beside a long reflecting pool in a classical Arabian palace garden at dusk, date palms, brass lanterns, the Burj Khalifa glowing in the distance, small gold fireworks, calm and luxurious' },
  { id: 'camera', title: 'On set', cat: 'Studio', aspect: '3:4', shape: 'portrait', prompt: 'Cinema camera on a gimbal in a dark film studio with a warm practical light and soft glow, deep navy and black tones with warm gold light, cinematic premium editorial photography, shallow depth of field' },
  { id: 'london', title: 'London dusk', cat: 'Cities', aspect: '16:9', shape: 'wide', prompt: 'London skyline at dusk over the River Thames with the City towers, warm golden city lights, deep navy sky, cinematic premium editorial photography' },
  { id: 'food', title: 'Home kitchen', cat: 'Product', aspect: '3:4', shape: 'portrait', prompt: 'Realistic food advertising photo in warm window light: a glass jar of pickle with a gold lid and a plain green label beside a bowl of rice, linen cloth, soft green leaves behind, calm cream background' },
  { id: 'identity', title: 'Black and gold', cat: 'Product', aspect: '3:4', shape: 'portrait', prompt: 'Black and gold brand identity set on dark stone: embossed business cards, letterhead and a luxury packaging box, warm gold light, cinematic premium editorial photography, shallow depth of field' },
  { id: 'singapore', title: 'Marina Bay', cat: 'Cities', aspect: '16:9', shape: 'wide', prompt: 'Singapore Marina Bay skyline at dusk reflecting on the water, warm golden city lights, deep navy sky, cinematic premium editorial photography' },
  { id: 'liondune', title: 'Desert king', cat: 'Cinematic', aspect: '9:16', shape: 'tall', prompt: 'Photorealistic cinematic film still of a lion sitting on a golden sand dune at twilight beneath a giant UAE flag, the Dubai skyline and Burj Khalifa glittering behind, soft gold fireworks, anamorphic look' },
  { id: 'desk', title: 'Night studio', cat: 'Studio', aspect: '3:4', shape: 'portrait', prompt: 'Designer desk at night with a large monitor showing a sleek dark website layout, warm gold desk lamp, deep navy and black tones, cinematic premium editorial photography' },
  { id: 'newyork', title: 'Manhattan', cat: 'Cities', aspect: '16:9', shape: 'wide', prompt: 'New York Manhattan skyline at dusk seen from across the river, warm golden city lights, deep navy sky, cinematic premium editorial photography' },
  { id: 'phone', title: 'Creator setup', cat: 'Studio', aspect: '3:4', shape: 'portrait', prompt: 'Hands holding a smartphone filming a styled product flat lay with a ring light in a moody studio, deep navy and black tones with warm gold light, shallow depth of field' },
  { id: 'circuit', title: 'Gold circuits', cat: 'Cinematic', aspect: '3:4', shape: 'portrait', prompt: 'Abstract macro of glowing gold circuit paths and flowing data streams on dark glass, deep navy and black tones with warm gold light, shallow depth of field' },
  { id: 'abudhabi', title: 'Abu Dhabi', cat: 'Cities', aspect: '16:9', shape: 'wide', prompt: 'Abu Dhabi skyline at dusk across the water, Etihad Towers and the Corniche, warm golden city lights, deep navy sky, cinematic premium editorial photography' },
  { id: 'laptop', title: 'Growth', cat: 'Product', aspect: '3:4', shape: 'portrait', prompt: 'Close-up of a laptop in a dark room, screen showing rising analytics graphs, gold light on the keyboard, deep navy and black tones, cinematic premium editorial photography' },
  { id: 'doha', title: 'West Bay', cat: 'Cities', aspect: '16:9', shape: 'wide', prompt: 'Doha West Bay skyline at dusk across the bay with dhow boats, warm golden city lights, deep navy sky, cinematic premium editorial photography' },
]
const still = (id: string) => `/showcase/img/${id}.jpg`
export const applyStill = (c: Still) => window.dispatchEvent(new CustomEvent('clipeeze:use', { detail: { prompt: c.prompt, aspect: c.aspect } }))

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
  return kind === 'image' ? <ImageReel>{children}</ImageReel> : <VideoReel>{children}</VideoReel>
}

function ImageReel({ children }: { children: React.ReactNode }) {
  const reel = STILLS.filter(c => c.shape === 'wide')
  const [i, setI] = useState(0)
  useEffect(() => { const t = setInterval(() => setI(x => (x + 1) % reel.length), 5500); return () => clearInterval(t) }, [reel.length])
  const cur = reel[i]
  return (
    <section className="reel">
      {reel.map((c, k) => <img key={c.id} className={`reel-v reel-img ${k === i ? 'on' : ''}`} src={still(c.id)} alt="" loading={k === 0 ? 'eager' : 'lazy'} />)}
      <div className="reel-shade" />
      <div className="reel-body">{children}</div>
      <div className="reel-foot">
        <div className="reel-prompt"><span>Prompt</span><p>{cur.prompt}</p></div>
        <button className="ghost glass" onClick={() => applyStill(cur)}>Use this prompt</button>
      </div>
      <div className="reel-dots">{reel.map((c, k) => <button key={c.id} aria-label={c.title} className={k === i ? 'on' : ''} onClick={() => setI(k)} />)}</div>
    </section>
  )
}

function VideoReel({ children }: { children: React.ReactNode }) {
  const kind = 'video' as const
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

export function Explore({ title = 'Explore', kind = 'video' }: { title?: string; kind?: 'video' | 'image' }) {
  return kind === 'image' ? <ExploreImages title={title} /> : <ExploreVideos title={title} />
}

const ICATS: ('All' | ICat)[] = ['All', 'Cities', 'Cinematic', 'Product', 'Studio']
function ExploreImages({ title }: { title: string }) {
  const [cat, setCat] = useState<'All' | ICat>('All')
  const list = STILLS.filter(c => cat === 'All' || c.cat === cat)
  return (
    <section className="explore">
      <div className="explore-head">
        <h2>{title}</h2>
        <div className="cats">{ICATS.map(c => <button key={c} className={c === cat ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
      </div>
      <div className="masonry">
        {list.map(c => (
          <figure key={c.id} className={`tile still ${c.shape}`} onClick={() => applyStill(c)}>
            <img src={still(c.id)} alt={c.title} loading="lazy" />
            <figcaption><b>{c.title}</b><p>{c.prompt}</p></figcaption>
          </figure>
        ))}
      </div>
      <p className="credit">All images here were generated with AI (Nano Banana). Click any image to load its prompt.</p>
    </section>
  )
}

function ExploreVideos({ title }: { title: string }) {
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
