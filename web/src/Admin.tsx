import { useCallback, useEffect, useState } from 'react'
import { api, fmtCredits, fmtUSD, toCredits } from './lib'

type Settings = { default_markup: number; fee_pct: number; fee_fixed_cents: number; dodo_product_id: string | null; offer_pct: number; offer_label: string | null; offer_ends: string | null; plan_price_cents: number; plan_bonus_pct: number; plan_required: boolean }
type U = { member?: boolean; user_id: string; email: string; markup: number | null; balance: number; created_at: string; spent: number; cost: number; topped_up: number }
type L = { id: number; email: string; kind: string; amount: number; cost: number | null; markup: number | null; note: string | null; created_at: string }
type Overview = { settings: Settings; users: U[]; recent: L[]; members?: number }

const STEPS = Array.from({ length: 21 }, (_, i) => i * 5)

export default function Admin() {
  const [data, setData] = useState<Overview | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const [offer, setOffer] = useState({ pct: 0, label: '', ends: '' })
  const [plan, setPlan] = useState({ price: 20, bonus: 0, required: true })
  const [form, setForm] = useState({ defaultMarkup: 20, feePct: 8, feeFixedCents: 0 })

  const load = useCallback(async () => {
    try {
      const d = await api<Overview>('/api/billing/admin', {})
      setData(d)
      setForm({ defaultMarkup: d.settings.default_markup, feePct: Number(d.settings.fee_pct), feeFixedCents: d.settings.fee_fixed_cents })
      setPlan({ price: (d.settings.plan_price_cents || 2000) / 100, bonus: d.settings.plan_bonus_pct || 0, required: d.settings.plan_required !== false })
      setOffer({ pct: d.settings.offer_pct || 0, label: d.settings.offer_label || '', ends: d.settings.offer_ends ? d.settings.offer_ends.slice(0, 10) : '' })
    } catch (e) { setErr((e as Error).message) }
  }, [])
  useEffect(() => { load() }, [load])

  const flash = (t: string) => { setMsg(t); setTimeout(() => setMsg(''), 2500) }
  const post = async (path: string, body: unknown, ok: string) => {
    try { await api(path, {}, { method: 'POST', body: JSON.stringify(body) }); flash(ok); load() }
    catch (e) { setErr((e as Error).message) }
  }

  if (err && !data) return <div className="admin"><div className="glass admin-card"><h2>Admin</h2><p className="err-line">{err}</p></div></div>
  if (!data) return <div className="admin"><div className="glass admin-card"><p>Loading…</p></div></div>

  const totals = data.users.reduce((a, u) => ({ revenue: a.revenue + u.spent, cost: a.cost + u.cost, credit: a.credit + u.balance, paid: a.paid + u.topped_up }), { revenue: 0, cost: 0, credit: 0, paid: 0 })
  const users = data.users.filter(u => !q || (u.email || '').toLowerCase().includes(q.toLowerCase()))
  // Example: what a $1.00 provider cost becomes for the user
  
  return (
    <div className="admin">
      <div className="admin-head">
        <h2>Admin</h2>
        {msg && <span className="saved-pill">{msg}</span>}
      </div>

      <div className="stat-row">
        <div className="glass stat"><span>Sales (credit used)</span><b>{fmtUSD(totals.revenue)}</b></div>
        <div className="glass stat"><span>Provider cost</span><b>{fmtUSD(totals.cost)}</b></div>
        <div className="glass stat"><span>Profit before payment fees</span><b className="profit">{fmtUSD(totals.revenue - totals.cost)}</b></div>
        <div className="glass stat"><span>Unused credits</span><b>{fmtCredits(toCredits(totals.credit))}</b></div>
      </div>

      <div className="glass admin-card">
        <h3>Pricing</h3>
        <p className="muted">Users buy credits ($1 = 1,000 credits). Each creation costs the AI provider's price, plus your markup, plus a payment-fee cover so the markup stays profit after Dodo's fees.</p>
        <div className="form-grid">
          <label>Default markup for new users
            <select value={form.defaultMarkup} onChange={e => setForm({ ...form, defaultMarkup: Number(e.target.value) })}>
              {STEPS.map(s => <option key={s} value={s}>{s}%</option>)}
            </select>
            <small>A $1.00 provider cost becomes {fmtCredits(Math.ceil(1_000 * (1 + form.defaultMarkup / 100) * (1 + form.feePct / 100)))} credits</small>
          </label>
          <label>Payment fee cover (%)
            <input type="number" step="0.5" min={0} max={30} value={form.feePct} onChange={e => setForm({ ...form, feePct: Number(e.target.value) })} />
            <small>Set this to Dodo's total fee on a typical top-up (about 8% on $10)</small>
          </label>
        </div>
        <button className="cta" onClick={() => post('/api/billing/admin/settings', form, 'Pricing saved')}>Save pricing</button>
      </div>

      <PlansEditor members={data.members ?? 0} markupFactor={(1 + form.defaultMarkup / 100) * (1 + form.feePct / 100)} required={plan.required}
        onRequired={v => { setPlan({ ...plan, required: v }); post('/api/billing/admin/plan', { ...plan, required: v }, 'Saved') }} />

      <div className="glass admin-card">
        <h3>Offer</h3>
        <p className="muted">A real discount on every creation, shown to all visitors as a banner. It lowers what users pay; your provider cost stays the same.</p>
        <div className="form-grid">
          <label>Discount
            <select value={offer.pct} onChange={e => setOffer({ ...offer, pct: Number(e.target.value) })}>
              {Array.from({ length: 19 }, (_, i) => i * 5).map(p => <option key={p} value={p}>{p === 0 ? 'No offer' : `${p}% off`}</option>)}
            </select>
            {offer.pct > 0 && <small className={(1 + form.defaultMarkup / 100) * (1 + form.feePct / 100) * (1 - offer.pct / 100) < 1 ? 'warn' : ''}>
              {(1 + form.defaultMarkup / 100) * (1 + form.feePct / 100) * (1 - offer.pct / 100) < 1
                ? `Below cost: you lose about ${Math.round((1 - (1 + form.defaultMarkup / 100) * (1 + form.feePct / 100) * (1 - offer.pct / 100)) * 100)}% on every creation`
                : `You still earn about ${Math.round(((1 + form.defaultMarkup / 100) * (1 + form.feePct / 100) * (1 - offer.pct / 100) - 1) * 100)}% over cost (default markup)`}
            </small>}
          </label>
          <label>Banner title
            <input placeholder="Launch offer" value={offer.label} maxLength={80} onChange={e => setOffer({ ...offer, label: e.target.value })} />
          </label>
          <label>Ends on (optional)
            <input type="date" value={offer.ends} onChange={e => setOffer({ ...offer, ends: e.target.value })} />
          </label>
        </div>
        <button className="cta" onClick={() => post('/api/billing/admin/offer', { pct: offer.pct, label: offer.label, ends: offer.ends ? `${offer.ends}T23:59:59` : null }, offer.pct ? 'Offer is live' : 'Offer turned off')}>{offer.pct ? 'Save offer' : 'Save (no offer)'}</button>
      </div>

      <div className="glass admin-card">
        <div className="card-head-row"><h3>Users ({data.users.length})</h3><input className="search" placeholder="Search by email" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>User</th><th>Markup</th><th>Balance</th><th>Paid in</th><th>Used</th><th>Profit</th><th></th></tr></thead>
            <tbody>
              {users.map(u => (
                <tr key={u.user_id}>
                  <td><b>{u.email}</b><small>Joined {new Date(u.created_at).toLocaleDateString()}</small></td>
                  <td>
                    <select value={u.markup == null ? 'default' : u.markup} onChange={e => post('/api/billing/admin/markup', { uid: u.user_id, markup: e.target.value === 'default' ? null : Number(e.target.value) }, 'Markup updated')}>
                      <option value="default">Default ({data.settings.default_markup}%)</option>
                      {STEPS.map(s => <option key={s} value={s}>{s}%</option>)}
                    </select>
                  </td>
                  <td>{fmtCredits(toCredits(u.balance))}<small>{fmtUSD(u.balance)}</small></td>
                  <td>{fmtUSD(u.topped_up)}</td>
                  <td>{fmtUSD(u.spent)}</td>
                  <td className="profit">{fmtUSD(u.spent - u.cost)}</td>
                  <td><button className="ghost small" onClick={() => {
                    const v = prompt(`Add or remove credits for ${u.email}. Use a minus sign to remove, e.g. -5000 (1,000 credits = $1)`)
                    const n = Number(String(v).replace(/,/g, '')); if (!v || !Number.isFinite(n) || n === 0) return
                    post('/api/billing/admin/adjust', { uid: u.user_id, usd: n / 1_000, note: 'manual' }, 'Balance updated')
                  }}>Adjust credits</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="glass admin-card">
        <h3>Recent activity</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>When</th><th>User</th><th>Type</th><th>Amount</th><th>Cost</th><th>Note</th></tr></thead>
            <tbody>
              {data.recent.map(l => (
                <tr key={l.id}>
                  <td>{new Date(l.created_at).toLocaleString()}</td>
                  <td>{l.email}</td>
                  <td><span className={`kind k-${l.kind}`}>{l.kind}</span></td>
                  <td className={l.amount >= 0 ? 'pos' : 'neg'}>{l.amount >= 0 ? '+' : '-'}{fmtCredits(toCredits(Math.abs(l.amount)))}<small>{fmtUSD(Math.abs(l.amount))}</small></td>
                  <td>{l.cost != null ? fmtUSD(l.cost) : ''}{l.markup != null ? ` (+${l.markup}%)` : ''}</td>
                  <td className="note-cell">{l.note}</td>
                </tr>
              ))}
              {!data.recent.length && <tr><td colSpan={6} className="muted">No activity yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

type AdminPlan = { id: string; name: string; tagline: string; price_cents: number; credits: number; voices: number; features: string[]; highlight: boolean; sort: number; active: boolean; members: number }
function PlansEditor({ members, markupFactor, required, onRequired }: { members: number; markupFactor: number; required: boolean; onRequired: (v: boolean) => void }) {
  const [plans, setPlans] = useState<AdminPlan[]>([])
  const [msg, setMsg] = useState('')
  const load = useCallback(() => { api<{ plans: AdminPlan[] }>('/api/billing/admin/plans', {}).then(r => setPlans(r.plans || [])).catch(e => setMsg((e as Error).message)) }, [])
  useEffect(() => { load() }, [load])
  const set = (i: number, patch: Partial<AdminPlan>) => setPlans(ps => ps.map((p, j) => j === i ? { ...p, ...patch } : p))
  const save = async (p: AdminPlan) => {
    try {
      await api('/api/billing/admin/plans', {}, { method: 'POST', body: JSON.stringify({ ...p, price: p.price_cents / 100 }) })
      setMsg(`${p.name} saved`); setTimeout(() => setMsg(''), 2500); load()
    } catch (e) { setMsg((e as Error).message) }
  }
  return (
    <div className="glass admin-card">
      <div className="card-head-row"><h3>Plans</h3>{msg && <span className="saved-pill">{msg}</span>}</div>
      <p className="muted">Monthly plans people subscribe to through Dodo. Each payment adds the plan's credits ($1 = 1,000 credits at your normal markup). Changing a price creates a new Dodo price for new subscribers. {members} active members.</p>
      <div className="plans-admin">
        {plans.map((p, i) => {
          const value = p.credits / 1000, price = p.price_cents / 100
          const margin = Math.round((markupFactor * price / value - 1) * 100)
          return (
            <div key={p.id} className="plan-admin-row">
              <label>Name<input value={p.name} onChange={e => set(i, { name: e.target.value })} /></label>
              <label>Price / month ($)<input type="number" min={1} value={price} onChange={e => set(i, { price_cents: Math.round(Number(e.target.value) * 100) })} /></label>
              <label>Credits / month<input type="number" min={1000} step={1000} value={p.credits} onChange={e => set(i, { credits: Number(e.target.value) })} /></label>
              <label>Saved voices<input type="number" min={0} value={p.voices} onChange={e => set(i, { voices: Number(e.target.value) })} /></label>
              <label className="wide-col">Features (one per line)<textarea rows={3} value={p.features.join('\n')} onChange={e => set(i, { features: e.target.value.split('\n') })} /></label>
              <div className="plan-admin-meta">
                <small className={margin < 0 ? 'warn' : ''}>{margin < 0 ? `Below cost by about ${-margin}%` : `About ${margin}% profit over provider cost`} · {p.members} members</small>
                <label className="check"><input type="checkbox" checked={p.highlight} onChange={e => set(i, { highlight: e.target.checked })} /> Most popular</label>
                <label className="check"><input type="checkbox" checked={p.active} onChange={e => set(i, { active: e.target.checked })} /> Shown</label>
                <button className="cta small" onClick={() => save({ ...p, features: p.features.filter(Boolean) })}>Save</button>
              </div>
            </div>)
        })}
      </div>
      <label className="check"><input type="checkbox" checked={required} onChange={e => onRequired(e.target.checked)} /> A plan is needed before buying extra credits</label>
    </div>
  )
}
