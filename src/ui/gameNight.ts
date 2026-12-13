import { useEffect, useState } from 'react'
import type { GameSetup, PlayerSetup, GameSession } from '../domain/types'
import { currentState, phasePeriod } from '../engine/engine'

export type Member = Pick<PlayerSetup, 'id' | 'name'>
export type Group = { id: string; name: string; members: Member[] }
export type Template = { id: string; name: string; setup: GameSetup }
export const membersOf = (players: Member[]) => players.map(({ id, name }) => ({ id, name }))

// Allowlist only reusable settings. No seat locks, role assignments, private answers or random state.
export function freshSetup(setup: GameSetup, players: Member[]): GameSetup {
  const { scenarioId, packIds, publicRoles, exactDeck, nightOrder, silentNight, roleOptions,
    distributeRolesInApp, factionPolicies, discussionSeconds } = setup
  return { scenarioId, packIds, publicRoles, exactDeck, nightOrder, silentNight, roleOptions,
    distributeRolesInApp, factionPolicies, discussionSeconds, assignment: 'random',
    players: membersOf(players), seed: crypto.getRandomValues(new Uint32Array(1))[0] || 1 }
}

export function templateSetup(setup: GameSetup) {
  return freshSetup(setup, setup.exactDeck.map(() => ({ id: crypto.randomUUID(), name: '' })))
}

// Small device preferences and private scratch notes never enter the replay log.
const prefix = 'wherewolf:'
export function useLocal<T>(key: string, initial: T): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try { return JSON.parse(localStorage.getItem(prefix + key) ?? 'null') ?? initial }
    catch { return initial }
  })
  // A game note can be open both in the table and beside the discussion timer.
  useEffect(() => {
    const receive = (event: Event) => setValue((event as CustomEvent<T>).detail)
    window.addEventListener(prefix + key, receive)
    return () => window.removeEventListener(prefix + key, receive)
  }, [key])
  return [value, next => {
    try { localStorage.setItem(prefix + key, JSON.stringify(next)) }
    catch { window.alert('Device storage is unavailable. This change will last until you leave this screen.') }
    window.dispatchEvent(new CustomEvent(prefix + key, { detail: next }))
  }]
}

export function clearGameTools(id: string) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefix + id + ':')) localStorage.removeItem(key)
  }
}

export function phaseName(state: ReturnType<typeof currentState>) {
  const period = phasePeriod(state)
  if (period === 'setup') return 'Night 0'
  if (period === 'morning') return `Morning ${state.cycle + 1}`
  return `${period === 'night' ? 'Night' : 'Day'} ${state.cycle}`
}

export function gameSummary(session: GameSession) {
  const state = currentState(session)
  const minutes = Math.max(1, Math.round((Date.parse(session.updatedAt) - Date.parse(session.createdAt)) / 60000))
  return `${state.players.length} players · ${state.cycle} round${state.cycle === 1 ? '' : 's'} · ${minutes} min`
}
