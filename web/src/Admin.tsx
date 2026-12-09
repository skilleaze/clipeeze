import { useCallback, useEffect, useState } from 'react'
import { api, fmtUSD } from './lib'

type Settings = { default_markup: number; fee_pct: number; fee_fixed_cents: number; dodo_product_id: string | null }
type U = { user_id: string; email: string; markup: number | null; balance: number; created_at: string; spent: number; cost: number; topped_up: number }
type L = { id: number; email: string; kind: string; amount: number; cost: number | null; markup: number | null; note: string | null; created_at: string }
type Overview = { settings: Settings; users: U[]; recent: L[] }

const STEPS = Array.from({ length: 21 }, (_, i) => i * 5)

export default function Admin() {
  const [data, setData] = useState<Overview | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const [form, setForm] = useState({ defaultMarkup: 20, feePct: 4, feeFixedCents: 40 })

  const load = useCallback(async () => {
    try {
      const d = await api<Overview>('/api/billing/admin', {})
      setData(d)
      setForm({ defaultMarkup: d.settings.default_markup, feePct: Number(d.settings.fee_pct), feeFixedCents: d.settings.fee_fixed_cents })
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
  const example = (m: number) => fmtUSD(1_000_000 * (1 + m / 100))

  return (
    <div className="admin">
      <div className="admin-head">
        <h2>Admin</h2>
        {msg && <span className="saved-pill">{msg}</span>}
      </div>

      <div className="stat-row">
        <div className="glass stat"><span>Sales (credit used)</span><b>{fmtUSD(totals.revenue)}</b></div>
        <div className="glass stat"><span>Provider cost</span><b>{fmtUSD(totals.cost)}</b></div>
        <div className="glass stat"><span>Your profit</span><b className="profit">{fmtUSD(totals.revenue - totals.cost)}</b></div>
        <div className="glass stat"><span>Unused credit</span><b>{fmtUSD(totals.credit)}</b></div>
      </div>

      <div className="glass admin-card">
        <h3>Pricing</h3>
        <p className="muted">Users pay the AI provider's cost plus your markup. Payment fees are taken off each top-up first, so the markup is profit after fees.</p>
        <div className="form-grid">
          <label>Default markup for new users
            <select value={form.defaultMarkup} onChange={e => setForm({ ...form, defaultMarkup: Number(e.target.value) })}>
              {STEPS.map(s => <option key={s} value={s}>{s}%</option>)}
            </select>
            <small>A $1.00 cost is charged {example(form.defaultMarkup)}</small>
          </label>
          <label>Payment fee (%)
            <input type="number" step="0.1" min={0} max={30} value={form.feePct} onChange={e => setForm({ ...form, feePct: Number(e.target.value) })} />
            <small>Dodo's percentage fee</small>
          </label>
          <label>Payment fee (fixed, cents)
            <input type="number" min={0} max={500} value={form.feeFixedCents} onChange={e => setForm({ ...form, feeFixedCents: Number(e.target.value) })} />
            <small>A $10 top-up gives {fmtUSD(Math.max(0, (1000 * (1 - form.feePct / 100) - form.feeFixedCents) * 10_000))} credit</small>
          </label>
        </div>
        <button className="cta" onClick={() => post('/api/billing/admin/settings', form, 'Pricing saved')}>Save pricing</button>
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
                  <td>{fmtUSD(u.balance)}</td>
                  <td>{fmtUSD(u.topped_up)}</td>
                  <td>{fmtUSD(u.spent)}</td>
                  <td className="profit">{fmtUSD(u.spent - u.cost)}</td>
                  <td><button className="ghost small" onClick={() => {
                    const v = prompt(`Add or remove credit for ${u.email} (USD). Use a minus sign to remove, e.g. -5`)
                    const n = Number(v); if (!v || !Number.isFinite(n) || n === 0) return
                    post('/api/billing/admin/adjust', { uid: u.user_id, usd: n, note: 'manual' }, 'Balance updated')
                  }}>Adjust credit</button></td>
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
                  <td className={l.amount >= 0 ? 'pos' : 'neg'}>{l.amount >= 0 ? '+' : '-'}{fmtUSD(Math.abs(l.amount))}</td>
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
