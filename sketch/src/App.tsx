import { fileToPdf } from './upload'
import { useEffect, useRef, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import type { Me, Plan } from './api'
import { buyCredits, credits, currentUser, fileToImage, getMe, getPlans, getTrial, loadConfig, onAuth, signIn, signInReady, signOut, startPlan } from './api'
import { Audience, Faq, Features, FinalCta, HeroVideo, HowItWorks, PlanCards, Pricing, ProofBar, Showcase } from './Landing'
import type { Project, ProjectMeta } from './store'
import { copyProject, deleteProject, listProjects, loadProject, newId, renameProject, saveProject } from './store'
import { ProjectGrid, ProjectsPanel } from './Projects'
import { SAMPLE_VILLA } from './sample'
import Editor from './Editor'
import { syncProjects } from './cloud'
import type { Start } from './Editor'

export function Logo() {
  return <span className="logo"><img src="./brand/sketcheaze-logo-dark-text.svg" alt="Sketcheaze" /></span>
}

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [billing, setBilling] = useState(false)
  const [projects, setProjects] = useState<ProjectMeta[]>(listProjects())
  const [open, setOpen] = useState<{ project: Project; start?: Start; rev?: number } | null>(null)
  const [creditsOpen, setCreditsOpen] = useState(false)
  const [plans, setPlans] = useState<Plan[]>([])
  const [trial, setTrial] = useState<{ projects_left: number; edits_left: number; trial_available?: boolean } | null>(null)
  const [paying, setPaying] = useState(false)
  const [toast, setToast] = useState('')
  const [synced, setSynced] = useState<boolean | null>(null)
  const syncing = useRef('')
  useEffect(() => {
    const id = user?.id ?? ''
    if (syncing.current === id && id) return
    syncing.current = id
    syncProjects(user?.id ?? null).then(r => {
      setSynced(r ? true : user ? false : null)
      if (r) setProjects(listProjects())
    })
  }, [user])

  const refreshMe = () => { getMe().then(setMe).catch(() => {}); getTrial().then(setTrial) }
  // Pick a plan: sign in first if needed (the choice is remembered across the Google round trip).
  const pickPlan = async (id: string) => {
    if (!user) { sessionStorage.setItem('sk-plan', id); return signIn().catch(e => setToast(e.message)) }
    setPaying(true)
    try { const out = await startPlan(id); if (out.changed) { setToast('Plan changed. Your new credits will appear in a moment.'); refreshMe(); setPaying(false) } }
    catch (e) { setToast((e as Error).message); setPaying(false) }
  }
  useEffect(() => { getPlans().then(setPlans) }, [])
  useEffect(() => { const want = sessionStorage.getItem('sk-plan'); if (user && want) { sessionStorage.removeItem('sk-plan'); pickPlan(want) } }, [user])
  useEffect(() => {
    loadConfig().then(async c => {
      setBilling(c.billing)
      setUser(await currentUser())
      if (c.billing) refreshMe()
    })
    if (new URLSearchParams(location.search).get('topup') === 'done') { setToast('Payment received. Your credits will appear in a moment.'); history.replaceState(null, '', location.pathname) }
  }, [])
  useEffect(() => onAuth(u => { setUser(u); refreshMe() }), [billing])

  const [panel, setPanel] = useState(false)
  const openProject = (p: Project, start?: Start) => { setPanel(false); setOpen({ project: p, start }); window.scrollTo(0, 0) }
  const refresh = () => setProjects(listProjects())
  const openId = (id: string) => { const p = loadProject(id); if (p) openProject(p); else setToast("This project couldn't be opened.") }
  const removeId = (id: string) => {
    if (!confirm(user ? 'Delete this project from your account and every device? This cannot be undone.' : 'Delete this project from this browser? This cannot be undone.')) return
    deleteProject(id); refresh()
    if (open?.project.id === id) setOpen(null)
  }
  const gridProps = { projects, current: open?.project.id, onOpen: openId, onRename: (id: string, n: string) => { renameProject(id, n); refresh(); if (open?.project.id === id) { const p = loadProject(id); if (p) setOpen({ project: p, rev: Date.now() }) } }, onCopy: (id: string) => { const p = loadProject(id); if (p) { copyProject(p); refresh(); setToast(`Saved a copy of “${p.name}”.`) } }, onDelete: removeId }
  const create = (start?: Start, name = 'New project') => {
    const p: Project = { id: newId(), name, building: null, versions: [], messages: [], updatedAt: Date.now() }
    openProject(p, start)
  }
  const sample = () => {
    const p: Project = { id: newId(), name: 'Sample Villa', building: SAMPLE_VILLA, versions: [], updatedAt: Date.now(),
      messages: [{ id: newId(), role: 'ai', text: 'Here is a sample 3-bedroom villa. Open the 3D view and press Walk to go inside, or ask me to change anything, for example "add a second floor with two bedrooms".', at: Date.now() }] }
    saveProject(p); setProjects(listProjects()); openProject(p)
  }

  const header = (
    <header className="top">
      <button className="link" onClick={() => { setOpen(null); setProjects(listProjects()) }}><Logo /></button>
      {!open && <nav className="nav wide-only"><a href="#how">How it works</a><a href="#examples">Examples</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a></nav>}
      <div className="grow" />
      {(projects.length > 0 || open) && <button className="ghost sm" onClick={() => { refresh(); setPanel(true) }}>My projects{projects.length ? <span className="wide-only"> ({projects.length})</span> : null}</button>}
      {billing && user && me?.signedIn && <button className="pill credits" onClick={() => setCreditsOpen(true)} title="Credits are shared with your Clipeazy account">{me.plan?.complimentary ? <>Complimentary<span className="wide-only"> plan</span></> : <>{credits(me.balance).toLocaleString('en-US')}<span className="wide-only"> credits</span></>}</button>}
      {signInReady() && (user
        ? <button className="ghost who" onClick={() => signOut()} title={user.email}><span className="wide-only">{user.email?.split('@')[0]} · </span>Sign out</button>
        : <button className="primary sm" onClick={() => signIn().catch(e => setToast(e.message))}>Sign in with Google</button>)}
    </header>
  )

  return (
    <div className={open ? 'app editing' : 'app'}>
      {header}
      {open
        ? <Editor key={`${open.project.id}${open.rev ?? ''}`} initial={open.project} start={open.start} signedIn={!!user} onSaved={refresh} onOpenCopy={p => { refresh(); openProject(p); setToast(`Saved as “${p.name}”. You're now working on the copy.`) }}
            onNeed={() => { setCreditsOpen(true); refreshMe() }}
            onCharged={refreshMe} />
        : <Home plans={plans} me={me} paying={paying} onPick={pickPlan} trialOffer={trial?.trial_available !== false} projects={projects} signedIn={!!user} canSignIn={signInReady()} synced={synced} onSignIn={() => signIn().catch(e => setToast(e.message))} onCreate={create} onSample={sample}
            grid={gridProps}
            onError={setToast} />}
      {panel && <ProjectsPanel {...gridProps} onClose={() => setPanel(false)} onNew={() => { setPanel(false); setOpen(null); setTimeout(() => document.querySelector<HTMLTextAreaElement>('.describe textarea, .describe input')?.focus(), 50) }} />}
      {creditsOpen && <CreditsModal me={me} plans={plans} trial={trial} paying={paying} onPick={pickPlan} onClose={() => setCreditsOpen(false)} onError={setToast} signedIn={!!user} />}
      {toast && <div className="toast" onClick={() => setToast('')}>{toast}</div>}
    </div>
  )
}

function Home({ plans, me, paying, onPick, trialOffer, projects, signedIn, canSignIn, synced, onSignIn, onCreate, onSample, grid, onError }: {
  plans: Plan[]; me: Me | null; paying: boolean; onPick: (id: string) => void; trialOffer: boolean
  projects: ProjectMeta[]; signedIn: boolean; canSignIn: boolean; synced: boolean | null; onSignIn: () => void; onCreate: (s?: Start, name?: string) => void; onSample: () => void; grid: Parameters<typeof ProjectGrid>[0]; onError: (m: string) => void
}) {
  const [text, setText] = useState('')
  const [drag, setDrag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const useFile = async (f?: File | null) => {
    if (!f) return
    if (!f.type.startsWith('image/') && f.type !== 'application/pdf') return onError('Upload a sketch, plan, elevation or photo (JPG, PNG, WEBP or PDF).')
    try { const img = f.type === 'application/pdf' ? await fileToPdf(f) : await fileToImage(f, 2000); onCreate({ sketch: img, prompt: text }, f.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'New project') } catch (e) { onError((e as Error).message) }
  }
  const oldHost = /(^|\.)clipeazy\.com$/.test(location.hostname)
  return (
    <main className="home">
      {oldHost && <div className="moved">
        <b>Sketcheaze has a new address: sketch.liveeze.com</b>
        <span>{signedIn ? (synced ? 'Your projects from this page are saved to your account, so they open there too.' : 'Saving your projects to your account…') : 'Sign in here once to move your projects with you.'}</span>
        {signedIn ? <a className="primary sm" href="https://sketch.liveeze.com/">Open the new address</a> : canSignIn && <button className="primary sm" onClick={onSignIn}>Sign in to move projects</button>}
      </div>}
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">✦ The AI alternative to SketchUp</span>
          <h1>Turn any sketch, plan or photo into a <em>measured 3D model</em> in minutes.</h1>
          <p>Built for architects, interior designers and home owners. Upload what you already have: Sketcheaze draws the measured plan, builds a realistic 3D you can walk through, and changes anything you ask, in plain words. Present it to clients the same day and open it in AutoCAD, SketchUp or Revit.</p>
          <div className="hero-cta">
            <a className="primary lg" href="#pricing">Start your 3-day free trial</a>
            <button className="ghost lg" onClick={() => { document.getElementById('try')?.scrollIntoView({ behavior: 'smooth' }); setTimeout(() => input.current?.click(), 500) }}>Upload a sketch</button>
          </div>
          <p className="trust">✓ 3-day free trial &nbsp; ✓ Plans from $19 a month &nbsp; ✓ Cancel any time</p>
        </div>
        <HeroVideo />
      </section>

      <section className="try" id="try">
        <div className={drag ? 'drop on' : 'drop'}
          onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); useFile(e.dataTransfer.files?.[0]) }}>
          <button className="drop-btn" onClick={() => input.current?.click()}>
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /><path d="M12 4v12M7 9l5-5 5 5" /></svg>
            <b>Upload a sketch, plan or photo</b>
            <span>Hand sketch, PDF drawing, elevation or a photo of the house · drag it here</span>
          </button>
          <input ref={input} type="file" accept="image/*,application/pdf" hidden onChange={e => useFile(e.target.files?.[0])} />
          <div className="or"><span>or describe it</span></div>
          <form className="describe" onSubmit={e => { e.preventDefault(); if (text.trim()) onCreate({ prompt: text.trim() }, 'New project') }}>
            <textarea value={text} onChange={e => setText(e.target.value)} rows={3} placeholder="e.g. A modern 4-bedroom villa on a 20 × 30 m plot with a majlis, maid room, double garage and a pool" />
            <div className="row cta"><button type="button" className="ghost" onClick={onSample}>Try the sample villa</button><div className="grow" /><button className="primary" disabled={!text.trim()}>Create plan</button></div>
          </form>
        </div>
      </section>

      {projects.length > 0 && (
        <section className="projects" id="projects">
          <h2>My projects</h2>
          <ProjectGrid {...grid} />
          <p className="fine">{signedIn ? (synced === false ? 'Could not reach your account just now. Projects are saved in this browser and will sync on your next visit.' : 'Projects are saved to your account and open on any device.') : <>Projects are saved in this browser. {canSignIn && <button className="link" onClick={onSignIn}>Sign in</button>} to keep them in your account and open them on any device.</>}</p>
        </section>
      )}
      <ProofBar />
      <HowItWorks />
      <Showcase />
      <Features />
      <Audience />
      <Pricing plans={plans} me={me} busy={paying} onPick={onPick} trial={trialOffer} />
      <Faq />
      <FinalCta onStart={() => document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth' })} />
      <footer className="foot"><span>© {new Date().getFullYear()} Sketcheaze · Skilleaze Global LLP · <a href="/about">About</a> · <a href="/guides">Guides</a> · <a href="/locations">Locations</a> · <a href="./terms.html">Terms</a> · <a href="./refunds.html">Refunds</a> · <a href="./privacy.html">Privacy</a> · <a href="mailto:skilleaze.com@gmail.com">Contact</a></span><span>Concept and design-development drawings. Have an engineer check them before construction.</span></footer>
    </main>
  )
}

function CreditsModal({ me, plans, trial, paying, onPick, onClose, onError, signedIn }: { me: Me | null; plans: Plan[]; trial: { projects_left: number; edits_left: number; trial_available?: boolean } | null; paying: boolean; onPick: (id: string) => void; onClose: () => void; onError: (m: string) => void; signedIn: boolean }) {
  const [busy, setBusy] = useState(false)
  const go = async (fn: () => Promise<void>) => { setBusy(true); try { await fn() } catch (e) { onError((e as Error).message); setBusy(false) } }
  const member = !!me?.plan?.active
  return (
    <div className="modal" onClick={onClose}>
      <div className={`sheet${member || me?.plan?.complimentary ? '' : ' wide'}`} onClick={e => e.stopPropagation()}>
        <h3>{member ? 'Your plan and credits' : 'Pick a plan'}</h3>
        {!signedIn ? <><p>Sign in with Google, then pick a plan to start your 3-day free trial.</p><button className="primary" onClick={() => go(signIn)}>Sign in with Google</button></>
          : <>
            {me?.plan?.complimentary
              ? <><p className="big">Complimentary <small>plan</small></p><p className="fine">Free for life: drawing, edits, renders and videos cost you nothing.</p></>
              : <p className="big">{credits(me?.balance).toLocaleString('en-US')} <small>credits{member && me?.plan?.name ? ` · ${me.plan.name}` : ''}</small></p>}
            {!member && !me?.plan?.complimentary && <p className="fine">{trial?.trial_available !== false ? 'Try any plan free for 3 days: add your card, get 1 project and 5 changes, and your plan starts on day 4 unless you cancel.' : 'Pick a plan to keep designing.'}</p>}
            {member && !me?.plan?.complimentary && trial && (trial.projects_left > 0 || trial.edits_left > 0) && <p className="fine">Free trial left: {trial.projects_left} project{trial.projects_left === 1 ? '' : 's'} and {trial.edits_left} change{trial.edits_left === 1 ? '' : 's'}. Renders and videos start when your plan's credits arrive.</p>}
            {!me?.plan?.complimentary && <PlanCards plans={plans} me={me} busy={paying || !me?.payments} onPick={onPick} trial={trial?.trial_available !== false} />}
            {member && <><p className="fine">Need more this month? Add credits:</p><div className="amounts">{[10, 25, 50, 100].map(a => <button key={a} className="ghost" disabled={busy || !me?.payments} onClick={() => go(() => buyCredits(a))}>${a}</button>)}</div></>}
            {!me?.payments && <p className="fine">Payments are not switched on yet.</p>}
            <p className="fine">Card, Google Pay or Apple Pay. One balance for Sketcheaze and Clipeazy. Viewing, walking and downloads are always free.</p>
          </>}
        <button className="link close" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
