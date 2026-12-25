// Saved projects: a searchable list with open, rename, duplicate and delete, used on the home page and in the projects panel.
import { useState } from 'react'
import type { ProjectMeta } from './store'

const when = (t: number) => {
  const d = Date.now() - t
  if (d < 60_000) return 'just now'
  if (d < 3_600_000) return `${Math.round(d / 60_000)} min ago`
  if (d < 86_400_000) return `${Math.round(d / 3_600_000)} h ago`
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

export function ProjectGrid({ projects, current, onOpen, onRename, onCopy, onDelete }: {
  projects: ProjectMeta[]; current?: string
  onOpen: (id: string) => void; onRename: (id: string, name: string) => void; onCopy: (id: string) => void; onDelete: (id: string) => void
}) {
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const list = q.trim() ? projects.filter(p => p.name.toLowerCase().includes(q.trim().toLowerCase())) : projects
  const done = (id: string) => { if (draft.trim()) onRename(id, draft); setEditing(null) }
  return (
    <>
      {projects.length > 4 && <input className="search" value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${projects.length} projects…`} aria-label="Search projects" />}
      <div className="grid">
        {list.map(p => (
          <div key={p.id} className={p.id === current ? 'card current' : 'card'} onClick={() => editing !== p.id && onOpen(p.id)}>
            <div className="thumb">{p.thumb ? <img src={p.thumb} alt="" /> : <span>No preview yet</span>}</div>
            <div className="meta">
              {editing === p.id
                ? <input autoFocus className="rename" value={draft} maxLength={60} onClick={e => e.stopPropagation()} onChange={e => setDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') done(p.id); if (e.key === 'Escape') setEditing(null) }} onBlur={() => done(p.id)} aria-label="Project name" />
                : <b title={p.name}>{p.name}</b>}
              <span>{p.id === current ? 'Open now · ' : ''}{p.rooms} rooms · saved {when(p.updatedAt)}</span>
            </div>
            <div className="acts" onClick={e => e.stopPropagation()}>
              <button title="Rename" aria-label="Rename" onClick={() => { setDraft(p.name); setEditing(p.id) }}>✎</button>
              <button title="Make a copy" aria-label="Make a copy" onClick={() => onCopy(p.id)}>⧉</button>
              <button title="Delete project" aria-label="Delete project" onClick={() => onDelete(p.id)}>×</button>
            </div>
          </div>
        ))}
        {!list.length && <p className="fine">No project called “{q}”.</p>}
      </div>
    </>
  )
}

export function ProjectsPanel({ onClose, onNew, ...grid }: Parameters<typeof ProjectGrid>[0] & { onClose: () => void; onNew: () => void }) {
  return (
    <div className="modal" onClick={onClose}>
      <div className="sheet wide projects-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-label="My projects">
        <div className="row"><h2>My projects</h2><div className="grow" /><button className="primary sm" onClick={onNew}>+ New project</button><button className="ghost sm" onClick={onClose}>Close</button></div>
        {grid.projects.length ? <ProjectGrid {...grid} /> : <p className="fine">No saved projects yet. Start one from a sketch, a photo or a description.</p>}
      </div>
    </div>
  )
}

/** Save dialog: name the project, save it, or save a copy under a new name. */
export function SaveDialog({ name, signedIn, onSave, onCopy, onClose }: { name: string; signedIn: boolean; onSave: (name: string) => void; onCopy: (name: string) => void; onClose: () => void }) {
  const [n, setN] = useState(name)
  return (
    <div className="modal" onClick={onClose}>
      <form className="sheet save-sheet" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); onSave(n) }} role="dialog" aria-label="Save project">
        <h2>Save project</h2>
        <label className="fine" htmlFor="pname">Project name</label>
        <input id="pname" autoFocus value={n} maxLength={60} onChange={e => setN(e.target.value)} onFocus={e => e.target.select()} />
        <p className="fine">{signedIn ? 'Saved to your account: open it from My projects on any device.' : 'Saved in this browser. Sign in to keep your projects in your account on every device.'} Changes keep saving automatically as you work.</p>
        <div className="row"><button type="submit" className="primary" disabled={!n.trim()}>Save</button><button type="button" className="ghost" disabled={!n.trim()} onClick={() => onCopy(n.trim() === name.trim() ? `${n.trim()} (copy)` : n)}>Save as a copy</button><div className="grow" /><button type="button" className="link" onClick={onClose}>Cancel</button></div>
      </form>
    </div>
  )
}
