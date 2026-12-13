import { useEffect, useRef, useState } from 'react'
import SeatMap from './SeatMap'
import { HideScreen } from './Privacy'
import { ChevronDown, X, ArrowLeft, Search } from 'lucide-react'
import type { GameSession, GameState, PendingCommand, PlayerState } from '../domain/types'
import { abilityStatus, activeStatuses, currentState, effectiveProperties, factionDefinition, factionName, factionOf, playerLabel, roleOf, victoryProgress } from '../engine/engine'
import { roleSummary } from '../ui/labels'
import { useLocal } from '../ui/gameNight'
import { Notes } from './Discussion'

type Props = {
  session: GameSession
  pending: PendingCommand
  selected: string[]
  onTarget?: (id: string) => void
  close: () => void
  edit: (id: string) => void
  manage: () => void
  read: () => void
  open: boolean
}

function abilities(state: GameState, p: PlayerState) {
  const available = [...(p.roleState.replacedBySpirit ? [] : roleOf(state, p)?.abilities ?? []),
    ...activeStatuses(state, p).flatMap(s => s.abilities ?? [])]
  return available.filter(a => (a.kind === 'active' || a.kind === 'shared-faction') &&
    (a.trigger !== 'setup.action' || state.pipeline === 'setup')).map(a => {
    const status = abilityStatus(state, p, a)
    const used = state.completedActions.some(key => key.startsWith(`${state.pipeline}:${state.cycle}:`) && key.endsWith(`:${p.id}:${a.id}`))
    return <p key={a.id}>{a.name} · {used && status === 'Available' ? 'Used this round' : status}</p>
  })
}

function effects(state: GameState, p: PlayerState) {
  return activeStatuses(state, p).map((s, index) => <p key={s.id + index}>{s.name}
    {s.sourcePlayerId && ` · ${playerLabel(state, s.sourcePlayerId)}`} · {s.duration.replace('-', ' ')}</p>)
}

function Overview({ state, sessionId }: { state: GameState; sessionId: string }) {
  const living = state.players.filter(p => p.alive)
  const counts = new Map<string, number>()
  for (const p of living) {
    const side = factionOf(state, p)
    counts.set(side, (counts.get(side) ?? 0) + 1)
  }
  return <div className="overview">
    <h3>{living.length} alive · {state.players.length - living.length} dead</h3>
    {[...counts].map(([id, count]) => <div className="side-count" key={id}>
      <span>{factionName(state, id)}</span><meter max={living.length} value={count} /> <strong>{count}</strong>
    </div>)}
    <details open className="tool-panel"><summary>Active effects</summary>
      {!state.players.some(p => activeStatuses(state, p).length) && !state.relationships.length && <p>No active effects</p>}
      {state.players.map(p => activeStatuses(state, p).length ? <div key={p.id}><strong>{p.name}</strong>{effects(state, p)}</div> : null)}
      {state.relationships.map((r,i) => <p key={i}>{playerLabel(state, r.from)} · {r.type.split('.').at(-1)} · {playerLabel(state, r.to)}</p>)}
    </details>
    <details className="tool-panel"><summary>Abilities</summary>
      {state.players.map(p => {
        const list = abilities(state, p)
        return list.length ? <div key={p.id}><strong>{p.name}</strong>{list}</div> : null
      })}
    </details>
    <details className="tool-panel"><summary>Victory conditions</summary>
      <p>Current counts. Morning effects and personal rules can change the outcome.</p>
      {victoryProgress(state).filter(rule => rule.relevant).map(rule => <div key={rule.id}><strong>{factionName(state, rule.faction)}</strong><p>{rule.met ? 'Condition met · ' : ''}{rule.progress}</p></div>)}
      {[...state.personalWinners, ...state.personalLosers].map((entry,i) => <p key={i}>{playerLabel(state, entry.playerId)} · {entry.reason}</p>)}
    </details>
    <Notes id={sessionId + ':game'} label="Private game notes" />
  </div>
}

function PlayerDetail({ session, player, edit }: { session: GameSession; player: PlayerState; edit: () => void }) {
  const state = currentState(session)
  const role = roleOf(state, player)
  const recent = state.events.filter(e => e.actorId === player.id || e.targetId === player.id || e.targets?.includes(player.id)).filter(e => e.type !== 'vote.beforeTally').slice(-5).reverse()
  return <div className="overview">
    <h3>{player.name} · Seat {state.players.indexOf(player) + 1}</h3>
    <p>{player.alive ? 'Alive' : 'Dead'} · {role?.meta.name} · {factionName(state, factionOf(state, player))}</p>
    {effectiveProperties(state, player.id).map(prop => <span key={prop.id} className="property-chip">{prop.label}</span>)}
    {effects(state, player)}
    {abilities(state, player)}
    {state.relationships.filter(r => r.from === player.id || r.to === player.id).map((r,i) => <p key={i}>{r.type.split('.').at(-1)} · {playerLabel(state, r.from === player.id ? r.to : r.from)}</p>)}
    {role && <details className="tool-panel"><summary>Role rules</summary><p>{roleSummary(role, state.setup.roleOptions)}</p></details>}
    {recent.length > 0 && <details className="tool-panel"><summary>Recent actions</summary>{recent.map(e => <p key={e.id}>Round {e.cycle} · {e.message}</p>)}</details>}
    <Notes key={player.id} id={session.id + ':player:' + player.id} label="Private player notes" />
    <button className="secondary full" onClick={edit}>Correct player state</button>
  </div>
}

export default function TableView({ session, pending, selected, onTarget, close, edit, manage, read, open }: Props) {
  const state = currentState(session)
  const [tab, setTab] = useLocal('tableTab', 'Seating')
  const [detail, inspect] = useState('')
  const [targeting, setTargeting] = useState(false)
  const focus = state.players.find(p => p.id === detail)
  const n = state.players.length
  const canSelect = onTarget && pending.type === 'choose' && pending.candidates.some(id => state.players.some(p => p.id === id))
  const picking = canSelect && targeting
  return <aside className={`secret-roster ${open ? 'open' : ''}`} aria-label="Moderator table">
    <header><h2>Table</h2>{open && <HideScreen />}<button className="icon-button mobile-only" aria-label="Close table" onClick={close}><X /></button></header>
    {pending.type === 'choose' && <p className="table-instruction">{pending.instructions}</p>}
    <div className="attendance">{['Seating', 'Players', 'Overview'].map(name => <button key={name} aria-pressed={name === tab} onClick={() => { inspect(''); setTab(name) }}>{name}</button>)}</div>
    {focus ? <><button className="icon-button" onClick={() => inspect('')}>← Back to {tab.toLowerCase()}</button>
      <PlayerDetail player={focus} session={session} edit={() => edit(focus.id)} /></>
    : tab === 'Overview' ? <Overview state={state} sessionId={session.id} />
    : tab === 'Seating' ? <>
      {canSelect && <button className="secondary full" aria-pressed={picking} onClick={() => setTargeting(!targeting)}>{picking ? 'Choosing targets · Stop' : 'Choose from seats'}</button>}
      <SeatMap session={session}>{(p, seat) => {
          const active = pending.type === 'choose' && (pending.actorId === p.id || pending.participantIds?.includes(p.id))
          const colour = factionDefinition(state, factionOf(state, p))?.colour
          return <button className={`seat ${active ? 'acting' : ''} ${p.alive ? '' : 'fallen'}`}
            style={{ borderLeftColor: colour }}
            disabled={picking && !pending.candidates.includes(p.id)} aria-pressed={selected.includes(p.id)}
            onClick={() => picking ? onTarget(p.id) : inspect(p.id)}>
            <small>{seat} {active && '· Acting'} {activeStatuses(state, p).length > 0 && '◆'}</small>
            <strong>{p.name}</strong>
          </button>
      }}</SeatMap>
      <p className="muted">Moderator · {n} seats{state.players.some(p => activeStatuses(state, p).length > 0) && ' · ◆ Active effect'}</p>
      {picking && <button className="primary full" onClick={close}>Review choices ({selected.length})</button>}
    </> : <div className="roster-list">{state.players.map(p => <article key={p.id} className={p.alive ? '' : 'dead'}>
      <button className="roster-identity" onClick={() => inspect(p.id)}><div className="avatar">{state.players.indexOf(p) + 1}</div>
        <div><strong>{p.name}</strong><span>{roleOf(state, p)?.meta.name} · {p.alive ? 'Alive' : 'Dead'}</span></div>
      </button>
      <details className="current-properties"><summary>Current properties <ChevronDown /></summary>
        <div>{effectiveProperties(state, p.id).map(prop => <span key={prop.id} className={`property-chip ${prop.kind}`}>{prop.label}</span>)}</div>
      </details>
    </article>)}</div>}
    {!focus && <><button className="secondary full" onClick={manage}>Edit seats & players</button>
      <button className="icon-button" onClick={read}>Read-aloud role list</button></>}
  </aside>
}

export function PlayerLookup({ session, initial, close, edit }: {
  session: GameSession; initial: string; close: () => void; edit: (id: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, select] = useState(initial)
  const [query, search] = useState('')
  const { players } = currentState(session)
  const focus = players.find(p => p.id === selected)
  const term = query.trim().toLowerCase()
  const matches = players.filter((p, i) => p.name.toLowerCase().includes(term) || String(i + 1) === term)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => { if (dialog.current) dialog.current.scrollTop = 0 }, [selected])
  return <dialog ref={dialog} className="player-lookup" aria-label="Player lookup" onClose={close}>
    <header>
      {focus && <button className="icon-button" aria-label="All players" onClick={() => select('')}><ArrowLeft /></button>}
      <strong>Player lookup</strong><HideScreen />
      <button className="icon-button" aria-label="Close lookup" onClick={close}><X /></button>
    </header>
    {focus ? <PlayerDetail key={focus.id} session={session} player={focus} edit={() => edit(focus.id)} />
      : <>
        <label className="lookup-search"><Search /><input type="search" autoComplete="off" placeholder="Name or seat number" aria-label="Name or seat number"
          value={query} onChange={event => search(event.target.value)} /></label>
        {!matches.length && <p>No matching players.</p>}
        {matches.map(p => <button className="lookup-player" key={p.id} onClick={() => select(p.id)}>
          <span>{players.indexOf(p) + 1}</span><strong>{p.name}</strong><small>{p.alive ? 'Alive' : 'Dead'}</small>
        </button>)}
      </>}
  </dialog>
}
