import { templateSetup, useLocal, type Template } from '../ui/gameNight'
import { ArrowRight, BookOpen, Clock3, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { GameSession, GameSetup } from '../domain/types'
import { listGames, loadSession, type SessionSummary } from '../storage/db'
import type { UpdateState } from '../pwa/updates'

export default function HomeScreen({ onNew, onResume, onDelete, onLibrary, update, onUpdate }: { onNew: (setup?: GameSetup, step?: number) => void; onResume: (session: GameSession) => void; onDelete: (session: SessionSummary) => Promise<void>; onLibrary: () => void; update: UpdateState; onUpdate: () => void }) {
  const [templates, save] = useLocal<Template[]>('templates', [])
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  useEffect(() => { listGames().then(setSessions) }, [])
  const active = sessions.find((session) => !session.gameOver)
  async function open(id: string) {
    try {
      const session = await loadSession(id)
      if (!session) throw new Error()
      onResume(session)
    } catch { setDeleteError('Could not open this saved game.') }
  }
  async function discardActive() {
    if (!active || !window.confirm('Delete this in-progress game? Its history cannot be recovered.')) return
    setDeleting(true); setDeleteError('')
    try {
      await onDelete(active)
      setSessions((current) => current.filter((session) => session.id !== active.id))
    } catch {
      setDeleteError('The game could not be deleted. Please try again.')
    } finally { setDeleting(false) }
  }
  return <div className="home-screen">
    <section className="home-panel">
      <div className="village" aria-hidden="true" />
      <h1>Wherewolf <span>moderator</span></h1>
      <div className="home-actions">
        {active && <button className="primary home-action" disabled={update.applying || deleting} onClick={() => open(active.id)}><Clock3 /><span>Resume game</span><small>{active.dealt !== undefined ? `Dealing roles · ${active.dealt} / ${active.seats} ready` : `${active.pipeline === 'setup' ? 'Night 0' : 'Round ' + active.cycle} · ${active.alive} alive`}</small><ArrowRight aria-hidden="true" /></button>}
        <button className={active ? 'secondary home-action' : 'primary home-action'} disabled={update.applying} onClick={() => onNew()}><Plus /><span>New game</span><ArrowRight aria-hidden="true" /></button>
        <button className="secondary home-action" disabled={update.applying} onClick={onLibrary}><BookOpen /><span>Roles and rules</span><ArrowRight aria-hidden="true" /></button>
      </div>
      {templates.length > 0 && <details className="tool-panel"><summary>Saved setups · {templates.length}</summary>
        {templates.map(item => <div key={item.id} className="saved-row">
          <button onClick={() => onNew(templateSetup(item.setup), 1)}>{item.name}<small>{item.setup.exactDeck.length} seats</small></button>
          <button aria-label={`Delete ${item.name}`} onClick={() => { if (window.confirm('Delete this template?')) save(templates.filter(t => t !== item)) }}><Trash2 /></button>
        </div>)}
      </details>}
      {sessions.some(item => item !== active) && <details className="tool-panel"><summary>Previous games</summary>
        {sessions.filter(item => item !== active).map(item => <div key={item.id} className="saved-row">
          <button onClick={() => open(item.id)}>{new Date(item.createdAt).toLocaleString()}<small>{item.gameOver ? 'Finished' : 'Paused'} · {item.seats} players</small></button>
          <button aria-label="Delete saved game" onClick={async () => {
            if (!window.confirm('Permanently delete this game and its history?')) return
            await onDelete(item)
            setSessions(list => list.filter(entry => entry !== item))
          }}><Trash2 /></button>
        </div>)}
      </details>}
      {active && <button className="icon-button discard-game" disabled={update.applying || deleting} onClick={discardActive}><Trash2 /><span>{deleting ? 'Deleting game…' : 'Delete in-progress game'}</span></button>}
      {deleteError && <div className="error-banner" role="alert">{deleteError}</div>}
      {update.available && <section className="app-update" aria-label="App update">
        <div role="status"><strong>Update available</strong><p>Reload to use the latest version. Your saved games will stay on this device.</p></div>
        <button className="secondary" disabled={update.applying} onClick={onUpdate}>{update.applying ? 'Updating…' : 'Update now'}</button>
        {update.error && <p role="alert">{update.error}</p>}
      </section>}
    </section>
  </div>
}
