import { useEffect, useRef, useState } from 'react'
import type { GameState } from '../domain/types'
import { playerLabel } from '../engine/engine'
import { useLocal } from '../ui/gameNight'
import MorningReport from './MorningReport'

export function Notes({ id, label }: { id: string; label: string }) {
  const [note, save] = useLocal(id, '')
  return <label className="field">{label}<textarea rows={2} placeholder="Private to the moderator" value={note} onChange={event => save(event.target.value)} /></label>
}

type Clock = { seconds: number; started?: number; up: boolean }
function Timer({ id, initial }: { id: string; initial: number }) {
  const [clock, save] = useLocal<Clock>(id, { seconds: initial, up: initial === 0 })
  const [buzz, setBuzz] = useLocal('vibrate', false)
  const [now, tick] = useState(Date.now)
  const elapsed = clock.started ? Math.max(0, Math.floor((now - clock.started) / 1000)) : 0
  const seconds = Math.max(0, clock.seconds + (clock.up ? elapsed : -elapsed))
  const ended = !clock.up && !seconds
  const signalled = useRef(ended)
  useEffect(() => {
    if (ended && !signalled.current && buzz) navigator.vibrate?.([150, 80, 150])
    signalled.current = ended
    if (!clock.started || ended) return
    const timer = setInterval(() => tick(Date.now()), 500)
    return () => clearInterval(timer)
  }, [clock.started, ended, buzz])
  function adjust(delta: number) {
    const next = Math.max(0, seconds + delta)
    save({ up: clock.up, seconds: next, started: clock.started && !ended && (next || clock.up) ? Date.now() : undefined })
  }
  return <div className="discussion-clock">
    <output className={ended ? 'elapsed' : ''} aria-live="off">{[Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')}</output>
    {ended && <div role="status">Time’s up</div>}
    <div className="tool-row">
      <button className="secondary" onClick={() => adjust(-30)}>−30s</button>
      <button className="secondary" onClick={() => {
        tick(Date.now())
        save({ up: clock.up, seconds: ended ? initial || 60 : seconds, started: clock.started && !ended ? undefined : Date.now() })
      }}>{ended ? 'Restart' : clock.started ? 'Pause' : 'Start'}</button>
      <button className="secondary" onClick={() => adjust(30)}>+30s</button>
    </div>
    <button className="icon-button" onClick={() => save({ seconds: clock.up ? 0 : initial || 60, up: clock.up })}>Reset</button>
    <button className="icon-button" onClick={() => save({ seconds: clock.up ? initial || 60 : 0, up: !clock.up })}>{clock.up ? 'Count down' : 'Count up'}</button>
    {'vibrate' in navigator && <label><input type="checkbox" checked={buzz} onChange={() => setBuzz(!buzz)} /> Vibrate</label>}
  </div>
}

type Speaker = { id: string; by: string; spoken: boolean }
export default function Discussion({ state, sessionId, lookup }: { state: GameState; sessionId: string; lookup: (id: string) => void }) {
  const key = `${sessionId}:day:${state.cycle}`
  const [queue, save] = useLocal<Speaker[]>(key + ':speakers', [])
  const [by, setBy] = useState('')
  const [defence, setDefence] = useLocal(key + ':defence', '')
  const alive = state.players.filter(p => p.alive)
  return <>
    <Timer key={defence || key} id={key + ':timer:' + defence} initial={defence ? 60 : state.setup.discussionSeconds ?? 300} />
    {defence && <button className="secondary full" onClick={() => setDefence('')}>{playerLabel(state, defence)} · End defence</button>}
    {state.morningReport?.day === state.cycle && <details className="tool-panel">
      <summary>Morning announcements</summary>
      <MorningReport report={state.morningReport} recap />
    </details>}
    <details className="tool-panel"><summary>Speaking order & nominations · {queue.length}</summary>
      <p>In speaking order. This list does not restrict voting.</p>
      <label className="field">Nominated by<select value={by} onChange={event => setBy(event.target.value)}>
        <option value="">Optional</option>{alive.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label className="field">Add speaker<select value="" onChange={event => {
        save([...queue, { id: event.target.value, by, spoken: false }]); setBy('')
      }}><option value="" disabled>Choose a player…</option>{alive.filter(p => !queue.some(q => q.id === p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {queue.map(entry => <div key={entry.id} className="speaker">
        <button className="name-link" onClick={() => lookup(entry.id)}><strong>{playerLabel(state, entry.id)}</strong></button>{entry.by && <small> · nominated by {playerLabel(state, entry.by)}</small>}
        <div className="tool-row"><label><input type="checkbox" checked={entry.spoken} onChange={() => save(queue.map(q => q === entry ? { ...q, spoken: !q.spoken } : q))} /> Spoken</label>
          <button className="icon-button" onClick={() => setDefence(entry.id)}>Defence</button>
          <button className="icon-button" onClick={() => { save(queue.filter(q => q !== entry)); if (entry.id === defence) setDefence('') }}>Remove</button>
        </div>
      </div>)}
    </details>
    <details className="tool-panel"><summary>Private notes</summary><Notes id={key + ':notes'} label={`Day ${state.cycle}`} /><Notes id={sessionId + ':game'} label="Whole game" /></details>
  </>
}
