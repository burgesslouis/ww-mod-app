import SeatMap from './SeatMap'
import { ArrowRight, List, Armchair, Minus, Plus } from 'lucide-react'
import { useState } from 'react'
import type { GameCommand, GameSession, PendingCommand } from '../domain/types'
import { currentState } from '../engine/engine'
import { useLocal } from '../ui/gameNight'

type Counts = Record<string, number>
type VoteDraft = { step: string; counts: Counts }
type Props = {
  session: GameSession
  vote: Extract<PendingCommand, { type: 'vote' }>
  ballot: boolean
  saving: boolean
  submit: (command: GameCommand) => void
  clearError: () => void
  lookup: (id: string) => void
}

export default function VoteEntry({ session, vote, ballot, saving, submit, clearError, lookup }: Props) {
  const { candidates, expected } = vote
  const { players } = currentState(session)
  const [map, setMap] = useLocal('vote-map', false)
  const [reviewMismatch, setReviewMismatch] = useState(false)
  // A single device-local draft survives leaving the screen. A new command
  // changes updatedAt, while a rewind changes the cursor.
  const step = session.updatedAt + ':' + session.cursor
  const [draft, save] = useLocal<VoteDraft | null>(session.id + ':vote', null)
  const next = session.snapshots[session.cursor + 1]?.command
  const counts = draft?.step === step ? draft.counts : next?.type === 'vote' ? next.totals : {}
  const totals = Object.fromEntries(candidates.map(id => [id, counts[id] ?? 0]))
  const entered = Object.values(totals).reduce((sum, value) => sum + value, 0)
  const remaining = expected - entered
  const progress = expected ? Math.min(100, entered / expected * 100) : entered ? 0 : 100

  function changeCount(id: string, value: number) {
    if (!Number.isSafeInteger(value) || value < 0 || saving) return
    setReviewMismatch(false)
    clearError()
    save({ step, counts: { ...totals, [id]: value } })
  }

  function record() {
    if (remaining && !reviewMismatch) { setReviewMismatch(true); return }
    submit({ type: 'vote', totals, acceptInvalid: remaining !== 0 })
  }

  return <>
    <div className="vote-layout" role="group" aria-label="Vote entry layout">
      <button aria-pressed={!map} onClick={() => setMap(false)}><List /> List</button>
      <button aria-pressed={map} onClick={() => setMap(true)}><Armchair /> Seat map</button>
    </div>
    <p className="vote-help">{map ? 'Tap a seat to add a vote. Use − to undo.' : 'Count votes as cast. The app applies role adjustments.'}</p>
    <div className={`vote-meter ${!remaining ? 'valid' : remaining < 0 ? 'excess' : ''}`}>
      <strong>{entered} of {expected} votes</strong>
      <small aria-live="polite">{!remaining ? 'All votes entered' : remaining > 0 ? `${remaining} remaining` : `${-remaining} too many`}</small>
      <div className="vote-progress" role="progressbar" aria-label="Votes entered" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
    </div>
    {map ? <div className="vote-map">
      <SeatMap session={session}>{(player, seat) => {
        const { id, name } = player
        const count = totals[id]
        if (count === undefined) return <div className="vote-seat ineligible">
          <span>{seat} · {player.alive ? 'Off ballot' : 'Dead'}</span><strong>{name}</strong>
        </div>
        return <div className={`vote-seat ${count ? 'counted' : ''}`}>
          <button className="seat-add" disabled={saving} aria-label={`Add vote for ${name}, ${count} vote${count === 1 ? '' : 's'}`} onClick={() => changeCount(id, count + 1)}>
            <span>{seat} · {name}</span><strong>{count}</strong><Plus />
          </button>
          <button className="seat-subtract" aria-label={`Remove vote for ${name}`} disabled={saving || !count} onClick={() => changeCount(id, count - 1)}><Minus /></button>
        </div>
      }}</SeatMap>
    </div> : <div className="vote-list">{candidates.map(id => {
      const index = players.findIndex(player => player.id === id)
      const { name } = players[index]
      const count = totals[id]
      return <div key={id} className={count ? 'counted' : ''}>
        <div>
          <span className="seat-number" aria-label={`Seat ${index + 1}`}>{index + 1}</span>
          <button className="name-link" aria-label={`Look up ${name}`} onClick={() => lookup(id)}><strong>{name}</strong></button>{ballot && <span className="tag">Ballot</span>}
        </div>
        <div className="vote-stepper">
          <button aria-label={`Remove vote for ${name}`} disabled={saving || !count} onClick={() => changeCount(id, count - 1)}>−</button>
          <input aria-label={`${name} votes`} inputMode="numeric" value={count} disabled={saving}
            onFocus={event => event.target.select()} onChange={event => changeCount(id, Number(event.target.value))} />
          <button aria-label={`Add vote for ${name}`} disabled={saving} onClick={() => changeCount(id, count + 1)}>+</button>
        </div>
      </div>
    })}</div>}
    <div className="vote-actions">
      {reviewMismatch && <div className="accept-warning" role="alert">Expected {expected} votes, received {entered}. Correct the counts or save the mismatch in game history.</div>}
      <button className={`${reviewMismatch ? 'secondary' : 'primary'} command-button`} disabled={saving} onClick={record}>{reviewMismatch ? 'Save this tally anyway' : 'Record vote'} <ArrowRight /></button>
    </div>
  </>
}
