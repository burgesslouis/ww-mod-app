import { Moon, Sun, Sunrise } from 'lucide-react'
import { gameStory } from '../ui/story'
import { useMemo, useState } from 'react'
import type { GameSession, GameState } from '../domain/types'
import { availableCommand, currentState, factionName, factionOf, playerLabel } from '../engine/engine'
import { gameSummary, phaseName } from '../ui/gameNight'
import { SaveTemplate } from './SavedSetup'

export function stepName(session: GameSession, index: number) {
  const command = session.snapshots[index]?.command
  if (!command || !index) return 'Game started'
  const before = session.snapshots[index - 1].state
  if (command.type === 'override') return 'Correction · ' + command.reason
  if (command.type === 'vote') return session.snapshots[index].state.votes?.kind === 'ballot' ? 'Ballot vote' : 'First vote'
  const action = availableCommand(before)
  if (command.type === 'advance') return action.title
  const targets = command.targets.map(id => playerLabel(before, id))
  return [action.title, targets.join(', ')].filter(Boolean).join(' → ')
}

function voteLines(state: GameState) {
  const votes = state.votes
  if (!votes) return []
  return votes.candidates.map(id => {
    const { raw, effective, adjustments } = votes
    const count = raw[id] === effective[id] ? raw[id] : `${raw[id]} → ${effective[id]}`
    return [playerLabel(state, id) + ' · ' + count, ...adjustments?.[id] ?? []].join(' · ')
  })
}

// Derive a timeline from the active branch only. Moderator notes and raw traces
// never enter the public recap. Keep the previous cursor for every restore point.
function timeline(session: GameSession, start = 0) {
  return session.snapshots.slice(start + 1, session.cursor + 1).flatMap(({ state, command }, index) => {
    const cursor = start + index
    if (!command) return []
    const before = session.snapshots[cursor].state
    const events = state.events.slice(before.events.length)
    const changes: string[] = []
    const categories = new Set<string>()
    const people = new Set<string>()
    for (const event of events) {
      if (event.actorId) people.add(event.actorId)
      if (event.targetId && event.type !== 'vote.beforeTally') people.add(event.targetId)
      if (event.type !== 'vote.afterTally') event.targets?.forEach(id => people.add(id))
      if (event.type === 'death.resolved') categories.add('Deaths')
      if (event.type === 'attack.prevented' || event.type === 'attack.redirected') categories.add('Protection')
      if (event.type === 'death.resolved' && events.some(e => e.type === 'burn.resolved' && e.targetId === event.targetId)) continue
      if (['death.resolved','attack.prevented','attack.redirected','burn.resolved','ballot.qualified'].includes(event.type)
        || (event.type === 'victory.check' && event.visibility === 'public')) changes.push(event.message)
    }
    if (command.type === 'override') {
      categories.add('Corrections')
      if ('playerId' in command.operation) people.add(command.operation.playerId)
    }
    if (command.type === 'vote') {
      Object.entries(command.totals).forEach(([id, amount]) => { if (amount > 0) people.add(id) })
      categories.add('Voting')
      changes.unshift(...voteLines(state))
      if (state.votes?.kind === 'nomination' && state.ballot.length) changes.push('Ballot · ' + state.ballot.map(id => playerLabel(state, id)).join(', '))
    }
    if (command.type === 'choose') {
      people.add(command.actorId)
      command.targets.forEach(id => people.add(id))
      const action = availableCommand(before)
      if (action.type === 'choose') {
        for (const info of action.information ?? []) changes.push(`${info.label} · ${info.value}`)
        if (action.participantLabel) changes.push((action.participantIds ?? []).map(id => playerLabel(before, id)).join(', '))
      }
      for (const item of state.pendingAnnouncements) {
        if (item.category !== 'Private result' || before.pendingAnnouncements.some(old => old.message === item.message)) continue
        categories.add('Investigations')
        changes.push(item.message)
      }
    }
    for (const p of state.players) {
      const old = before.players.find(other => other.id === p.id)
      if (!old) continue
      for (const status of p.statuses) {
        if (!old.statuses.some(s => s.id === status.id && s.appliedCycle === status.appliedCycle)) {
          changes.push(`${p.name} · ${status.name}${status.sourcePlayerId ? ' from ' + playerLabel(state, status.sourcePlayerId) : ''}`)
        }
      }
      if (old.roleId !== p.roleId || factionOf(before, old) !== factionOf(state, p)) {
        const role = (s: GameState, player: typeof p) => playerLabel(s, player.roleId) + ' · ' + factionName(s, factionOf(s, player))
        changes.push(`${p.name} changed from ${role(before, old)} to ${role(state, p)}`)
        categories.add('Changes')
        people.add(p.id)
      }
      if (!old.alive && p.alive) changes.push(p.name + ' returned to life.')
    }
    const title = stepName(session, cursor + 1)
    return [{ title, cursor, period: phaseName(before), changes, people, categories }]
  })
}

export function Explanation({ session }: { session: GameSession }) {
  const [entry] = useMemo(() => timeline(session, Math.max(0, session.cursor - 1)), [session])
  if (!entry?.changes.length) return null
  return <details className="tool-panel" key={session.cursor}><summary>Why? · Last action</summary>
    <strong>{entry.title}</strong>
    {entry.changes.map((line, i) => <p key={i}>{line}</p>)}
  </details>
}

export function History({ session, restore }: { session: GameSession; restore: (index: number) => void }) {
  const [filter, setFilter] = useState('')
  const [person, setPerson] = useState('')
  const state = currentState(session)
  const entries = useMemo(() => timeline(session), [session])
  const filtered = entries.filter(item => (!person || item.people.has(person)) && (!filter || item.categories.has(filter)))
  const ordered = filtered.reverse()
  function rewind(index: number) {
    const actions = session.cursor - index
    if (window.confirm(`Return to ${phaseName(session.snapshots[index].state)}, before “${stepName(session, index + 1)}”? This reverses ${actions} step(s). Players may already know private answers. Redo remains available until your next action. Notes and timers stay as they are.`)) restore(index)
  }
  return <>
    <div className="tool-row field">
      <select aria-label="Filter history" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">All activity</option>{['Voting','Investigations','Deaths','Protection','Changes','Corrections'].map(f => <option key={f}>{f}</option>)}
      </select>
      <select aria-label="Player history" value={person} onChange={e => setPerson(e.target.value)}>
        <option value="">Everyone</option>{state.players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </div>
    {entries.length > 0 && <details className="tool-panel"><summary>Restore a checkpoint</summary>
      {entries.filter((item, index) => item.period !== entries[index - 1]?.period || item.categories.has('Voting')).reverse().map(item =>
        <button className="icon-button full" key={item.cursor} onClick={() => rewind(item.cursor)}>{item.period} · Before {item.title}</button>)}
    </details>}
    <div className="trace-list">
      {!ordered.length && <article><strong>{session.cursor ? 'No matching actions' : 'Game started'}</strong></article>}
      {ordered.map((item, i) => <article key={item.cursor}>
        {ordered[i - 1]?.period !== item.period && <span>{item.period}</span>}
        <strong>{item.title}</strong>
        {item.changes.map((line, j) => <p key={j}>{line}</p>)}
        <button className="icon-button" onClick={() => rewind(item.cursor)}>Restore before this step</button>
      </article>)}
    </div>
    <details className="tool-panel"><summary>Technical details</summary>
      {[...state.trace].reverse().map(entry => <p key={entry.id}><b>{entry.source}</b> · {entry.message} {entry.effects?.join(' · ')}</p>)}
    </details>
  </>
}

export function Finish({ session, rematch }: { session: GameSession; rematch?: (review: boolean) => void }) {
  const state = currentState(session)
  const [show, setShow] = useState(false)
  return <div className="finish">
    <p>{gameSummary(session)} · {state.players.filter(p => p.alive).length} survived</p>
    <button className="secondary full" aria-expanded={show} onClick={() => setShow(!show)}>{show ? 'Hide recap' : 'Reveal roles & recap'}</button>
    {show && <>
      <Story session={session} />
      <h3>Final roles</h3>
      {state.players.map(p => <div className="recap-role" key={p.id}><strong>{p.name}</strong>
        <span>{p.initialRoleId !== p.roleId && playerLabel(state, p.initialRoleId) + ' → '}{playerLabel(state, p.roleId)} · {p.alive ? 'Alive' : 'Dead'}{state.winners.includes(p.id) && <small> · Winner</small>}</span></div>)}
      <h3>Highlights</h3>
      <p>Attacks prevented · {state.events.filter(e => e.type === 'attack.prevented').length}<br />Deaths · {state.events.filter(e => e.type === 'death.resolved').length}<br />Votes held · {state.events.filter(e => e.type === 'vote.afterTally').length}</p>
    </>}
    {rematch && <>
      <button className="primary full" onClick={() => rematch(false)}>Play again · Fresh deal</button>
      <button className="secondary full" onClick={() => rematch(true)}>Keep players, change roles</button>
    </>}
    <SaveTemplate setup={state.setup} />
  </div>
}

function Story({ session }: { session: GameSession }) {
  const chapters = useMemo(() => gameStory(session), [session])
  const state = currentState(session)
  return <section className="story" aria-label="The story of the game">
    {chapters.map(({ title, lines }, index) => {
      const Icon = title.startsWith('Night') ? Moon : title.startsWith('Morning') ? Sunrise : Sun
      return <article key={index}>
        <h3><Icon aria-hidden="true" />{title}</h3>
        {lines.map((line, i) => <p key={i}>{line}</p>)}
      </article>
    })}
    {state.personalWinners.filter(w => state.winners.includes(w.playerId)).map(w =>
      <article key={w.playerId}><h3>Personal victory · {playerLabel(state, w.playerId)}</h3><p>{w.reason}</p></article>)}
  </section>
}
