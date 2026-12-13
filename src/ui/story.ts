import type { GameEvent, GameSession, GameState } from '../domain/types'
import { factionName, factionOf, phasePeriod, playerLabel, protectionSummary } from '../engine/engine'

type Chapter = { title: string; lines: string[] }

// One command can finish a vote, resolve a death and start the night.
// Use the phase of the event, not the phase at the end of the command.
function chapter(state: GameState, event: GameEvent) {
  if (!event.cycle) return 'Night 0'
  const phase = state.rules.scenario.cyclePipeline.find(item => item.id === event.phaseId)
  const period = phasePeriod(state, phase)
  if (period === 'morning') return 'Morning ' + (event.cycle + 1)
  return (period === 'night' ? 'Night ' : 'Day ') + event.cycle
}

function outcome(state: GameState, event: GameEvent) {
  const { targetId, data } = event
  const target = state.players.find(p => p.id === targetId)
  if (event.type === 'vote.afterTally') {
    const votes = state.votes
    if (!votes) return
    const label = votes.kind === 'ballot' ? 'Ballot' : 'First vote'
    const high = Math.max(0, ...votes.candidates.map(id => votes.effective[id]))
    if (!high) return label + ' · No votes counted.'
    const leaders = votes.candidates.filter(id => votes.effective[id] === high).map(id => playerLabel(state, id))
    const count = high === 1 ? '1 vote' : high + ' votes'
    return label + ' · ' + (leaders.length > 1
      ? `${new Intl.ListFormat('en-GB').format(leaders)} tied with ${count} each.`
      : `${leaders[0]} led with ${count}.`)
  }
  if (event.type === 'burn.resolved') {
    if (data?.prevented || data?.cancelled) return 'The vote ended without a burning.'
    if (!target) return 'The village could not agree. No one burned.'
    return `The village burned ${target.name}, the ${playerLabel(state, target.roleId)}.`
  }
  if (event.type === 'victory.check' && event.visibility === 'public') return event.message.replace(/^Game over\.\s*/, '')
  if (!target) return
  if (event.type === 'attack.redirected' && typeof data?.redirectedFrom === 'string') {
    return `The attack on ${playerLabel(state, data.redirectedFrom)} was redirected to ${target.name}.`
  }
  if (event.type === 'attack.prevented') {
    return protectionSummary(state, event) ??
      `The attack on ${target.name} failed.${data?.reason ? ' ' + String(data.reason).replace(/[.]+$/, '') + '.' : ''}`
  }
  if (event.type === 'death.resolved') {
    if (data?.cause === 'Burned') return
    if (data?.cause === 'shadow') return `${target.name} fell to a Shadow attack.`
    if (data?.cause === 'undead-backlash') return `${target.name} died in an Undead backlash.`
    return `${target.name} died.`
  }
}

// Only narrated outcomes are included. Never copy raw traces, private answers,
// moderator corrections or the redo branch into the read-aloud story.
export function gameStory(session: GameSession) {
  const chapters: Chapter[] = []
  function add(title: string, line: string) {
    if (chapters.at(-1)?.title !== title) chapters.push({ title, lines: [] })
    chapters.at(-1)!.lines.push(line)
  }
  for (let i = 1; i <= session.cursor; i++) {
    const { state, command } = session.snapshots[i]
    if (!command || command.type === 'override') continue
    const before = session.snapshots[i - 1].state
    const events = state.events.slice(before.events.length)
    for (const event of events) {
      const line = outcome(state, event)
      if (line) add(chapter(state, event), line)
    }
    for (const p of state.players) {
      const old = before.players.find(other => other.id === p.id)
      if (!old) continue
      const at = events.find(e => e.targetId === p.id) ?? events[0]
      if (!at) continue
      const title = chapter(state, at)
      if (!old.alive && p.alive) add(title, `${p.name} returned to life.`)
      if (old.roleId !== p.roleId) add(title, `${p.name} went from ${playerLabel(before, old.roleId)} to ${playerLabel(state, p.roleId)}.`)
      else if (factionOf(before, old) !== factionOf(state, p)) add(title, `${p.name} joined ${factionName(state, factionOf(state, p))}.`)
    }
  }
  return chapters
}
