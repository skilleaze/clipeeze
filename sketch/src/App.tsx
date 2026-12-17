import { fileToPdf } from './upload'
import { useEffect, useRef, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import type { Me } from './api'
import { buyCredits, credits, currentUser, fileToImage, getMe, loadConfig, onAuth, signIn, signInReady, signOut, startMembership } from './api'
import type { Project, ProjectMeta } from './store'
import { deleteProject, listProjects, loadProject, newId, saveProject } from './store'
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
  const [open, setOpen] = useState<{ project: Project; start?: Start } | null>(null)
  const [creditsOpen, setCreditsOpen] = useState(false)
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

  const refreshMe = () => getMe().then(setMe).catch(() => {})
  useEffect(() => {
    loadConfig().then(async c => {
      setBilling(c.billing)
      setUser(await currentUser())
      if (c.billing) refreshMe()
    })
    if (new URLSearchParams(location.search).get('topup') === 'done') { setToast('Payment received. Your credits will appear in a moment.'); history.replaceState(null, '', location.pathname) }
  }, [])
  useEffect(() => onAuth(u => { setUser(u); refreshMe() }), [billing])

  const openProject = (p: Project, start?: Start) => { setOpen({ project: p, start }); window.scrollTo(0, 0) }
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
      <div className="grow" />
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
        ? <Editor key={open.project.id} initial={open.project} start={open.start} onSaved={() => setProjects(listProjects())}
            onNeed={() => { setCreditsOpen(true); refreshMe() }}
            onCharged={refreshMe} />
        : <Home projects={projects} signedIn={!!user} canSignIn={signInReady()} synced={synced} onSignIn={() => signIn().catch(e => setToast(e.message))} onCreate={create} onSample={sample}
            onOpen={id => { const p = loadProject(id); if (p) openProject(p); else setToast("This project couldn't be opened.") }}
            onDelete={id => { if (confirm(user ? 'Delete this project from your account and every device? This cannot be undone.' : 'Delete this project from this browser? This cannot be undone.')) { deleteProject(id); setProjects(listProjects()) } }}
            onError={setToast} />}
      {creditsOpen && <CreditsModal me={me} onClose={() => setCreditsOpen(false)} onError={setToast} signedIn={!!user} />}
      {toast && <div className="toast" onClick={() => setToast('')}>{toast}</div>}
    </div>
  )
}

function Home({ projects, signedIn, canSignIn, synced, onSignIn, onCreate, onSample, onOpen, onDelete, onError }: {
  projects: ProjectMeta[]; signedIn: boolean; canSignIn: boolean; synced: boolean | null; onSignIn: () => void; onCreate: (s?: Start, name?: string) => void; onSample: () => void; onOpen: (id: string) => void; onDelete: (id: string) => void; onError: (m: string) => void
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
          <span className="eyebrow">✦ For architects, engineers and home owners</span>
          <h1>From a rough sketch to a measured plan and a <em>3D model</em> you can walk through.</h1>
          <p>Upload a hand sketch, a PDF plan or a photo of a house. Sketcheaze draws a proper measured plan, builds a realistic 3D model with real materials, and lets you change anything just by asking. Download for AutoCAD and SketchUp.</p>
        </div>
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

      <section className="steps">
        {[['1', 'Sketch to plan', 'Claude reads your sketch and draws a clean plan with walls, doors, windows, room areas and dimension chains.'],
          ['2', 'Plan to 3D', 'See the building in 3D straight away. Orbit around it or walk through the rooms at eye height.'],
          ['3', 'Change by asking', '"Make the front all glass", "add a second floor", or upload photos of a style you like.'],
          ['4', 'Download', 'PDF drawings, DXF for AutoCAD, DAE for SketchUp and GLB for Blender, Rhino or Unreal.']].map(([n, t, d]) => (
          <div key={n} className="step"><span>{n}</span><b>{t}</b><p>{d}</p></div>
        ))}
      </section>

      {projects.length > 0 && (
        <section className="projects">
          <h2>Your projects</h2>
          <div className="grid">
            {projects.map(p => (
              <div key={p.id} className="card" onClick={() => onOpen(p.id)}>
                <div className="thumb">{p.thumb ? <img src={p.thumb} alt="" /> : <span>No preview yet</span>}</div>
                <div className="meta"><b>{p.name}</b><span>{p.rooms} rooms · {new Date(p.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span></div>
                <button className="x" title="Delete project" onClick={e => { e.stopPropagation(); onDelete(p.id) }}>×</button>
              </div>
            ))}
          </div>
          <p className="fine">{signedIn ? (synced === false ? 'Could not reach your account just now. Projects are saved in this browser and will sync on your next visit.' : 'Projects are saved to your account and open on any device.') : <>Projects are saved in this browser. {canSignIn && <button className="link" onClick={onSignIn}>Sign in</button>} to keep them in your account and open them on any device.</>}</p>
        </section>
      )}
      <footer className="foot"><span>© {new Date().getFullYear()} Sketcheaze</span><span>Concept and design-development drawings. Have an engineer check them before construction.</span></footer>
    </main>
  )
}

function CreditsModal({ me, onClose, onError, signedIn }: { me: Me | null; onClose: () => void; onError: (m: string) => void; signedIn: boolean }) {
  const [busy, setBusy] = useState(false)
  const go = async (fn: () => Promise<void>) => { setBusy(true); try { await fn() } catch (e) { onError((e as Error).message); setBusy(false) } }
  const needPlan = me?.plan?.required !== false && !me?.plan?.active
  return (
    <div className="modal" onClick={onClose}>
      <div className="sheet" onClick={e => e.stopPropagation()}>
        <h3>Credits</h3>
        {!signedIn ? <><p>Sign in with Google to draw with Sketcheaze.</p><button className="primary" onClick={() => go(signIn)}>Sign in with Google</button></>
          : <>
            {me?.plan?.complimentary
              ? <><p className="big">Complimentary <small>plan</small></p><p className="fine">Free for life: drawing, edits, renders and videos cost you nothing.</p></>
              : <p className="big">{credits(me?.balance).toLocaleString('en-US')} <small>credits</small></p>}
            <p className="fine">One balance for Sketcheaze and Clipeazy. Drawing and edits use credits; viewing, walking and downloads are free.</p>
            {me?.plan?.complimentary ? null : needPlan
              ? <><p>Start your membership (${me?.plan?.price ?? 20} a month, paid back to you as credits) to begin.</p><button className="primary" disabled={busy || !me?.payments} onClick={() => go(startMembership)}>Become a member</button></>
              : <div className="amounts">{[10, 25, 50, 100].map(a => <button key={a} className="ghost" disabled={busy || !me?.payments} onClick={() => go(() => buyCredits(a))}>${a}</button>)}</div>}
            {!me?.payments && <p className="fine">Payments are not switched on yet.</p>}
          </>}
        <button className="link close" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
