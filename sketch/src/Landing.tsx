// Marketing sections of the Sketcheaze home page: value proposition, proof, how it works,
// examples, pricing and FAQ. The upload box (the actual product) sits right under the hero.
import { useEffect, useRef, useState } from 'react'
import type { Me, Plan } from './api'

const MEDIA = './media'

/** A muted, looping clip that only plays while on screen (a lighter "GIF"). */
function Loop({ name, label }: { name: string; label: string }) {
  const v = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = v.current
    if (!el || !('IntersectionObserver' in window)) return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) el.play().catch(() => {}); else el.pause() }, { threshold: 0.35 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return <video ref={v} className="loop" muted loop playsInline preload="none" poster={`${MEDIA}/${name}.jpg`} aria-label={label}>
    <source src={`${MEDIA}/${name}.mp4`} type="video/mp4" />
  </video>
}

export function HeroVideo() {
  const [play, setPlay] = useState(false)
  return (
    <div className="hero-video">
      {play
        ? <video src={`${MEDIA}/how-it-works.mp4`} poster={`${MEDIA}/how-it-works.jpg`} controls autoPlay playsInline />
        : <button className="hv-poster" onClick={() => setPlay(true)} aria-label="Play the one-minute how-to video">
            <img src={`${MEDIA}/how-it-works.jpg`} alt="Sketcheaze turning a house photo into a measured plan and a 3D model" />
            <span className="hv-play"><svg width="22" height="22" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></span>
            <span className="hv-cap">Watch how it works · 1 min</span>
          </button>}
    </div>
  )
}

export function ProofBar() {
  return (
    <section className="proof" aria-label="What Sketcheaze is built on">
      <div><b>Claude by Anthropic</b><span>reads your drawing</span></div>
      <div><b>~3 minutes</b><span>photo to walkable 3D</span></div>
      <div><b>5 export formats</b><span>PDF · DXF · SketchUp · GLB · IFC</span></div>
      <div><b>Checked twice</b><span>every model compared with your original</span></div>
      <div><b>Dubai Chamber</b><span>Create AI Agents Championship entrant</span></div>
    </section>
  )
}

const STEPS: [string, string, string, string][] = [
  ['step-upload', 'Upload anything you have', 'A hand sketch, a PDF plan, an elevation or a phone photo of a house. Sketcheaze reads the scale, rooms, doors, windows and stairs.', 'Uploading a sketch and watching the measured plan appear'],
  ['step-3d', 'Get a realistic 3D you can walk through', 'Real materials, proper staircases, balconies, columns and site. Orbit around it, or press Walk and step inside at eye height.', 'Orbiting and walking through the 3D model'],
  ['step-edit', 'Change anything by asking', '"Make the balconies teak", "add a second floor", "open the kitchen". Or attach a photo of a style you like. Only what you asked for changes.', 'Typing a change and the model updating'],
  ['step-export', 'Present and hand over', 'Day, golden hour and night views, 4K and 6000 × 4000 images, photoreal renders, a walkthrough film, and files for AutoCAD, SketchUp and Revit.', 'Switching light and exporting views'],
]

export function HowItWorks() {
  return (
    <section className="how" id="how">
      <div className="sec-head"><span className="eyebrow">How it works</span><h2>From the drawing you have to a model you can sell</h2><p>No CAD skills, no modelling, no waiting for a draughtsman. Four steps, all in your browser.</p></div>
      {STEPS.map(([name, title, text, label], i) => (
        <div key={name} className={`how-row${i % 2 ? ' flip' : ''}`}>
          <div className="how-copy"><span className="num">{i + 1}</span><h3>{title}</h3><p>{text}</p></div>
          <div className="how-media"><Loop name={name} label={label} /></div>
        </div>
      ))}
    </section>
  )
}

export function Showcase() {
  return (
    <section className="showcase" id="examples">
      <div className="sec-head"><span className="eyebrow">Real output, not a mock-up</span><h2>One phone photo in. A measured, walkable 3D out.</h2><p>This villa was built by Sketcheaze from the single photo on the left, then checked against it automatically. Nothing was modelled by hand.</p></div>
      <div className="pair">
        <figure><img src={`${MEDIA}/example-photo.jpg`} alt="Photo of a two-storey Kerala-style villa" loading="lazy" /><figcaption>The photo that was uploaded</figcaption></figure>
        <span className="arrow" aria-hidden>→</span>
        <figure><img src={`${MEDIA}/example-3d.jpg`} alt="The 3D model Sketcheaze built from that photo" loading="lazy" /><figcaption>The 3D Sketcheaze built · about 3½ minutes</figcaption></figure>
      </div>
      <div className="pair trio">
        <figure><img src={`${MEDIA}/example-plan.jpg`} alt="Measured ground floor plan with dimensions" loading="lazy" /><figcaption>Measured plan with dimension chains</figcaption></figure>
        <figure><img src={`${MEDIA}/example-stair.jpg`} alt="U-shaped staircase with landing and railing" loading="lazy" /><figcaption>Real stairs: risers, landing, railing</figcaption></figure>
        <figure><img src={`${MEDIA}/example-night.jpg`} alt="The same villa at night with lights on" loading="lazy" /><figcaption>Day, golden hour and night</figcaption></figure>
      </div>
    </section>
  )
}

const FEATURES: [string, string][] = [
  ['Measured, not guessed', 'Walls, openings and rooms in metres, with areas and dimension chains on every plan sheet.'],
  ['Checked against your original', 'After drawing, Sketcheaze compares its plan and 3D with your upload and fixes what doesn\'t match.'],
  ['Stairs that work', 'Risers and treads to code-sensible sizes, straight, L or U flights, landings, railings and the opening in the floor above.'],
  ['Real materials', 'Plaster, stone, teak, marble, tiles, glass and metal with true scale, not flat colours.'],
  ['Walk inside', 'Step through every room at eye height on a laptop or phone, with furniture and lighting.'],
  ['Presentation-ready', 'Elevations, aerials and room views at 4K or 6000 × 4000, plus photoreal renders and a walkthrough film.'],
  ['Opens in your tools', 'PDF drawings, DXF for AutoCAD, DAE for SketchUp, GLB for Blender, Rhino or Unreal, and IFC for Revit and ArchiCAD.'],
  ['Saved to your account', 'Every project and every version, on any device. Undo any change.'],
]

export function Features() {
  return (
    <section className="features">
      <div className="sec-head"><span className="eyebrow">Why teams switch</span><h2>The accuracy of a draughtsman, the speed of a chat</h2></div>
      <div className="feat-grid">{FEATURES.map(([t, d]) => <div key={t} className="feat"><b>{t}</b><p>{d}</p></div>)}</div>
    </section>
  )
}

const WHO: [string, string][] = [
  ['Architects & designers', 'Turn client sketches into presentable 3D in the first meeting, then iterate live.'],
  ['Engineers & contractors', 'Get a measured base model and quantities-ready geometry from a PDF in minutes.'],
  ['Developers & agents', 'Show buyers a walkable home before it is built, from a site photo or a brochure plan.'],
  ['Home owners', 'See your renovation or new build in 3D and change it until it feels right, before paying for drawings.'],
]
export function Audience() {
  return (
    <section className="who">
      <div className="sec-head"><span className="eyebrow">Who it's for</span><h2>Built for everyone who has to picture a building</h2></div>
      <div className="who-grid">{WHO.map(([t, d]) => <div key={t} className="who-card"><b>{t}</b><p>{d}</p></div>)}</div>
    </section>
  )
}

/** Plan cards. Used on the page and in the plans popup. */
export function PlanCards({ plans, me, busy, onPick, trial = true }: { plans: Plan[]; me: Me | null; busy: boolean; onPick: (id: string) => void; trial?: boolean }) {
  const current = me?.plan?.active ? me.plan.id : null
  if (!plans.length) return <p className="fine">Plans are loading…</p>
  return (
    <div className="plans">
      {plans.map(p => (
        <div key={p.id} className={`plan-card${p.highlight ? ' hot' : ''}`}>
          {p.highlight && <span className="badge">Most popular</span>}
          <b className="pname">{p.name}</b>
          <span className="ptag">{p.tagline}</span>
          <p className="price"><span>${(p.price_cents / 100).toFixed(0)}</span><small>/ month</small></p>
          <ul>{p.features.map(f => <li key={f}>{f}</li>)}</ul>
          <button className={p.highlight ? 'primary' : 'ghost'} disabled={busy || current === p.id || !!me?.plan?.complimentary} onClick={() => onPick(p.id)}>
            {me?.plan?.complimentary ? 'Included free' : current === p.id ? 'Your plan' : current ? `Switch to ${p.name}` : trial ? 'Start 3-day free trial' : `Start ${p.name}`}
          </button>
        </div>
      ))}
    </div>
  )
}

export function Pricing({ plans, me, busy, onPick, trial = true }: { plans: Plan[]; me: Me | null; busy: boolean; onPick: (id: string) => void; trial?: boolean }) {
  return (
    <section className="pricing" id="pricing">
      <div className="sec-head"><span className="eyebrow">Pricing</span><h2>Try any plan free for 3 days.</h2>
        <p><b>3-day free trial:</b> pick a plan and add your card to start. During the trial you get 1 full project and 5 changes, with 2D plans, 3D, walk-through and downloads. Your plan starts on day 4 unless you cancel, with its monthly credits for more projects, photoreal renders and films.</p></div>
      <PlanCards plans={plans} me={me} busy={busy} onPick={onPick} trial={trial} />
      <div className="credit-guide">
        <b>What credits buy (roughly)</b>
        <span>New project from a sketch or photo, with the accuracy check <i>≈ 2,200</i></span>
        <span>A change by prompt <i>≈ 300</i></span>
        <span>Photoreal render, 2K <i>≈ 270</i></span>
        <span>Photoreal render, 4K <i>≈ 400</i></span>
        <span>5-second video clip <i>≈ 1,700</i></span>
        <span>Viewing, walking, 4K snapshots and file downloads <i>free</i></span>
      </div>
      <p className="fine center">Pay by card, Google Pay or Apple Pay. Cancel any time; you keep your credits until the end of the month you paid for. Credits are shared with your Clipeazy account.</p>
    </section>
  )
}

const FAQ: [string, string][] = [
  ['How accurate is it?', 'Sketcheaze reads the dimensions written on your drawing; when there are none, it scales from doors, stairs and standard room sizes, and tells you what it assumed. It then checks its own plan and 3D against your original. Treat the result as concept and design-development drawings, and have an engineer check them before construction.'],
  ['What can I upload?', 'Hand sketches, PDF plans (several pages are fine), elevations, renders and photos of existing houses, as JPG, PNG, WEBP or PDF.'],
  ['Can I open the model in my own software?', 'Yes. Download PDF drawing sheets, DXF for AutoCAD, DAE for SketchUp, GLB for Blender, Rhino, Unreal and Twinmotion, and IFC for Revit and ArchiCAD.'],
  ['How does the free trial work?', 'Pick a plan and add your card to start a 3-day free trial: 1 full project and 5 changes, with 2D plans, 3D, walk-through and downloads. You are not charged during the trial. On day 4 your plan starts and its credits are added. Cancel before then from the credits menu and you pay nothing.'],
  ['How do I pay, and can I cancel?', 'Checkout is handled by Dodo Payments: card, Google Pay or Apple Pay. Cancel from the credits menu any time; your plan runs to the end of the month you paid for.'],
  ['Who owns the designs?', 'You do. Your uploads and models are saved privately to your account, and you can delete a project from every device at any time.'],
]
export function Faq() {
  return (
    <section className="faq" id="faq">
      <div className="sec-head"><span className="eyebrow">Questions</span><h2>Good to know</h2></div>
      {FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
    </section>
  )
}

export function FinalCta({ onStart }: { onStart: () => void }) {
  return (
    <section className="final">
      <h2>Your next client meeting could start in 3D.</h2>
      <p>Upload a sketch or a photo and see it in 3D today. Try any plan free for 3 days.</p>
      <button className="primary lg" onClick={onStart}>Start your 3-day free trial</button>
    </section>
  )
}
