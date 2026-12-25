import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, CREDITS_PER_USD, setCreditMultiplier, allModels, api, authHeaders, fmtCredits, setAuthGetter, toCredits, deleteMedia, putBlob, estimate, fileToDataUri, fixSettings, fmtCost, getMedia, keyStore, loadJobs, pollinations, pollinationsWait, priceTag, putMedia, saveJobs, toDataUri } from './lib'
import type { Job, Keys, Kind, Model, ModeKey, Settings } from './lib'
import { accessToken, currentUser, deleteFromLibrary, initCloud, loadLibrary, loadVault, onAuth, saveToLibrary, saveVault, signInWithGoogle, signOut, signedUrl } from './cloud'
import type { User } from '@supabase/supabase-js'
import Design from './Design'
import Admin from './Admin'
import Avatar from './Avatar'
import Audio from './Audio'
import { Chevron, Close, Download, Lock, Play, Plus } from './icons'

type Tab = Kind | 'avatar' | 'design' | 'library' | 'admin'
type Membership = { active: boolean; until: string | null; cancelled: boolean; price: number; bonus: number; required: boolean; complimentary?: boolean; id?: string | null; name?: string | null; credits?: number; voices?: number }
type PlanInfo = { id: string; name: string; tagline: string; price_cents: number; credits: number; voices: number; features: string[]; highlight: boolean }
type Me = { balance: number; markup: number; fee: number; isAdmin: boolean; payments: boolean; autoOn: boolean; autoAmount: number; plan: Membership }
setAuthGetter(accessToken)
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
  const plan: Plan = 'all'
  const [bill, setBill] = useState(false)
  const [freeCloud, setFreeCloud] = useState(false)
  const [platformDesign, setPlatformDesign] = useState(false)
  const [me, setMe] = useState<Me | null>(null)
  const [credits, setCredits] = useState(false)
  const [askSignIn, setAskSignIn] = useState(false)
  const [pricing, setPricing] = useState(() => location.pathname === '/pricing' || new URLSearchParams(location.search).has('plans'))
  useEffect(() => { const on = () => setAskSignIn(true); window.addEventListener('clipeeze:signin', on); return () => window.removeEventListener('clipeeze:signin', on) }, [])
  const [offer, setOffer] = useState<{ pct: number; label: string | null; ends: string | null } | null>(null)
  const models = useMemo(() => allModels(local).filter(m => !bill || (m.provider !== 'google' && m.provider !== 'local' && (m.provider !== 'cloudflare' || freeCloud) && (m.provider !== 'runware' || m.rates.length > 0))), [local, bill, freeCloud])

  const [user, setUser] = useState<User | null>(null)
  const [cloudOn, setCloudOn] = useState(false)
  const [syncNote, setSyncNote] = useState('')
  useEffect(() => {
    let off = () => {}
    fetch('/api/config').then(r => r.json()).then(async c => {
      setLocal(!!c.local); setBill(!!c.billing); setFreeCloud(!!c.freeCloud); setPlatformDesign(!!c.platformDesign)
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
  const refreshMe = useCallback(async () => {
    try {
      const r = await fetch('/api/billing/me', { headers: await authHeaders() }).then(r => r.json())
      setMe(r.enabled && r.signedIn ? { balance: r.balance, markup: r.markup, fee: r.fee || 0, isAdmin: r.isAdmin, payments: r.payments, autoOn: !!r.autoOn, autoAmount: r.autoAmount || 10, plan: r.plan || { active: false, until: null, cancelled: false, price: 20, bonus: 0, required: true } } : null)
    } catch { /* offline */ }
  }, [])
  useEffect(() => { if (bill) refreshMe() }, [bill, userId, refreshMe])
  useEffect(() => { if (bill) fetch('/api/billing/offer').then(r => r.json()).then(r => setOffer(r.offer || null)).catch(() => {}) }, [bill])
  useEffect(() => {
    const q = new URLSearchParams(location.search)
    if (q.get('topup') !== 'done') return
    history.replaceState(null, '', location.pathname)
    setSyncNote(q.get('status') === 'failed' ? 'The payment did not go through. You were not charged.' : 'Thank you. Your credit will appear in a few seconds.')
    let n = 0; const t = setInterval(() => { refreshMe(); if (++n > 8) clearInterval(t) }, 3000)
    return () => clearInterval(t)
  }, [refreshMe])
  const billRef = useRef(bill); billRef.current = bill
  const mult = bill ? (1 + (me?.markup ?? 20) / 100) * (1 + (me?.fee ?? 0) / 100) : null
  setCreditMultiplier(mult)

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
        if (!key && !billRef.current) continue
        try {
          const r = await api<{ status: string; outputs: Job['outputs']; error?: string }>(`/api/task/${j.taskUUID}`, billRef.current ? {} : { 'x-runware-key': key })
          if (r.status === 'success') update(j.id, { status: 'success', outputs: r.outputs })
          else if (r.status === 'error') update(j.id, { status: 'error', error: r.error })
        } catch { /* transient */ }
      }
    }, 4000)
    return () => clearInterval(t)
  }, [update])

  const submit = async (job: Job, model: Model, body: Record<string, unknown>) => {
    const k = keyRef.current
    if (bill) {
      if (model.provider !== 'pollinations' && !user) { setAskSignIn(true); return }
    } else {
      if (model.provider === 'runware' && !k.runware) { setShowKey(true); return }
      if (model.provider === 'cloudflare' && (!k.cfToken || !k.cfAccount)) { setShowKey(true); return }
      if (model.provider === 'google' && !k.google) { setShowKey(true); return }
    }
    setJobs(js => [job, ...js])
    try {
      if (model.provider === 'runware') {
        const r = await api<{ taskUUID: string; outputs: Job['outputs'] }>('/api/generate', bill ? {} : { 'x-runware-key': k.runware }, { method: 'POST', body: JSON.stringify(body) })
        update(job.id, { taskUUID: r.taskUUID, status: r.outputs.length ? 'success' : 'processing', outputs: r.outputs })
        if (bill) refreshMe()
      } else if (model.provider === 'google') {
        const gk = { 'x-goog-key': k.google }
        if (model.kind === 'video') {
          const r = await api<{ id: string }>('/api/google/video', gk, { method: 'POST', body: JSON.stringify({ prompt: body.prompt, aspect: body.aspect, tier: body.tier, startImage: body.startImage, endImage: body.endImage }) })
          update(job.id, { taskUUID: r.id, status: 'processing' })
        } else {
          update(job.id, { status: 'processing' })
          const r = await api<{ image?: string }>('/api/google/image', gk, { method: 'POST', body: JSON.stringify({ model: model.googleModel, prompt: body.prompt, aspect: body.aspect, tier: body.tier, refImages: body.refImages }) })
          if (!r.image) throw new Error('Google returned the image in a format Clipeazy cannot show yet.')
          update(job.id, { status: 'success', outputs: [{ url: await putMedia(job.id, r.image), cost: null }] })
        }
      } else if (model.provider === 'pollinations') {
        if (pollinationsWait()) update(job.id, { status: 'processing' })
        const url = await pollinations(String(body.prompt), job.aspect, job.id)
        update(job.id, { status: 'success', outputs: [{ url, cost: 0 }] })
      } else {
        update(job.id, { status: 'processing' })
        const path = model.provider === 'cloudflare' ? '/api/free/cloudflare' : '/api/free/local'
        const headers: Record<string, string> = model.provider === 'cloudflare' && !freeCloud ? { 'x-cf-token': k.cfToken } : {}
        const r = await api<{ image: string }>(path, headers, { method: 'POST', body: JSON.stringify({ ...body, accountId: k.cfAccount, cfModel: model.cfModel, aspect: job.aspect }) })
        const ref = await putMedia(job.id, r.image)
        update(job.id, { status: 'success', outputs: [{ url: ref, cost: 0 }] })
      }
    } catch (e) {
      const code = (e as ApiError).code
      if (code === 'topping_up') { setJobs(js => js.filter(x => x.id !== job.id)); setSyncNote('Adding credits from your saved card. Press Create again in a few seconds.'); setTimeout(refreshMe, 6000); return }
      if (code === 'credit' || code === 'signin') { setJobs(js => js.filter(x => x.id !== job.id)); if (code === 'credit') setCredits(true); else setAskSignIn(true); return }
      update(job.id, { status: 'error', error: (e as Error).message })
    }
  }

  const remove = (j: Job) => { j.outputs.forEach(o => deleteMedia(o.url)); if (j.saved) deleteFromLibrary(j).catch(() => {}); setJobs(js => js.filter(x => x.id !== j.id)) }
  const logout = async () => {
    await signOut()
    keyStore.set({ runware: '', cfToken: '', cfAccount: '', google: '', anthropic: '' }, false)
    setKeys(keyStore.get())
    setJobs(js => js.filter(j => !j.saved))
  }
  const isAvatar = (j: Job) => j.modelId.startsWith('avatar-')
  const visible = tab === 'library' ? jobs : tab === 'avatar' ? jobs.filter(isAvatar) : jobs.filter(j => j.kind === tab && j.provider !== 'claude' && !isAvatar(j))
  const spent = jobs.reduce((s, j) => s + j.outputs.reduce((a, o) => a + (o.cost ?? 0), 0), 0)
  const freeCount = jobs.filter(j => j.status === 'success' && j.provider && !['runware', 'google', 'claude'].includes(j.provider)).length
  const anyKey = !!(keys.runware || keys.cfToken || keys.google || keys.anthropic)

  return (
    <div className="app">
      <header className="top">
        <div className="brand" onClick={() => setTab('video')}><img src="/brand/clipeazy-logo-dark.svg" alt="Clipeazy" height={28} /></div>
        <nav className="tabs">
          {(['video', 'image', 'avatar', 'audio', 'design', 'library', ...(me?.isAdmin ? ['admin'] : [])] as Tab[]).map(t => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'video' ? 'Video' : t === 'image' ? 'Image' : t === 'avatar' ? 'Avatar' : t === 'audio' ? 'Audio' : t === 'design' ? 'Design' : t === 'admin' ? 'Admin' : 'My files'}</button>
          ))}
        </nav>
        <div className="top-right">
          {!bill && (spent > 0 || freeCount > 0) && <span className="spent" title="Provider costs of generations on this device">Spent {spent > 0 ? fmtCost(spent) : '$0'}{freeCount ? ` · ${freeCount} free` : ''}</span>}
          {!bill && <button className={`keybtn ${anyKey ? 'ok' : ''}`} onClick={() => setShowKey(true)}><span className="dot" />{anyKey ? 'API keys' : 'Add API keys'}</button>}
          {bill && !user && <button className="ghost small pricing-btn" onClick={() => setPricing(true)}>Pricing</button>}
          {cloudOn && (user
            ? <AccountBar user={user} me={bill ? me : null} onCredits={() => setCredits(true)} onPlans={() => setPricing(true)} onFiles={() => setTab('library')} onLogout={logout} />
            : <button className="gbtn" onClick={() => signInWithGoogle().catch(e => setSyncNote(e.message))}><GoogleG /> Sign in</button>)}
        </div>
      </header>

      {offer && <div className="offer-bar"><b>{offer.label || 'Launch offer'}</b><span>{offer.pct}% off every video, image and avatar{offer.ends ? ` until ${new Date(offer.ends).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}</span>{user && <button onClick={() => setCredits(true)}>Get credits</button>}</div>}
      {syncNote && <div className="note" onClick={() => setSyncNote('')}>{syncNote} <span><Close size={12} /></span></div>}
      {tab === 'admin' && me?.isAdmin ? <main className="design-wrap"><Admin /></main> :
      tab === 'avatar' ? <main className="design-wrap">
        <Avatar onCreated={j => { setJobs(js => [j, ...js]); if (bill) refreshMe() }} onBilling={code => { if (code === 'credit') setCredits(true); else if (code === 'signin') setAskSignIn(true); else if (code === 'topping_up') setTimeout(refreshMe, 6000) }} />
        {visible.length > 0 && <div className="feed av-feed">{visible.map(j => <Card key={j.id} job={j} onOpen={() => setViewer(j)} onRemove={() => remove(j)} onAnimate={() => {}} />)}</div>}
      </main> :
      tab === 'audio' ? <main className="design-wrap">
        <Audio onCreated={j => { setJobs(js => [j, ...js]); if (bill) refreshMe() }} onBilling={code => { if (code === 'credit') setCredits(true); else if (code === 'signin') setAskSignIn(true); else if (code === 'topping_up') setTimeout(refreshMe, 6000) }} />
        {visible.length > 0 && <div className="feed av-feed audio-feed">{visible.map(j => <Card key={j.id} job={j} onOpen={() => setViewer(j)} onRemove={() => remove(j)} onAnimate={() => {}} />)}</div>}
      </main> :
      tab === 'design' ? <main className="design-wrap"><Design keys={keys} platform={platformDesign} onNeedKey={() => bill ? (user ? setCredits(true) : setAskSignIn(true)) : setShowKey(true)} onSaved={j => { setJobs(js => [j, ...js]); if (bill) refreshMe() }} /></main> :
      <main className="feed-wrap">
        {visible.length === 0 ? <Hero kind={tab === 'image' ? 'image' : 'video'} hasKey={bill || anyKey} onKey={() => setShowKey(true)} onFree={() => setTab('image')} models={models} /> : (
          <><div className="feed">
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
          </div></>
        )}
      </main>}

      {(tab === 'video' || tab === 'image') && models.some(m => m.kind === tab) && <Composer kind={tab} key={`${tab}-${plan}-${bill}`} plan={plan} models={models.filter(m => m.kind === tab)} keys={keys} onSubmit={submit} markup={mult}
        handoff={tab === 'video' ? handoff : null} clearHandoff={() => setHandoff(null)} />}
      {showKey && <KeyModal current={keys} signedIn={!!user} onClose={() => setShowKey(false)} onSave={(k, remember) => {
        keyStore.set(k, remember || !!user); setKeys(k); setShowKey(false)
        if (user) saveVault(k).catch(() => setSyncNote('Couldn’t save your keys to your account. They’re saved on this device.'))
      }} />}
      {viewer && <Viewer job={viewer} onClose={() => setViewer(null)} />}
      {pricing && !credits && <PlansModal current={me?.plan?.active ? me.plan.id || null : null} offer={offer?.pct ?? 0} payments={!!me?.payments || !user} member={!!me?.plan?.active && !me?.plan?.complimentary}
        onChanged={() => { refreshMe(); setPricing(false) }} onClose={() => { setPricing(false); if (location.pathname === '/pricing') history.replaceState(null, '', '/') }} />}
      {credits && <CreditsModal offer={offer?.pct ?? 0} balance={toCredits(me?.balance ?? 0)} payments={!!me?.payments} autoOn={!!me?.autoOn} autoAmount={me?.autoAmount ?? 10} plan={me?.plan ?? null} onChanged={refreshMe} onClose={() => setCredits(false)} />}
      {askSignIn && <div className="overlay" onClick={() => setAskSignIn(false)}><div className="modal small-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><h3>Sign in to create</h3><button className="x" onClick={() => setAskSignIn(false)} title="Close"><Close size={16} /></button></div>
        <p className="modal-sub">Sign in with Google so your credit and your creations are saved to your account.</p>
        <button className="cta wide" onClick={() => signInWithGoogle().catch(e => setSyncNote(e.message))}><GoogleG /> Continue with Google</button>
      </div></div>}
      <nav className="legal-links"><a href="/pricing" onClick={e => { e.preventDefault(); setPricing(true) }}>Pricing</a><a href="/guides">Guides</a><a href="/locations">Locations</a><a href="/privacy.html">Privacy</a><a href="/refunds.html">Refunds</a><a href="/terms.html">Terms</a><a href="/brand">Brand</a></nav>
    </div>
  )
}

function GoogleG() {
  return <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>
}

function AccountBar({ user, me, onCredits, onPlans, onFiles, onLogout }: { user: User; me: Me | null; onCredits: () => void; onPlans: () => void; onFiles: () => void; onLogout: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [open])
  const meta = user.user_metadata || {}
  const name = (meta.full_name || meta.name || user.email || 'Account') as string
  const pic = meta.avatar_url as string | undefined
  const initials = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('') || 'C'
  const plan = me?.plan
  const vip = !!plan?.complimentary
  const member = !!plan?.active
  const tier = vip ? 'Free for life' : member ? plan?.name || 'Member' : 'No plan'
  const credits = me ? fmtCredits(toCredits(me.balance)) : ''
  const renew = plan?.until ? new Date(plan.until).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''
  const go = (f: () => void) => { setOpen(false); f() }
  const Avatar = ({ big }: { big?: boolean }) => (
    <span className={`av-ring ${vip ? 'vip' : member ? 'member' : ''} ${big ? 'big' : ''}`}>
      <span className="av-in">{pic ? <img src={pic} alt="" referrerPolicy="no-referrer" /> : <b>{initials}</b>}</span>
    </span>
  )
  return (
    <div className="acctbar" ref={ref}>
      {me && <button className="wallet" onClick={vip ? () => setOpen(o => !o) : member ? onCredits : onPlans} title={vip ? 'Free for life' : member ? 'Add credits' : 'Choose a plan'}>
        <span className="gem" aria-hidden="true" />
        <span className="wallet-n">{vip ? 'Unlimited' : credits}</span>
        {!vip && <span className="wallet-l">credits</span>}
        <span className={`tier-chip ${vip ? 'vip' : member ? 'on' : 'none'}`}>{vip ? 'Free for life' : member ? tier : 'Choose plan'}</span>
      </button>}
      <button className="av-btn" onClick={() => setOpen(o => !o)} aria-label="Account" aria-expanded={open}><Avatar /></button>
      {open && <div className="acct-panel" role="menu">
        <div className="acct-top">
          <Avatar big />
          <div><b>{name}</b><span>{user.email}</span></div>
        </div>
        {me && <div className={`acct-plan ${vip ? 'vip' : member ? 'on' : ''}`}>
          <div className="acct-plan-row"><span>Plan</span><b>{tier}</b></div>
          {!vip && <div className="acct-plan-row"><span>Credits</span><b>{credits}</b></div>}
          {member && !vip && plan?.credits ? <div className="acct-plan-row"><span>{plan.cancelled ? 'Ends' : 'Renews'}</span><b>{renew}{plan.cancelled ? '' : ` · +${fmtCredits(plan.credits)}`}</b></div> : null}
          {vip && <p>Everything on Clipeazy is included at no cost on this account.</p>}
          {!vip && <div className="acct-actions">
            {member ? <>
              <button className="cta small" onClick={() => go(onCredits)}>Add credits</button>
              <button className="ghost small" onClick={() => go(onPlans)}>Change plan</button>
            </> : <button className="cta small wide" onClick={() => go(onPlans)}>Choose a plan</button>}
          </div>}
        </div>}
        <nav className="acct-links">
          <button onClick={() => go(onFiles)}>My files</button>
          {me && !vip && member && <button onClick={() => go(onCredits)}>Billing and auto top-up</button>}
          <a href="/pricing" onClick={e => { e.preventDefault(); go(onPlans) }}>Pricing</a>
          <a href="/terms.html">Terms and refunds</a>
        </nav>
        <button className="acct-out" onClick={() => go(onLogout)}>Sign out</button>
      </div>}
    </div>
  )
}

const IDEAS: Record<'video' | 'image', string[]> = {
  image: ['A puppy playing in the snow', 'Sunset over the Dubai skyline', 'A birthday cake with candles', 'A cozy coffee shop on a rainy day'],
  video: ['Waves rolling onto a sunny beach', 'A paper boat floating down a stream', 'Fireworks over a city at night', 'A cat chasing a butterfly in a garden'],
}

function Hero({ kind, hasKey, onKey }: { kind: Kind; hasKey: boolean; onKey: () => void; onFree: () => void; models: Model[] }) {
  const use = (t: string) => window.dispatchEvent(new CustomEvent('clipeeze:use', { detail: { prompt: t, aspect: kind === 'video' ? '16:9' : '1:1' } }))
  return (
    <section className="simple">
      <div className="glass hero-card">
        <h1>What would you like to make?</h1>
        <p className="sub">{kind === 'video' ? 'Write a few words below and Clipeazy turns them into a video.' : 'Write a few words below and Clipeazy turns them into a picture. Free, no sign-up.'}</p>
        <div className="steps3">
          <div><span>1</span><b>Write</b><p>Say what you want to see.</p></div>
          <div><span>2</span><b>Press Create</b><p>Wait a few seconds.</p></div>
          <div><span>3</span><b>Save</b><p>Download and share it.</p></div>
        </div>
        <p className="try">Not sure? Tap an idea:</p>
        <div className="ideas-row">{IDEAS[kind === 'video' ? 'video' : 'image'].map(t => <button key={t} onClick={() => use(t)}>{t}</button>)}</div>
        {kind === 'video' && !hasKey && <div className="hint-box">Videos need a key from a video service. <button className="cta small" onClick={onKey}>Set it up</button></div>}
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
      <div className="media" style={{ aspectRatio: job.kind === 'audio' ? '16 / 9' : `${w} / ${h}` }} onClick={() => out && onOpen()}>
        {job.status === 'success' && src ? (
          job.kind === 'video' ? <video src={src} muted loop playsInline autoPlay preload="metadata" /> : job.kind === 'audio' ? <div className="audio-tile" onClick={e => e.stopPropagation()}><b>{job.modelName}</b><span>{job.prompt.slice(0, 90)}</span><audio src={src} controls preload="metadata" /></div> : <img src={src} alt={job.prompt} loading="lazy" />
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
          {job.status === 'success' && (job.provider === 'claude' ? <span className="tag dim">Made with Claude</span> : job.provider === 'google' ? <span className="tag dim">Billed by Google</span> : (cost > 0 || job.provider !== 'runware') && <span className={`tag ${cost > 0 ? 'cost' : 'free'}`}>{cost > 0 ? fmtCost(cost) : 'Free'}</span>)}
          <span className="spacer" />
          {out && src && job.kind === 'image' && <button className="ic" title="Animate this image" onClick={() => onAnimate(out.url)}><Play /> Animate</button>}
          {src && <a className="ic" href={src} target="_blank" rel="noreferrer" download={`clipeeze-${job.id.slice(0, 8)}`} title="Download"><Download /></a>}
          <button className="ic" title="Remove" onClick={onRemove}><Close /></button>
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

function Composer({ kind, plan, models, keys, onSubmit, handoff, clearHandoff, markup = null }: { kind: Kind; plan: Plan; models: Model[]; keys: Keys; onSubmit: (j: Job, m: Model, b: Record<string, unknown>) => void; handoff: string | null; clearHandoff: () => void; markup?: number | null }) {
  const defaultId = () => { const saved = localStorage.getItem(`clipeeze.model.${kind}.${plan}`); if (saved && models.some(m => m.id === saved)) return saved
    const pick = (p: string) => models.find(m => m.provider === p)?.id
    if (kind === 'video') return pick('runware') || models[0].id
    return ((keys.runware || markup != null) && pick('runware')) || (keys.cfToken && pick('cloudflare')) || pick('pollinations') || models[0].id }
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
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ prompt: string; aspect: string }>).detail
      setPrompt(d.prompt); setS(v => ({ ...v, aspect: d.aspect }))
      const t = document.querySelector<HTMLTextAreaElement>('.composer textarea'); t?.focus()
    }
    window.addEventListener('clipeeze:use', on); return () => window.removeEventListener('clipeeze:use', on)
  }, [])
  useEffect(() => { localStorage.setItem(`clipeeze.model.${kind}.${plan}`, model.id) }, [kind, plan, model.id])

  const modeKey: ModeKey = kind === 'image' ? (refs.length ? 'ref' : 'text') : start && end ? 'startEnd' : start ? 'start' : 'text'
  const mode = model.modes[modeKey] || model.modes.text!
  const supportsStart = kind === 'video' && !!model.modes.start
  const supportsEnd = kind === 'video' && !!model.modes.startEnd
  const supportsRefs = kind === 'image' && !!model.modes.ref
  const settings = useMemo(() => fixSettings(mode, s), [mode, s])
  const set = (k: keyof Settings, v: string | number) => setS(fixSettings(mode, { ...settings, [k]: v } as Settings, k))
  const useDraft = !!model.draft && draft
  const rawEst = estimate(model, settings, { audio: model.audio ? audio : undefined, draft: useDraft, count: kind === 'image' ? count : 1 })
  const est = rawEst && markup != null ? rawEst * markup : rawEst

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
          <textarea value={prompt} maxLength={model.promptMax} placeholder={kind === 'video' ? 'Type what you want to see. For example: waves on a sunny beach' : 'Type what you want to see. For example: a puppy playing in the snow'}
            onChange={e => setPrompt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) go() }} rows={2} />
          <div className="controls">
            <button className="model-pill" onClick={() => setPicker(true)}>
              <span className={`mdot ${model.provider === 'google' ? 'google' : model.provider !== 'runware' ? 'free' : ''}`} />{model.name}<span className="caret"><Chevron /></span>
            </button>
            {mode.aspects.length > 0 && <Menu label={<><AspectIcon a={settings.aspect!} />{settings.aspect}</>} options={mode.aspects} value={settings.aspect!} onPick={v => set('aspect', v)} render={v => <><AspectIcon a={v} />{v}</>} />}
            {mode.aspects.length === 0 && start && <span className="hint">Aspect follows your image</span>}
            {mode.tiers.length > 0 && <Menu label={settings.tier!} options={mode.tiers} value={settings.tier!} onPick={v => set('tier', v)} />}
            {mode.durations.length > 0 && <Menu label={`${settings.duration}s`} options={mode.durations.map(String)} value={String(settings.duration)} onPick={v => set('duration', Number(v))} render={v => `${v}s`} />}
            {model.audio && <button className={`toggle ${audio ? 'on' : ''}`} onClick={() => setAudio(a => !a)}>Audio {audio ? 'on' : 'off'}</button>}
            {model.draft && <button className={`toggle ${draft ? 'on' : ''}`} title="Low-cost preview render" onClick={() => setDraft(d => !d)}>Draft {draft ? 'on' : 'off'}</button>}
            {kind === 'image' && model.maxCount > 1 && <Menu label={`×${count}`} options={['1', '2', '3', '4'].slice(0, model.maxCount)} value={String(count)} onPick={v => setCount(Number(v))} render={v => `×${v}`} />}
            <span className="spacer" />
            <span className={`est ${est === 0 ? 'free' : ''}`} title="Price for this creation">{est === 0 ? 'Free' : est == null || markup != null ? '' : `Est. ${fmtCost(est)}`}</span>
            <button className="generate" onClick={go}>Create</button>
          </div>
          {err && <p className="err-line">{err}</p>}
        </div>
      </div>
      {picker && <ModelPicker models={models} current={model.id} onPick={id => { setModelId(id); setPicker(false) }} onClose={() => setPicker(false)} hidePrices={markup != null} />}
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
  if (img) return <div className="slot filled"><img src={img} alt={label} /><button onClick={onClear} title="Remove"><Close size={11} /></button><span>{label}</span></div>
  return (
    <button className="slot" disabled={disabled} title={disabled ? 'This model does not accept images here' : `Add ${label.toLowerCase()}`} onClick={() => input.current?.click()}
      onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); onFile(e.dataTransfer.files[0]) }}>
      <span className="plus"><Plus /></span><span>{label}</span>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => { onFile(e.target.files?.[0]); e.target.value = '' }} />
    </button>
  )
}

type Filter = 'all' | 'free' | 'budget' | 'premium' | 'google'
function ModelPicker({ models, current, onPick, onClose, hidePrices }: { models: Model[]; current: string; onPick: (id: string) => void; onClose: () => void; hidePrices?: boolean }) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<'featured' | 'price'>('featured')
  const kind = models[0]?.kind
  const budgetMax = kind === 'video' ? 0.04 : 0.01
  let shown = models.filter(m => `${m.name} ${m.maker} ${m.tagline}`.toLowerCase().includes(q.toLowerCase()))
  if (filter === 'free') shown = shown.filter(m => m.provider !== 'runware' && m.provider !== 'google')
  if (filter === 'google') shown = shown.filter(m => m.provider === 'google')
  if (filter === 'budget') shown = shown.filter(m => m.provider === 'runware' && m.from != null && m.from <= budgetMax)
  if (filter === 'premium') shown = shown.filter(m => m.provider === 'runware' && (m.from == null || m.from > budgetMax))
  const costOf = (m: Model) => m.provider === 'runware' ? (m.from ?? 99) : -1
  if (sort === 'price') shown = [...shown].sort((a, b) => costOf(a) - costOf(b))
  const allFree = models.every(m => m.provider !== 'runware' && m.provider !== 'google')
  const isGoogle = models.every(m => m.provider === 'google')
  const hasFree = models.some(m => m.provider !== 'runware' && m.provider !== 'google')
  const hasGoogle = models.some(m => m.provider === 'google')
  const filters: Filter[] = allFree || isGoogle ? [] : (['all', 'free', 'budget', 'premium', 'google'] as Filter[]).filter(f => (f !== 'free' || hasFree) && (f !== 'google' || hasGoogle))
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal picker" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><h3>Choose a model</h3><input autoFocus placeholder="Search models…" value={q} onChange={e => setQ(e.target.value)} /><button className="x" onClick={onClose} title="Close"><Close size={16} /></button></div>
        <div className="filters">
          {filters.map(f => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'free' ? 'Free' : f === 'budget' ? 'Budget' : f === 'google' ? 'Google AI Studio' : 'Premium'}</button>)}
          <span className="spacer" />
          {!allFree && !isGoogle && !hidePrices && <button className={sort === 'price' ? 'on' : ''} onClick={() => setSort(s => s === 'price' ? 'featured' : 'price')}>Lowest price first</button>}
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
                  {!(hidePrices && m.provider === 'runware') && <span className={`price ${m.provider !== 'runware' && m.provider !== 'google' ? 'free' : ''}`}>{priceTag(m)}</span>}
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
        <div className="modal-head"><h3>API keys</h3><button className="x" onClick={onClose} title="Close"><Close size={16} /></button></div>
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
            <li>Copy your <b>Account ID</b> (dashboard, Workers & Pages, right-hand side).</li>
            <li>Create an API token at <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">API Tokens</a>, choose Create Token and use the <b>Workers AI</b> template.</li>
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
            <li>Image and video models need <b>billing turned on</b> for that project (in AI Studio, under Billing). Google bills you directly.</li>
          </ol>
          <input className="keyinput" type="password" autoComplete="off" spellCheck={false} placeholder="Google AI Studio (Gemini) API key" value={k.google} onChange={e => setK({ ...k, google: e.target.value })} />
        </section>

        <section className="keysec">
          <h4>Anthropic (Claude) <span className="pill">Design: posters, motion graphics, video editing</span></h4>
          <ol className="steps">
            <li>Open <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">console.anthropic.com, API keys</a> and click <b>Create Key</b>.</li>
            <li>Add a little credit under Billing. A poster or animation usually costs a few cents.</li>
          </ol>
          <input className="keyinput" type="password" autoComplete="off" spellCheck={false} placeholder="Anthropic API key (sk-ant-…)" value={k.anthropic || ''} onChange={e => setK({ ...k, anthropic: e.target.value })} />
        </section>

        {!signedIn && <label className="check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember on this device</label>}
        {msg && <p className="err-line">{msg}</p>}
        <div className="privacy"><Lock /><span>{signedIn
          ? 'Your keys are saved encrypted to your Clipeazy account, so they follow you to any device you sign in on. They are only used to call the provider for your own requests. You pay providers directly — Clipeazy adds no fees.'
          : 'Keys stay in this browser. Clipeazy passes them to the provider for each request and never stores or logs them. Sign in with Google to keep them on every device. You pay providers directly — Clipeazy adds no fees.'}</span></div>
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
        {src && (job.kind === 'video' ? <video src={src} controls autoPlay loop playsInline /> : job.kind === 'audio' ? <div className="audio-tile big"><b>{job.modelName}</b><audio src={src} controls autoPlay /></div> : <img src={src} alt={job.prompt} />)}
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

const PACKS = [10, 50, 100]
const AUTO = [10, 25, 50, 100]
function CreditsModal({ offer, balance, payments, autoOn, autoAmount, plan, onChanged, onClose }: { offer: number; balance: number; payments: boolean; autoOn: boolean; autoAmount: number; plan: Membership | null; onChanged: () => void; onClose: () => void }) {
  const [amount, setAmount] = useState<number | 'custom'>(10)
  const [custom, setCustom] = useState('')
  const [auto, setAuto] = useState(autoAmount)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const member = !plan || !plan.required || plan.active
  const [view, setView] = useState<'credits' | 'plans'>(member ? 'credits' : 'plans')
  const monthly = plan?.credits || Math.floor((plan?.price ?? 19) * CREDITS_PER_USD)
  const dollars = amount === 'custom' ? Math.floor(Number(custom)) : amount
  const go = async (path: string, body: unknown, redirect = true) => {
    setErr(''); setBusy(true)
    try {
      const r = await api<{ url?: string }>(path, {}, { method: 'POST', body: JSON.stringify(body) })
      if (redirect && r.url) { location.href = r.url; return }
      onChanged(); setBusy(false)
    } catch (e) { setErr((e as Error).message); setBusy(false) }
  }
  const renew = plan?.until ? new Date(plan.until).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''
  return (
    view === 'plans' ? <PlansModal current={plan?.active ? plan?.id || null : null} offer={offer} payments={payments} member={!!plan?.active && !plan?.complimentary}
      onBack={member ? () => setView('credits') : undefined} onChanged={() => { onChanged(); setView('credits') }} onClose={onClose} /> :
    <div className="overlay" onClick={onClose}><div className="modal small-modal" onClick={e => e.stopPropagation()}>
      <div className="modal-head"><h3>Credits</h3><button className="x" onClick={onClose} title="Close"><Close size={16} /></button></div>
      {false ? null : <>
        <div className="balance-box"><span>You have</span><b>{fmtCredits(balance)} <small>credits</small></b></div>
        {plan?.active && <div className="member-line">
          <span><b>{plan.complimentary ? 'Free for life' : plan.name || 'Member'}</b>{plan.complimentary ? '' : ` · ${plan.cancelled ? `ends ${renew}` : `${fmtCredits(monthly)} credits again on ${renew}`}`}</span>
          {!plan.complimentary && <button className="link" onClick={() => setView('plans')}>Change plan</button>}
          {plan.complimentary ? null : plan.cancelled
            ? <button className="link" disabled={busy} onClick={() => go('/api/billing/plan/resume', {}, false)}>Keep membership</button>
            : <button className="link" disabled={busy} onClick={() => { if (confirm('Cancel your membership? You keep it until ' + renew + ' and your credits stay.')) go('/api/billing/plan/cancel', {}, false) }}>Cancel</button>}
        </div>}
        {offer > 0 && <div className="offer-note"><b>{offer}% off</b> is applied to everything you create right now.</div>}
        <p className="modal-sub">Add more credits</p>
        <div className="packs four">
          {PACKS.map(a => <button key={a} className={amount === a ? 'on' : ''} onClick={() => setAmount(a)}><b>${a}</b><span>{fmtCredits(a * CREDITS_PER_USD)}</span></button>)}
          <button className={amount === 'custom' ? 'on' : ''} onClick={() => setAmount('custom')}><b>Other</b><span>any amount</span></button>
        </div>
        {amount === 'custom' && <div className="custom-amount"><span>$</span><input autoFocus inputMode="numeric" placeholder="5 to 1000" value={custom} onChange={e => setCustom(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))} />{dollars >= 5 && <em>{fmtCredits(dollars * CREDITS_PER_USD)} credits</em>}</div>}
        {err && <p className="err-line">{err}</p>}
        <button className="cta wide" disabled={busy || !payments || !(dollars >= 5 && dollars <= 1000)} onClick={() => go('/api/billing/checkout', { amount: dollars })}>{!payments ? 'Payments coming soon' : busy ? 'Opening secure checkout…' : dollars >= 5 ? `Pay $${dollars}` : 'Choose an amount'}</button>
        <div className="auto-row">
          {autoOn ? <>
            <span>Auto top-up is on: we add ${autoAmount} when credits run low.</span>
            <div className="seg">{AUTO.map(a => <button key={a} className={auto === a ? 'on' : ''} onClick={() => { setAuto(a); go('/api/billing/autopay/amount', { amount: a }, false) }}>${a}</button>)}</div>
            <button className="link" disabled={busy} onClick={() => go('/api/billing/autopay/off', {}, false)}>Turn off</button>
          </> : <>
            <span>Never run out: add credits automatically when they run low.</span>
            <button className="link" disabled={busy || !payments || !(dollars >= 10)} onClick={() => go('/api/billing/autopay', { amount: AUTO.includes(dollars) ? dollars : 10 })}>Turn on with ${AUTO.includes(dollars) ? dollars : 10}</button>
          </>}
        </div>
      </>}
      <p className="fine">Secure card payment by Dodo Payments.</p>
    </div></div>
  )
}

function PlansModal({ current, offer, payments, member, onBack, onChanged, onClose }: { current: string | null; offer: number; payments: boolean; member: boolean; onBack?: () => void; onChanged: () => void; onClose: () => void }) {
  const [plans, setPlans] = useState<PlanInfo[] | null>(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => { fetch('/api/billing/plans').then(r => r.json()).then(r => setPlans(r.plans || [])).catch(() => setPlans([])) }, [])
  const choose = async (p: PlanInfo) => {
    if (member && !confirm(`Switch to ${p.name} for $${p.price_cents / 100} a month? It's charged now, ${fmtCredits(p.credits)} credits are added right away, and your monthly date restarts today.`)) return
    setErr(''); setBusy(p.id)
    try {
      const r = await api<{ url?: string; changed?: boolean }>('/api/billing/plan', {}, { method: 'POST', body: JSON.stringify({ plan: p.id }) })
      if (r.url) { location.href = r.url; return }
      setBusy(''); onChanged()
    } catch (e) {
      setBusy('')
      if ((e as ApiError).code === 'signin') { window.dispatchEvent(new Event('clipeeze:signin')); onClose(); return }
      setErr((e as Error).message)
    }
  }
  return (
    <div className="overlay" onClick={onClose}><div className="modal plans-modal" onClick={e => e.stopPropagation()}>
      <div className="modal-head">{onBack ? <button className="link" onClick={onBack}>Back</button> : <span />}<button className="x" onClick={onClose} title="Close"><Close size={16} /></button></div>
      <div className="plans-head">
        <h2>Choose your plan</h2>
        <p>Every plan includes all of Clipeazy: videos, images, posters, motion graphics, talking avatars, voiceovers and music. Credits renew every month, unused credits stay, and you can add more any time.</p>
        {offer > 0 && <div className="offer-note"><b>{offer}% off</b> everything you create right now.</div>}
      </div>
      {!plans ? <p className="muted center">Loading plans…</p> :
        <div className="plans-grid">{plans.map(p => (
          <div key={p.id} className={`plan-tier ${p.highlight ? 'hot' : ''} ${current === p.id ? 'mine' : ''}`}>
            {p.highlight && <span className="tier-badge">Most popular</span>}
            <h3>{p.name}</h3>
            <p className="tier-tag">{p.tagline}</p>
            <div className="tier-price"><b>${p.price_cents % 100 ? (p.price_cents / 100).toFixed(2) : p.price_cents / 100}</b><span>/month</span></div>
            <div className="tier-credits">{fmtCredits(p.credits)} credits a month</div>
            <ul>{p.features.map(f => <li key={f}>{f}</li>)}</ul>
            <button className={p.highlight ? 'cta wide' : 'ghost wide'} disabled={!!busy || !payments || current === p.id} onClick={() => choose(p)}>
              {current === p.id ? 'Your plan' : busy === p.id ? 'Opening secure checkout…' : !payments ? 'Coming soon' : member ? `Switch to ${p.name}` : `Start ${p.name}`}
            </button>
          </div>))}
        </div>}
      {err && <p className="err-line center">{err}</p>}
      <p className="fine center">Secure card payment by Dodo Payments. Billed monthly, cancel any time from your account. Prices in USD; local taxes may apply at checkout.</p>
    </div></div>
  )
}
