import { BASE_ROLES, BASE_SCENARIO, roleName } from '../data/base'
import { DARKEST_NIGHT_ROLES, HIDDEN_MOTIVES_ROLES, OFFICIAL_SCENARIO } from '../data/expansions'
import { FACTION, TRAIT } from '../domain/ids'
import { friendlyFactionLabel, technicalLabel } from '../ui/labels'
import { absentRoleCandidates, absentRoleRequirements, possibleAbilityDefinitions, publicNightOrder, publicRequirementsMet, resolveTurnAnchorIds, spokenTurnBlockers, turnDependencyIssues, publiclyPossibleFactions } from './setupInformation'
import type {
  AbilityDefinition, Answer, ApplyResult, ModeratorCue, AttackModifiers, Condition, Effect, GameCommand, GameEvent, GameSession, GameSetup,
  EffectiveProperty, FactionDefinition, FactionWinScope, GameState, PendingCommand, PlayerState, PrivateInformationItem, RoleDefinition, ScenarioDefinition, Selector, SessionSnapshot,
  TraceEntry, ValidationIssue, ValidationResult, VoteState,
} from '../domain/types'

const clone = <T,>(value: T): T => structuredClone(value)
const TRANSFER_POSSESSION = 'wherewolf.darkest-night.system.transfer-possession'
const ASSIGN_SPIRIT_ABILITY = 'wherewolf.hidden-motives.system.assign-spirit'

function nextRandom(random: GameState['random']): number {
  let value = random.value | 0
  value ^= value << 13; value ^= value >>> 17; value ^= value << 5
  random.value = value >>> 0; random.draws += 1
  return random.value / 0x100000000
}

function shuffle<T>(items: T[], random: GameState['random']): T[] {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(nextRandom(random) * (index + 1))
    ;[result[index], result[target]] = [result[target], result[index]]
  }
  return result
}

function rulesFor(setup: GameSetup): { scenario: ScenarioDefinition; roles: RoleDefinition[] } {
  if (setup.rules) return clone(setup.rules)
  if (setup.scenarioId === OFFICIAL_SCENARIO.id) return { scenario: clone(OFFICIAL_SCENARIO), roles: clone([...BASE_ROLES, ...DARKEST_NIGHT_ROLES, ...HIDDEN_MOTIVES_ROLES]) }
  return { scenario: clone(BASE_SCENARIO), roles: clone(BASE_ROLES) }
}

export function roleOf(state: GameState, player: PlayerState) {
  return state.rules.roles.find(role => role.id === player.roleId)
}
function factionDefinitions(state: GameState): FactionDefinition[] {
  const selectedPacks = state.rules.scenario.packs.filter((pack) => state.packIds.includes(pack.id))
  return [...new Map([...state.rules.scenario.factions, ...selectedPacks.flatMap((pack) => pack.factions ?? [])].map((faction) => [faction.id, faction])).values()]
}
export function factionDefinition(state: GameState, id: string): FactionDefinition | undefined { return factionDefinitions(state).find((faction) => faction.id === id) }
export function factionName(state: GameState, id: string): string {
  const name = factionDefinition(state, id)?.name ?? friendlyFactionLabel(id)
  return name === 'Neutral' ? 'Third Party' : name
}
export function factionOf(state: GameState, player: PlayerState): string { return player.factionOverride ?? roleOf(state, player)?.faction ?? 'unknown' }
function defaultFactionWinScope(role: RoleDefinition | undefined): FactionWinScope {
  if (role?.factionWinScope) return role.factionWinScope
  return role?.faction === FACTION.anyShadow || role?.faction === FACTION.anyHuman || new Set<string>([FACTION.village, FACTION.inquisition, FACTION.criminals, FACTION.city]).has(role?.faction ?? '') ? 'alignment' : 'exact'
}
function factionWinScopeOf(state: GameState, player: PlayerState): FactionWinScope { return player.factionWinScope ?? defaultFactionWinScope(roleOf(state, player)) }
function defaultFactionPolicy(setup: Pick<GameSetup, 'packIds' | 'publicRoles'>, role: RoleDefinition, roles: RoleDefinition[]): { faction: string; winScope: FactionWinScope } {
  const possible = new Set(publiclyPossibleFactions(setup, roles))
  const recommendation = [...(role.factionRecommendations ?? [])].filter((entry) => !entry.when || publicRequirementsMet(entry.when, setup, roles)).sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0)).find((entry) => entry.autoDefault && possible.has(entry.faction))
  const faction = recommendation?.faction ?? role.faction
  const winScope = faction === role.faction ? (role.factionWinScope ?? defaultFactionWinScope(role)) : (faction === FACTION.anyShadow || faction === FACTION.anyHuman ? 'alignment' : 'exact')
  return { faction, winScope }
}
function statusIsActive(state: GameState, status: PlayerState['statuses'][number]): boolean {
  if (status.data?.sourceMustLive && status.sourcePlayerId && !state.players.find((player) => player.id === status.sourcePlayerId)?.alive) return false
  const requiredStatus = String(status.data?.sourceMustHaveStatus ?? '')
  if (requiredStatus && status.sourcePlayerId && !state.players.find((player) => player.id === status.sourcePlayerId)?.statuses.some((entry) => entry.id === requiredStatus)) return false
  return true
}
export function activeStatuses(state: GameState, player: PlayerState) { return player.statuses.filter((status) => statusIsActive(state, status)) }
function traitsOf(state: GameState, player: PlayerState): Set<string> {
  return new Set([...(roleOf(state, player)?.traits ?? []), ...activeStatuses(state, player).flatMap((status) => status.traits ?? [])])
}
function hasTrait(state: GameState, playerId: string | undefined, trait: string): boolean {
  const player = state.players.find((item) => item.id === playerId)
  return player ? traitsOf(state, player).has(trait) : false
}

export function effectiveProperties(state: GameState, playerId: string): EffectiveProperty[] {
  const player = state.players.find((entry) => entry.id === playerId)
  if (!player) return []
  const role = roleOf(state, player), faction = factionDefinition(state, factionOf(state, player))
  const traits = new Map(state.rules.scenario.packs.filter((pack) => state.packIds.includes(pack.id)).flatMap((pack) => pack.traitDefinitions ?? []).map((trait) => [trait.id, trait]))
  state.rules.roles.flatMap((definition) => definition.traitDefinitions ?? []).forEach((trait) => { if (!traits.has(trait.id)) traits.set(trait.id, trait) })
  const properties: EffectiveProperty[] = []
  const factionId = factionOf(state, player)
  const fallbackTeam = factionId === FACTION.neutral ? 'Third Party' : factionId.split('.').at(-1) ?? factionId
  const team = (player.factionOverride ? faction?.name : role?.displayTeam ?? faction?.name) ?? fallbackTeam
  const wolvesOnly = state.setup.roleOptions?.[player.roleId]?.wolvesOnly
  const teamLabel = wolvesOnly ? 'Wolf Pack only' : factionId === FACTION.anyShadow ? 'Shadow' : factionId === FACTION.anyHuman ? 'Human' : team === 'Neutral' ? 'Third Party' : team
  properties.push({ id: `faction:${factionId}`, label: teamLabel, kind: 'faction', colour: faction?.colour })
  const visibleTraits = new Set<string>([TRAIT.corrupt, TRAIT.mystic, TRAIT.infected])
  traitsOf(state, player).forEach((id) => {
    if (!visibleTraits.has(id)) return
    const trait = traits.get(id)
    properties.push({ id: `trait:${id}`, label: trait?.label ?? id.split('.').at(-1)?.replace(/-/g, ' ') ?? id, kind: 'trait', colour: trait?.colour })
  })
  return [...new Map(properties.map((property) => [property.id, property])).values()]
}

function currentPhase(state: GameState) {
  const phases = state.pipeline === 'setup' ? state.rules.scenario.setupPipeline : state.rules.scenario.cyclePipeline
  return phases[state.phaseIndex]
}

/** Returns the current table period from phase semantics, never from an
 * author-defined phase id. Attack resolution is a night operation in the
 * current rules pipeline; role-action phases already declare their period in
 * their trigger. */
export function phasePeriod(state: GameState, phase = currentPhase(state)): 'setup' | 'day' | 'night' | 'morning' {
  if (state.pipeline === 'setup') return 'setup'
  if (phase?.type === 'attack-resolution' || (phase?.type === 'role-actions' && phase.trigger === 'night.action')) return 'night'
  if (phase?.type === 'victory-check' || phase?.type === 'announcements' || phase?.type === 'cycle-end') return 'morning'
  return 'day'
}

function issue(issues: ValidationIssue[], path: string, message: string, severity: 'error' | 'warning' = 'error') { issues.push({ path, message, severity }) }

export function validateSetup(setup: GameSetup): ValidationResult {
  const issues: ValidationIssue[] = []
  const { scenario, roles } = rulesFor(setup)
  const known = new Map(roles.map((entry) => [entry.id, entry]))
  const publiclyPossibleFactionIds = new Set(publiclyPossibleFactions(setup, roles))
  if (setup.scenarioId !== scenario.id) issue(issues, 'scenarioId', 'The selected scenario definition is unavailable.')
  if (setup.players.length < 3) issue(issues, 'players', 'Enter at least three players.')
  const names = setup.players.map((player) => player.name.trim())
  if (names.some((name) => !name)) issue(issues, 'players', 'Every player needs a name.')
  if (new Set(names.map((name) => name.toLocaleLowerCase())).size !== names.length) issue(issues, 'players', 'Player names must be unique.')
  if (setup.exactDeck.length !== setup.players.length) issue(issues, 'exactDeck', `The deck has ${setup.exactDeck.length} roles for ${setup.players.length} players.`)
  const exactCounts = new Map<string, number>()
  setup.exactDeck.forEach((id, index) => {
    if (!known.has(id)) issue(issues, `exactDeck.${index}`, `Unknown role ${id}.`)
    if (known.get(id)?.categories.includes('Status')) issue(issues, `exactDeck.${index}`, `${known.get(id)!.meta.name} is assigned during play and cannot be dealt.`)
    exactCounts.set(id, (exactCounts.get(id) ?? 0) + 1)
  })
  const rangeIds = new Set<string>()
  setup.publicRoles.forEach((range, index) => {
    rangeIds.add(range.roleId)
    if (!known.has(range.roleId)) issue(issues, `publicRoles.${index}`, `Unknown role ${range.roleId}.`)
    if (range.min < 0 || range.max < range.min) issue(issues, `publicRoles.${index}`, 'Role ranges require 0 ≤ minimum ≤ maximum.')
    const count = exactCounts.get(range.roleId) ?? 0
    if (count < range.min || count > range.max) issue(issues, `publicRoles.${index}`, `${known.get(range.roleId)?.meta.name ?? range.roleId} count ${count} is outside the public ${range.min}–${range.max} range.`)
  })
  Object.entries(setup.factionPolicies ?? {}).forEach(([roleId, policy]) => {
    if (!known.has(roleId)) issue(issues, 'factionPolicies.' + roleId, 'Unknown role ' + roleId + '.')
    if (!publiclyPossibleFactionIds.has(policy.faction)) issue(issues, 'factionPolicies.' + roleId + '.faction', 'Faction choices must be publicly possible in the selected setup.')
    if (policy.winScope !== 'exact' && policy.winScope !== 'alignment') issue(issues, 'factionPolicies.' + roleId + '.winScope', 'Faction win scope must be exact or alignment.')
  })
  exactCounts.forEach((_count, id) => { if (!rangeIds.has(id)) issue(issues, 'publicRoles', `${known.get(id)?.meta.name ?? id} is in the deck but not the public possible-role list.`) })
  roles.filter((entry) => exactCounts.has(entry.id)).forEach((entry) => {
    [...entry.requirements, ...entry.abilities.flatMap((ability) => ability.requires ?? [])].forEach((capability) => {
      if (!scenario.capabilities.includes(capability)) issue(issues, `roles.${entry.id}`, `${entry.meta.name} requires “${capability}”, which ${scenario.meta.name} does not provide.`)
    })
    entry.abilities.flatMap((ability) => ability.effects).forEach((effect) => {
      const referenced = effect.type === 'transformRole' ? (typeof effect.roleId === 'string' ? effect.roleId : undefined) : effect.type === 'learnRoleIdentity' || effect.type === 'learnRolePresence' ? effect.roleId : undefined
      if (referenced && !known.has(referenced)) issue(issues, `roles.${entry.id}`, `${entry.meta.name} references unavailable role ${referenced}.`)
    })
  })
  Object.entries(scenario.roleOverrides).forEach(([roleId, overrides]) => Object.keys(overrides).forEach((key) => {
    const constant = known.get(roleId)?.constants.find((entry) => entry.key === key)
    if (!constant?.scenarioOverridable) issue(issues, `roleOverrides.${roleId}.${key}`, `${scenario.meta.name} may not override undeclared or fixed value “${key}”.`)
  }))
  const order = setup.nightOrder ?? scenario.nightOrder
  const spokenBlockers = spokenTurnBlockers(setup, roles)
  if (setup.silentNight && spokenBlockers.length) issue(issues, 'silentNight', 'Silent Night is unavailable because ' + spokenBlockers.map((entry) => entry.roleName + ' · ' + entry.abilityName).join(', ') + ' requires a spoken turn.')
  const knownAbilityIds = new Set(roles.flatMap((role) => role.abilities.map((ability) => ability.id)))
  possibleAbilityDefinitions(setup, roles, 'night.action').forEach(({ role, ability }) => {
    const anchorIds = ability.turnDependency?.anchors.kind === 'abilityIds' ? ability.turnDependency.anchors.abilityIds : resolveTurnAnchorIds(ability, setup, roles)
    for (const anchorId of anchorIds) if (!knownAbilityIds.has(anchorId)) issue(issues, 'roles.' + role.id + '.' + ability.id + '.turnDependency', 'Unknown turn anchor ' + anchorId + '.')
  })
  turnDependencyIssues(setup, roles, scenario.nightOrder).forEach((message) => issue(issues, 'nightOrder', message))
  const absentCandidates = new Set(absentRoleCandidates(setup, roles))
  absentRoleRequirements(setup, roles, scenario).forEach(requirement => {
    const selected = setup.absentRoleSelections?.[requirement.roleId]?.[requirement.abilityId] ?? []
    const path = `absentRoleSelections.${requirement.roleId}.${requirement.abilityId}`
    if (!Number.isInteger(requirement.minimum) || requirement.minimum < 1) issue(issues, path, `${requirement.roleName} needs a positive whole-number minimum for absent roles.`)
    else if (absentCandidates.size < requirement.minimum) issue(issues, path, `${requirement.roleName} needs at least ${requirement.minimum} possible roles that are not in the deck. Add more possible roles or change the deck.`)
    else if (selected.length < requirement.minimum) issue(issues, path, `Choose at least ${requirement.minimum} absent roles for ${requirement.roleName} before starting.`)
    if (new Set(selected).size !== selected.length || selected.some(id => !absentCandidates.has(id))) issue(issues, path, `${requirement.roleName}'s information must contain distinct possible roles that are not in the deck. Status roles cannot be selected.`)
  })
  const positions = new Map(order.map((id, index) => [id, index]))
  scenario.dependencyBarriers.forEach((barrier) => {
    const before = positions.get(barrier.before), after = positions.get(barrier.after)
    if (before !== undefined && after !== undefined && before > after) issue(issues, 'nightOrder', barrier.reason)
  })
  if (setup.assignment === 'manual') {
    const assigned = setup.manualAssignments ?? {}
    const assignedDeck = setup.players.map((player) => assigned[player.id]).filter(Boolean).sort()
    if (assignedDeck.length !== setup.players.length || JSON.stringify(assignedDeck) !== JSON.stringify([...setup.exactDeck].sort())) issue(issues, 'manualAssignments', 'Manual assignments must use every deck role exactly once.')
  }
  setup.players.forEach((player) => { if (player.lockedRoleId && !setup.exactDeck.includes(player.lockedRoleId)) issue(issues, `players.${player.id}`, `${player.name} is locked to a role that is not in the deck.`) })
  const lockedCounts = new Map<string, number>()
  setup.players.forEach((player) => { if (player.lockedRoleId) lockedCounts.set(player.lockedRoleId, (lockedCounts.get(player.lockedRoleId) ?? 0) + 1) })
  lockedCounts.forEach((count, roleId) => { if (count > (exactCounts.get(roleId) ?? 0)) issue(issues, 'players', `More seats are locked to ${known.get(roleId)?.meta.name ?? roleId} than exist in the deck.`) })
  return { valid: !issues.some((entry) => entry.severity === 'error'), issues }
}

function assignPlayers(setup: GameSetup, random: GameState['random']): PlayerState[] {
  const manual = setup.manualAssignments ?? {}
  const rules = rulesFor(setup)
  const remaining = [...setup.exactDeck]
  const assignments = new Map<string, string>()
  setup.players.forEach((player) => {
    const locked = setup.assignment === 'manual' ? manual[player.id] : player.lockedRoleId
    if (locked) {
      assignments.set(player.id, locked)
      const index = remaining.indexOf(locked)
      if (index >= 0) remaining.splice(index, 1)
    }
  })
  const shuffled = shuffle(remaining, random)
  setup.players.filter((player) => !assignments.has(player.id)).forEach((player, index) => assignments.set(player.id, shuffled[index]))
  const cityInPlay = [...assignments.values()].some(id => rules.roles.find(role => role.id === id)?.faction === FACTION.city)
  return setup.players.map((player) => {
    const roleId = assignments.get(player.id)!
    const definition = rules.roles.find((entry) => entry.id === roleId)
    const configured = setup.hiddenState?.[player.id] ?? {}
    const roleOptions = setup.roleOptions?.[roleId] ?? {}
    const configuredFactionPolicy = setup.factionPolicies?.[roleId]
    const factionPolicy = definition?.traits.includes(TRAIT.seducer) && cityInPlay && (!configuredFactionPolicy || configuredFactionPolicy.faction === FACTION.village)
      ? { faction: FACTION.city, winScope: 'alignment' as const }
      : configuredFactionPolicy ?? (definition ? defaultFactionPolicy(setup, definition, rules.roles) : undefined)
    return {
      id: player.id, name: player.name.trim(), alive: true, initialRoleId: roleId, roleId,
      factionOverride: factionPolicy && factionPolicy.faction !== definition?.faction ? factionPolicy.faction : undefined,
      factionWinScope: factionPolicy?.winScope,
      abilityOverrides: {},
      statuses: [], roleState: Object.fromEntries((definition?.state ?? []).map((entry) => [entry.key, configured[entry.key] ?? roleOptions[entry.key] ?? entry.initial])),
    }
  })
}

export function createInitialState(setup: GameSetup, options: { resumeLegacyDeal?: boolean } = {}): GameState {
  const validation = validateSetup(setup)
  // A deal saved before prepared information existed must retain its original N0 choice.
  const issues = options.resumeLegacyDeal && setup.absentRoleSelections === undefined
    ? validation.issues.filter(entry => !entry.path.startsWith('absentRoleSelections.')) : validation.issues
  if (issues.some(entry => entry.severity === 'error')) throw new Error(issues.map(entry => entry.message).join('\n'))
  const random = { seed: setup.seed >>> 0, value: (setup.seed || 0x9e3779b9) >>> 0, draws: 0 }
  const rules = rulesFor(setup)
  const state: GameState = {
    id: crypto.randomUUID(), schemaVersion: 1, scenarioId: setup.scenarioId, setup: clone(setup), rules,
    packIds: [...setup.packIds], players: [], relationships: [], pipeline: 'setup', phaseIndex: 0,
    phaseId: rules.scenario.setupPipeline[0]?.id ?? '', cycle: 0, random, ballot: [], attacks: [], pendingDeaths: [],
    pendingAnnouncements: [], pendingSpiritAssignments: [], personalWinners: [], personalLosers: [], winningFactions: [], winners: [], gameOver: false, events: [], trace: [],
    completedActions: [], acceptedInvalidTallies: 0, facts: {},
  }
  state.players = assignPlayers(setup, state.random)
  emit(state, 'game.started', 'Game created. Roles are assigned and kept on this device.', 'moderator')
  return state
}

export function createSession(setup: GameSetup, name = 'Current game'): GameSession {
  const state = createInitialState(setup)
  const now = new Date().toISOString()
  return { id: state.id, name, createdAt: now, updatedAt: now, setup: clone(setup), snapshots: [{ state }], cursor: 0 }
}

interface EventContext {
  event: GameEvent
  ownerId?: string
  participantIds?: string[]
  chosen: string[]
  prevented: boolean
  preventReason?: string
  redirect?: { targetId: string; reason: string; preventable: boolean }
  voteValue?: number
  voteChanges?: string[]
  ballot?: string[]
}

function emit(state: GameState, type: GameEvent['type'], message: string, visibility: 'moderator' | 'public' = 'moderator', data: Partial<GameEvent> & { data?: Record<string, unknown> } = {}): GameEvent {
  const event: GameEvent = {
    id: `evt-${state.events.length + 1}`, sequence: state.events.length + 1, type, cycle: state.cycle,
    phaseId: state.phaseId, visibility, message, ...data,
  }
  state.events.push(event)
  return event
}

function trace(state: GameState, source: string, message: string, effects?: string[], eventId?: string): TraceEntry {
  const entry = { id: `trace-${state.trace.length + 1}`, source, message, effects, eventId }
  state.trace.push(entry); return entry
}

function queueModeratorStep(state: GameState, title: string, message: string, actionLabel = 'Continue', extra: ModeratorCue = {}) {
  state.pendingAnnouncements.push({ title, message, actionLabel, category: extra.kind === 'tap' ? 'Player notification' : 'Moderator step', visibility: 'moderator', ...extra })
}

function compare(left: unknown, operator: string, right: unknown): boolean {
  if (operator === 'eq') return left === right
  if (operator === 'neq') return left !== right
  if (operator === 'includes') return Array.isArray(left) ? left.includes(right) : String(left).includes(String(right))
  const a = Number(left), b = Number(right)
  return operator === 'gt' ? a > b : operator === 'gte' ? a >= b : operator === 'lt' ? a < b : operator === 'lte' ? a <= b : false
}

function relationshipTarget(state: GameState, from: string | undefined, type: string): string | undefined {
  return state.relationships.find((entry) => entry.from === from && entry.type === type)?.to
}
function effectiveNightOrder(state: GameState): string[] {
  const base = publicNightOrder(state.setup, state.rules.roles, state.rules.scenario.nightOrder)
  const nodes = new Set(base)
  const edges = new Map(base.map((id) => [id, new Set<string>()]))
  const indegree = new Map(base.map((id) => [id, 0]))
  possibleAbilityDefinitions(state.setup, state.rules.roles, 'night.action').forEach(({ ability }) => {
    const dependency = ability.turnDependency
    if (!dependency || dependency.reaction) return
    const anchors = resolveTurnAnchorIds(ability, state.setup, state.rules.roles)
    anchors.forEach((anchorId) => {
      if (!nodes.has(anchorId) || !nodes.has(ability.id)) return
      const before = dependency.placement === 'before' ? ability.id : anchorId
      const after = dependency.placement === 'before' ? anchorId : ability.id
      const outgoing = edges.get(before)!
      if (outgoing.has(after)) return
      outgoing.add(after)
      indegree.set(after, (indegree.get(after) ?? 0) + 1)
    })
  })
  const ready = base.filter((id) => indegree.get(id) === 0)
  const result: string[] = []
  while (ready.length) {
    const id = ready.shift()!
    result.push(id)
    edges.get(id)?.forEach((after) => {
      indegree.set(after, (indegree.get(after) ?? 1) - 1)
      if (indegree.get(after) === 0) ready.push(after)
    })
  }
  return result.length === base.length ? result : base
}

function select(state: GameState, selector: Selector, context: EventContext): string[] {
  const life = 'life' in selector ? selector.life ?? 'any' : 'any'
  const lifeFilter = (player: PlayerState) => life === 'any' || (life === 'alive') === player.alive
  switch (selector.kind) {
    case 'self': return context.ownerId ? [context.ownerId] : []
    case 'chosen': return context.chosen
    case 'eventActor': return context.event.actorId ? [context.event.actorId] : []
    case 'eventTarget': return context.event.targetId ? [context.event.targetId] : []
    case 'allPlayers': return state.players.filter(lifeFilter).map((player) => player.id)
    case 'publicPossibleRoles': return state.setup.publicRoles.map((range) => state.rules.roles.find((role) => role.id === range.roleId)).filter((role): role is RoleDefinition => Boolean(role)).filter((role) => !selector.trait || role.traits.includes(selector.trait)).filter((role) => !selector.activeTrigger || role.abilities.some((ability) => ability.trigger === selector.activeTrigger)).map((role) => role.id)
    case 'trait': return state.players.filter((player) => lifeFilter(player) && hasTrait(state, player.id, selector.trait)).map((player) => player.id)
    case 'status': return state.players.filter((player) => lifeFilter(player) && activeStatuses(state, player).some((status) => status.id === selector.status && (!selector.source || status.sourcePlayerId === context.ownerId))).map((player) => player.id)
    case 'faction': return state.players.filter((player) => lifeFilter(player) && factionOf(state, player) === selector.faction).map((player) => player.id)
    case 'notFaction': return state.players.filter((player) => lifeFilter(player) && factionOf(state, player) !== selector.faction).map((player) => player.id)
    case 'role': return state.players.filter((player) => lifeFilter(player) && player.roleId === selector.roleId).map((player) => player.id)
    case 'relationship': {
      const from = selector.from === 'eventTarget' ? context.event.targetId : context.ownerId
      const target = relationshipTarget(state, from, selector.relationship)
      return target ? [target] : []
    }
    case 'highestRoleOrder': {
      const order = effectiveNightOrder(state)
      return state.players.filter((player) => lifeFilter(player) && hasTrait(state, player.id, selector.trait)).sort((a, b) => {
        const aAbilities = roleOf(state, a)?.abilities.map((ability) => order.indexOf(ability.id)).filter((index) => index >= 0) ?? []
        const bAbilities = roleOf(state, b)?.abilities.map((ability) => order.indexOf(ability.id)).filter((index) => index >= 0) ?? []
        return Math.min(...aAbilities, 9999) - Math.min(...bAbilities, 9999)
      }).slice(0, 1).map((player) => player.id)
    }
  }
}

function conditionMatches(state: GameState, condition: Condition | undefined, context: EventContext): boolean {
  if (!condition || condition.op === 'always') return true
  if (condition.op === 'all') return condition.conditions.every((child) => conditionMatches(state, child, context))
  if (condition.op === 'any') return condition.conditions.some((child) => conditionMatches(state, child, context))
  if (condition.op === 'not') return !conditionMatches(state, condition.condition, context)
  if (condition.op === 'actorIsSelf') return context.event.actorId === context.ownerId
  if (condition.op === 'targetIsSelf') return context.event.targetId === context.ownerId
  if (condition.op === 'targetIsRelationship') return relationshipTarget(state, condition.source === 'eventTarget' ? context.event.targetId : context.ownerId, condition.relationship) === context.event.targetId
  if (condition.op === 'hasTrait') {
    const id = condition.subject === 'self' ? context.ownerId : condition.subject === 'actor' ? context.event.actorId : context.event.targetId
    return hasTrait(state, id, condition.trait)
  }
  if (condition.op === 'hasFaction') {
    const id = condition.subject === 'self' ? context.ownerId : condition.subject === 'actor' ? context.event.actorId : context.event.targetId
    const player = state.players.find((item) => item.id === id)
    return Boolean(player && factionOf(state, player) === condition.faction)
  }
  if (condition.op === 'hasStatus') {
    const id = condition.subject === 'self' ? context.ownerId : condition.subject === 'actor' ? context.event.actorId : context.event.targetId
    const player = state.players.find((entry) => entry.id === id)
    return Boolean(player && activeStatuses(state, player).some((status) => status.id === condition.status))
  }
  if (condition.op === 'hasRole') {
    const id = condition.subject === 'self' ? context.ownerId : condition.subject === 'actor' ? context.event.actorId : context.event.targetId
    return state.players.find((player) => player.id === id)?.roleId === condition.roleId
  }
  if (condition.op === 'isAlive') {
    const id = condition.subject === 'self' ? context.ownerId : condition.subject === 'actor' ? context.event.actorId : context.event.targetId
    return Boolean(state.players.find((player) => player.id === id)?.alive) === (condition.value ?? true)
  }
  if (condition.op === 'ownerInBallot') return state.ballot.includes(context.ownerId ?? '') === (condition.value ?? true)
  if (condition.op === 'targetRoleHasTrait') {
    const player = state.players.find((item) => item.id === context.event.targetId)
    const definition = player ? roleOf(state, player) : state.rules.roles.find((role) => role.id === context.event.targetId)
    return Boolean(definition?.traits.includes(condition.trait))
  }
  if (condition.op === 'packSelected') return state.packIds.includes(condition.packId)
  if (condition.op === 'publicRolePossible') return state.setup.publicRoles.some((role) => role.roleId === condition.roleId && role.max > 0)
  if (condition.op === 'cycle' || condition.op === 'day') {
    const value = typeof condition.value === 'object' ? Number(state.players.find((player) => player.id === context.ownerId)?.roleState[condition.value.state]) : condition.value
    return compare(condition.op === 'day' ? state.cycle + 1 : state.cycle, condition.compare, value)
  }
  if (condition.op === 'state') return compare(state.players.find((player) => player.id === context.ownerId)?.roleState[condition.key], condition.compare, condition.value)
  if (condition.op === 'fact') return compare(state.facts[condition.key], condition.compare, condition.value)
  if (condition.op === 'event') return compare(context.event.data?.[condition.field], condition.compare, condition.value)
  if (condition.op === 'count') {
    const value = typeof condition.value === 'object'
      ? 'constant' in condition.value ? Number(constantValue(state, context.ownerId, condition.value.constant)) : Number(state.players.find((player) => player.id === context.ownerId)?.roleState[condition.value.state])
      : condition.value
    return compare(select(state, condition.selector, context).length, condition.compare, value)
  }
  return false
}

// Public night calls may depend on public configuration, but never on whether a role was dealt.
// Unknown player-dependent predicates remain eligible so the call cannot leak hidden state.
function publiclyEnabled(state: GameState, condition: Condition | undefined): boolean {
  if (!condition || condition.op === 'always') return true
  if (condition.op === 'packSelected') return state.packIds.includes(condition.packId)
  if (condition.op === 'publicRolePossible') return state.setup.publicRoles.some((role) => role.roleId === condition.roleId && role.max > 0)
  if (condition.op === 'cycle') return compare(state.cycle, condition.compare, condition.value)
  if (condition.op === 'all') return condition.conditions.every((child) => publiclyEnabled(state, child))
  if (condition.op === 'any') return condition.conditions.some((child) => publiclyEnabled(state, child))
  if (condition.op === 'not' && ['packSelected', 'cycle', 'all', 'any', 'not'].includes(condition.condition.op)) return !publiclyEnabled(state, condition.condition)
  return true
}

function constantValue(state: GameState, ownerId: string | undefined, key: string): unknown {
  const player = state.players.find((entry) => entry.id === ownerId)
  const definition = player ? roleOf(state, player) : undefined
  return state.rules.scenario.roleOverrides[definition?.id ?? '']?.[key] ?? definition?.constants.find((entry) => entry.key === key)?.default
}

function numericValue(state: GameState, value: Extract<Effect, { type: 'modifyVotesReceived' }>['value'], context: EventContext): number {
  if (typeof value === 'number') return value
  return select(state, value.count, context).length * (value.multiplier ?? 1) + (value.add ?? 0)
}

function abilityOwners(state: GameState, trigger: AbilityDefinition['trigger']): Array<{ owner: PlayerState; ability: AbilityDefinition }> {
  const result: Array<{ owner: PlayerState; ability: AbilityDefinition }> = []
  state.players.forEach((owner) => {
    if (!owner.roleState.replacedBySpirit) roleOf(state, owner)?.abilities.filter((ability) => ability.trigger === trigger).forEach((ability) => result.push({ owner, ability }))
    activeStatuses(state, owner).flatMap((status) => status.abilities ?? []).filter((ability) => ability.trigger === trigger).forEach((ability) => result.push({ owner, ability }))
  })
  return result.sort((left, right) => (left.ability.order ?? 100) - (right.ability.order ?? 100) || left.ability.id.localeCompare(right.ability.id) || left.owner.id.localeCompare(right.owner.id))
}

function abilityIsAvailable(state: GameState, owner: PlayerState, ability: AbilityDefinition): boolean {
  const override = owner.abilityOverrides?.[ability.id]
  if (override?.status === 'spent') return false
  if (override?.status === 'locked' && (override.unlockCycle === undefined || state.cycle < override.unlockCycle)) return false
  return !(ability.once === 'game' && owner.roleState[`ability-used:${ability.id}`])
}

export function playerLabel(state: GameState, id: string): string { return state.players.find((player) => player.id === id)?.name ?? state.rules.roles.find((role) => role.id === id)?.meta.name ?? roleName(id) }

function formatList(items: string[]): string {
  if (items.length < 2) return items[0] ?? ''
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`
}

function possibleSpiritRoles(state: GameState): RoleDefinition[] {
  const possible = new Set(state.setup.publicRoles.filter((range) => range.max > 0).map((range) => range.roleId))
  return state.rules.roles.filter((role) => possible.has(role.id) && role.categories.includes('Status') && role.traits.includes(TRAIT.spirit))
}

function killPlayer(state: GameState, playerId: string, cause: string, context: EventContext, options: { timing?: 'now' | 'next-morning'; reportAsNightDeath?: boolean; spiritEligible?: boolean } = {}) {
  const timing = options.timing ?? 'now'
  const player = state.players.find((item) => item.id === playerId)
  if (!player?.alive || state.pendingDeaths.some((entry) => entry.playerId === playerId && entry.timing === timing)) return
  if (timing === 'next-morning') {
    state.pendingDeaths.push({ playerId, cause, timing, sourceDeathPlayerId: context.event.targetId, reportAsNightDeath: options.reportAsNightDeath, spiritEligible: options.spiritEligible })
    trace(state, 'Delayed death', `${player.name} will die next morning if the original death remains.`, [cause], context.event.id)
    return
  }
  const wasCorrupt = hasTrait(state, playerId, TRAIT.corrupt)
  player.alive = false
  const deathMetadata = (state.facts.deathMetadata && typeof state.facts.deathMetadata === 'object' ? state.facts.deathMetadata : {}) as Record<string, unknown>
  deathMetadata[playerId] = { cause, wasCorrupt, roleId: player.roleId, faction: factionOf(state, player) }
  state.facts.deathMetadata = deathMetadata
  if (cause !== 'Burned' && hasTrait(state, player.id, TRAIT.possessed) && !roleOf(state, player)?.abilities.some(ability => ability.trigger === 'death.resolved')) {
    player.roleState.transferPending = true
  }
  const spiritRolesAvailable = possibleSpiritRoles(state).length > 0
  if (options.spiritEligible !== false && spiritRolesAvailable && !hasTrait(state, playerId, TRAIT.spirit) && !state.pendingSpiritAssignments.includes(playerId)) state.pendingSpiritAssignments.push(playerId)
  const nightDeaths = Array.isArray(state.facts.nightDeaths) ? state.facts.nightDeaths as string[] : []
  if (phasePeriod(state) === 'night' || options.reportAsNightDeath) state.facts.nightDeaths = [...new Set([...nightDeaths, playerId])]
  const event = emit(state, 'death.resolved', `${player.name} died: ${cause}.`, 'moderator', { targetId: playerId, data: { cause } })
  dispatch(state, 'death.resolved', { event, chosen: [], prevented: false })
}

type ResolvedAttackModifiers = Required<Pick<AttackModifiers, 'guardable' | 'healable' | 'protectable' | 'notifyTargetOnHit'>>

function resolvedAttackModifiers(modifiers: AttackModifiers | undefined, defaults: ResolvedAttackModifiers): ResolvedAttackModifiers {
  return {
    guardable: modifiers?.guardable ?? defaults.guardable,
    healable: modifiers?.healable ?? defaults.healable,
    protectable: modifiers?.protectable ?? modifiers?.witchProtectable ?? defaults.protectable,
    notifyTargetOnHit: modifiers?.notifyTargetOnHit ?? defaults.notifyTargetOnHit,
  }
}

/** Resolve a direct kill as an attack-like event when its definition opts into
 * modifiers. This keeps immediate effects (such as Assassin) immediate while
 * allowing declarative redirects and protections to observe them. */
function resolveImmediateKill(state: GameState, targetId: string, cause: string, context: EventContext, options: { timing?: 'now' | 'next-morning'; reportAsNightDeath?: boolean; spiritEligible?: boolean } = {}, modifiers: AttackModifiers = {}) {
  const resolved = resolvedAttackModifiers(modifiers, { guardable: false, healable: false, protectable: false, notifyTargetOnHit: false })
  const visited = new Set<string>()
  let finalTargetId = targetId
  let preventionAllowed = true
  let outcome: EventContext = { event: context.event, chosen: [], prevented: false }
  while (true) {
    const target = state.players.find((player) => player.id === finalTargetId)
    if (!target?.alive) return
    if (visited.has(finalTargetId)) {
      const prevented = emit(state, 'kill.prevented', `${cause} kill was prevented because its redirections formed a cycle.`, 'moderator', { targetId: finalTargetId, actorId: context.ownerId, data: { cause, reason: 'Redirection cycle', ...resolved } })
      dispatch(state, 'kill.prevented', { event: prevented, chosen: [], prevented: false })
      return
    }
    visited.add(finalTargetId)
    const attempt = emit(state, 'kill.attempted', `${cause} kill attempted on ${target.name}.`, 'moderator', { targetId: finalTargetId, actorId: context.ownerId, data: { cause, attackType: cause, redirectionDepth: visited.size - 1, ...resolved } })
    const blocked = preventionAllowed && resolved.protectable ? consumeProtection(state, finalTargetId, cause)?.name : undefined
    if (blocked) {
      const prevented = emit(state, 'kill.prevented', `${cause} kill on ${target.name} prevented: ${blocked}.`, 'moderator', { targetId: finalTargetId, actorId: context.ownerId, data: { cause, reason: blocked, ...resolved } })
      dispatch(state, 'kill.prevented', { event: prevented, chosen: [], prevented: false })
      return
    }
    outcome = preventionAllowed ? dispatch(state, 'kill.attempted', { event: attempt, chosen: [], prevented: false }) : { event: attempt, chosen: [], prevented: false }
    if (outcome.prevented) {
      const prevented = emit(state, 'kill.prevented', `${cause} kill on ${target.name} prevented: ${outcome.preventReason}.`, 'moderator', { targetId: finalTargetId, actorId: context.ownerId, data: { cause, reason: outcome.preventReason, ...resolved } })
      dispatch(state, 'kill.prevented', { event: prevented, chosen: [], prevented: false })
      return
    }
    if (!outcome.redirect) break
    const redirectedFrom = finalTargetId
    finalTargetId = outcome.redirect.targetId
    const redirected = emit(state, 'kill.redirected', `${cause} kill retargeted from ${target.name} to ${playerLabel(state, finalTargetId)}: ${outcome.redirect.reason}.`, 'moderator', { targetId: finalTargetId, actorId: context.ownerId, data: { cause, redirectedFrom, reason: outcome.redirect.reason, ...resolved } })
    dispatch(state, 'kill.redirected', { event: redirected, chosen: [], prevented: false })
    preventionAllowed = outcome.redirect.preventable
  }
  const finalTarget = state.players.find((player) => player.id === finalTargetId)
  if (!finalTarget?.alive) return
  if (resolved.notifyTargetOnHit && resolved.healable && phasePeriod(state) === 'night') {
    const hit = emit(state, 'attack.hit', `${finalTarget.name} was hit; tap them before after-attack actions.`, 'moderator', { targetId: finalTargetId, actorId: context.ownerId, data: { attackType: cause, ...resolved } })
    dispatch(state, 'attack.hit', { event: hit, chosen: [], prevented: false })
    const pending = Array.isArray(state.facts.pendingTapTargets) ? state.facts.pendingTapTargets as string[] : []
    state.facts.pendingTapTargets = [...new Set([...pending, finalTargetId])]
  }
  // Keep the originating event as the delayed-death dependency. A redirect
  // changes who is killed, not which death-triggered effect caused the kill.
  killPlayer(state, finalTargetId, cause, { ...outcome, event: context.event }, options)
}

function infect(state: GameState, player: PlayerState) {
  if (!player.alive || [TRAIT.healer, TRAIT.undead, TRAIT.infectionImmune].some(trait => hasTrait(state, player.id, trait))) return false
  if (!hasTrait(state, player.id, TRAIT.infected)) {
    player.statuses.push({ id: 'wherewolf.darkest-night.status.infected', name: 'Infected', traits: [TRAIT.infected], appliedCycle: state.cycle, duration: 'permanent' })
    trace(state, 'Infection', `${player.name} is infected.`)
  }
  return true
}

function resolveInfection(state: GameState) {
  const seats = state.players
  for (const [index, player] of seats.entries()) {
    if (!player.roleState.spreadInfection) continue
    delete player.roleState.spreadInfection
    for (const offset of [-1, 1]) infect(state, seats[(index + offset + seats.length) % seats.length])
  }
  const living = seats.filter(player => player.alive)
  if (!living.length || living.filter(player => hasTrait(state, player.id, TRAIT.infected)).length * 2 < living.length) return
  const event = emit(state, 'morning.beforeVictory', 'At least half of the surviving players are infected.')
  for (const player of living) {
    if (!hasTrait(state, player.id, TRAIT.undead)) killPlayer(state, player.id, 'Infection', { event, chosen: [], prevented: false }, { reportAsNightDeath: true })
  }
  if (!seats.some(player => player.alive)) finalizeVictory(state, { type: 'infection', reason: 'No one survived the infection.' })
}

function answer(state: GameState, subject: string, value: string, tone: Answer['tone'], items?: string[]) {
  state.pendingAnnouncements.push({
    message: `${subject}: ${value}`, category: 'Private result', visibility: 'moderator',
    answers: [{ subject, value, tone, items: items?.length ? items : undefined }],
  })
}

function applyEffect(state: GameState, effect: Effect, context: EventContext): string {
  const targets = 'targets' in effect ? select(state, effect.targets, context) : []
  if (effect.type === 'inspectTrait' || effect.type === 'inspectFaction' || effect.type === 'inspectStatus') {
    const checker = state.players.find(player => player.id === context.ownerId)
    if (checker && targets.some(id => hasTrait(state, id, TRAIT.pestilent)) && infect(state, checker)) {
      checker.roleState.spreadInfection = true
    }
  }
  switch (effect.type) {
    case 'inspectTrait':
    case 'inspectFaction': {
      const statuses = context.ownerId ? activeStatuses(state, state.players.find(player => player.id === context.ownerId)!) : []
      const negative = statuses.some(status => status.data?.forceNegativeInformation)
      const inverted = statuses.some(status => status.data?.invertInformation)
      targets.forEach(id => {
        const immune = hasTrait(state, context.ownerId, TRAIT.mystic) && hasTrait(state, id, TRAIT.littleFolk)
        const matches = effect.type === 'inspectTrait' ? hasTrait(state, id, effect.trait)
          : factionOf(state, state.players.find(player => player.id === id)!) === effect.faction
        const result = !negative && (inverted !== matches)
        const tone = effect.type === 'inspectFaction' ? 'positive' : effect.trait === TRAIT.corrupt ? 'danger'
          : effect.trait === TRAIT.mystic ? 'mystic' : 'information'
        answer(state, playerLabel(state, id), immune ? 'NO RESULT' : result ? effect.positive : effect.negative,
          immune || !result ? 'neutral' : tone)
        if (effect.rememberAs && !immune) state.facts[effect.rememberAs] = result
      })
      return effect.type === 'inspectFaction' ? 'faction information recorded' : `inspected ${targets.map(id => playerLabel(state, id)).join(', ')}`
    }
    case 'inspectStatus': {
      targets.forEach((id) => {
        const player = state.players.find((item) => item.id === id)
        const status = player ? activeStatuses(state, player).find((entry) => entry.id === effect.status) : undefined
        const forcedNegative = Boolean(context.ownerId && activeStatuses(state, state.players.find((entry) => entry.id === context.ownerId)!).some((entry) => entry.data?.forceNegativeInformation))
        answer(state, playerLabel(state, id), status && !forcedNegative ? effect.positive ?? status.name : effect.negative, status && !forcedNegative ? 'danger' : 'neutral')
      })
      return 'status information recorded'
    }
    case 'learnRolesAbsent': {
      const names = context.chosen.map((id) => state.rules.roles.find((role) => role.id === id)?.meta.name ?? id)
      // Prepared information is displayed alongside the wake-up instruction.
      if (!context.event.data?.preparedInformation) answer(state, 'Absent roles', names.join(', '), 'information', names)
      return `learned absent roles: ${names.join(', ')}`
    }
    case 'learnRoleIdentity': {
      const matches = state.players.filter((player) => player.roleId === effect.roleId).map((player) => player.name)
      answer(state, playerLabel(state, effect.roleId), matches.join(', ') || 'not in play', matches.length ? 'information' : 'neutral', matches); return 'role identity revealed'
    }
    case 'learnRolePresence': {
      const present = state.players.some((player) => player.roleId === effect.roleId)
      answer(state, playerLabel(state, effect.roleId), present ? 'present' : 'absent', present ? 'positive' : 'neutral'); return `role presence: ${present}`
    }
    case 'learnFactionMembers': {
      if (effect.wake && context.ownerId) queueModeratorStep(state, `Wake ${playerLabel(state, context.ownerId)}`, effect.wake.instruction)
      const grouped = Boolean(context.participantIds?.length)
      const members = state.players.filter((player) => player.alive && factionOf(state, player) === effect.faction && (grouped || player.id !== context.ownerId)).map((player) => player.name)
      answer(state, effect.wake?.message ?? (grouped ? 'Present together' : 'Known allies'), members.join(', ') || 'none', 'information', members); return `learned ${effect.faction} members`
    }
    case 'learnPlayers': {
      const names = targets.map((id) => playerLabel(state, id))
      answer(state, effect.label, names.join(', ') || 'none', 'information', names)
      return `${effect.label}: ${names.join(', ') || 'none'}`
    }
    case 'learnCount': {
      answer(state, effect.label, String(targets.length), 'information')
      return `${effect.label}: ${targets.length}`
    }
    case 'learnPresence': {
      const present = targets.length > 0
      answer(state, effect.label, present ? 'present' : 'absent', present ? 'positive' : 'neutral')
      return `${effect.label}: ${present ? 'present' : 'absent'}`
    }
    case 'conditional': {
      const branch = conditionMatches(state, effect.condition, context) ? effect.effects : effect.otherwise ?? []
      return branch.map((child) => applyEffect(state, child, context)).join('; ') || 'condition had no effect'
    }
    case 'addStatus': {
      const protectionBlocked = Boolean(context.ownerId && effect.status.traits?.includes('wherewolf.core.status.attack-protection') && activeStatuses(state, state.players.find((player) => player.id === context.ownerId)!).some((status) => status.data?.blockProtection))
      if (protectionBlocked) return 'protection failed'
      if (effect.status.id === 'wherewolf.darkest-night.status.shapeshifted' && state.players.some(p => p.alive && hasTrait(state, p.id, TRAIT.newsgiver))) {
        state.pendingAnnouncements.push({ visibility: 'public', category: 'Newsgiver', message: 'The Shapeshifter has become a Werewolf.' })
      }
      targets.forEach((id) => {
        const player = state.players.find((item) => item.id === id); if (!player) return
        if (effect.status.traits?.includes('wherewolf.core.status.attack-protection') && hasTrait(state, context.ownerId, TRAIT.mystic) && hasTrait(state, id, TRAIT.littleFolk)) return
        player.statuses = player.statuses.filter((status) => status.id !== effect.status.id)
        player.statuses.push({ ...clone(effect.status), duration: effect.duration ?? 'permanent', appliedCycle: state.cycle, sourcePlayerId: context.ownerId })
      }); return `added ${effect.status.name}`
    }
    case 'removeStatus': targets.forEach((id) => { const player = state.players.find((item) => item.id === id); if (player) player.statuses = player.statuses.filter((status) => status.id !== effect.status) }); return `removed ${effect.status}`
    case 'preventEvent': context.prevented = true; context.preventReason = effect.reason; return `prevented event: ${effect.reason}`
    case 'redirectEvent': {
      const targetId = targets[0]; if (targetId) context.redirect = { targetId, reason: effect.reason, preventable: effect.preventable !== false }
      return targetId ? `redirected to ${playerLabel(state, targetId)}` : 'no legal redirect target'
    }
    case 'queueAttack': {
      const modifiers = resolvedAttackModifiers({ ...effect.modifiers, notifyTargetOnHit: effect.modifiers?.notifyTargetOnHit ?? effect.notifyTargetOnHit, healable: effect.modifiers?.healable ?? effect.healable }, { guardable: true, healable: false, protectable: true, notifyTargetOnHit: false })
      targets.forEach(targetId => {
        const attack = { id: `attack-${state.events.length}-${targetId}`, actorId: context.ownerId, targetId, type: effect.attackType, modifiers }
        if (attack.type === 'undead-backlash') {
          resolveAttack(state, attack)
          if (hasTrait(state, context.event.targetId, TRAIT.undeadHunter)) answer(state, playerLabel(state, context.event.targetId!), 'You were attacked.', 'information')
        } else state.attacks.push(attack)
      })
      return `queued ${effect.attackType} attack`
    }
    case 'kill': targets.forEach((id) => resolveImmediateKill(state, id, effect.cause, context, effect, effect.modifiers)); return `death effect: ${effect.cause}`
    case 'revive': targets.forEach((id) => {
      const player = state.players.find((item) => item.id === id); if (!player || player.alive) return
      player.statuses = player.statuses.filter(status => !status.traits?.includes(TRAIT.spirit) && status.id !== 'wherewolf.hidden-motives.status.known-spirit')
      delete player.roleState.transferPending
      delete player.roleState.replacedBySpirit
      state.pendingSpiritAssignments = state.pendingSpiritAssignments.filter(target => target !== id)
      player.alive = true; state.pendingDeaths = state.pendingDeaths.filter((death) => death.playerId !== id && death.sourceDeathPlayerId !== id)
      state.facts.nightDeaths = (state.facts.nightDeaths as string[] | undefined)?.filter((entry) => entry !== id) ?? []
      if (effect.limitKey && context.ownerId) state.players.find((item) => item.id === context.ownerId)!.roleState[effect.limitKey] = true
      emit(state, 'command', `${player.name} was revived.`, 'moderator', { targetId: id, actorId: context.ownerId, data: { effect: 'revive' } })
    }); return `revived ${targets.map((id) => playerLabel(state, id)).join(', ')}`
    case 'transformRole': {
      const nextRoleId = typeof effect.roleId === 'string' ? effect.roleId : context.chosen[0]
      const transformedRole = state.rules.roles.find(role => role.id === nextRoleId)
      if (!transformedRole) return 'no valid transformation role selected'
      const policy = defaultFactionPolicy(state.setup, transformedRole, state.rules.roles)
      for (const id of targets) {
        const player = state.players.find(item => item.id === id)
        if (!player) continue
        player.roleId = transformedRole.id
        if (transformedRole.traits.includes(TRAIT.possessed)) {
          const source = state.players.find(entry => entry.id === context.event.targetId)
          if (source) delete source.roleState.transferPending
        }
        if (transformedRole.traits.includes(TRAIT.undead)) {
          player.statuses = player.statuses.filter(status => !status.traits?.includes(TRAIT.infected))
          delete player.roleState.spreadInfection
          if (context.ownerId) answer(state, player.name, `Your new role is ${transformedRole.meta.name}. Your leader is ${playerLabel(state, context.ownerId)}.`, 'information')
        }
        player.factionOverride = policy.faction === transformedRole.faction ? undefined : policy.faction
        player.factionWinScope = policy.winScope
        player.abilityOverrides = {}
      }
      return `transformed role to ${transformedRole.meta.name}`
    }
    case 'changeFaction': targets.forEach((id) => { const player = state.players.find((item) => item.id === id); if (player) { player.factionOverride = effect.faction; player.factionWinScope = effect.winScope ?? 'exact' } }); return `changed faction to ${effect.faction}`
    case 'linkRelationship': targets.forEach((id) => {
      if (!context.ownerId) return
      state.relationships = state.relationships.filter((rel) => !(rel.from === context.ownerId && rel.type === effect.relationship))
      state.relationships.push({ type: effect.relationship, from: context.ownerId, to: id })
      if (effect.reciprocal) state.relationships.push({ type: effect.reciprocal, from: id, to: context.ownerId })
    }); return `linked relationship with ${targets.map((id) => playerLabel(state, id)).join(', ')}`
    case 'modifyVotesReceived': {
      const value = context.voteValue ?? 0
      const modifier = numericValue(state, effect.value, context)
      let result = effect.operation === 'multiply' ? value * modifier : effect.operation === 'add' ? value + modifier : modifier
      result = effect.rounding === 'ceil' ? Math.ceil(result) : effect.rounding === 'floor' ? Math.floor(result) : effect.rounding === 'round' ? Math.round(result) : result
      context.voteValue = Math.max(0, result); return `votes ${value} → ${Math.max(0, result)}`
    }
    case 'forceBallot': {
      const forced = Array.isArray(state.facts.forcedBallot) ? state.facts.forcedBallot as string[] : []
      state.facts.forcedBallot = [...new Set([...forced, ...targets])]
      return `forced onto Ballot: ${targets.map((id) => playerLabel(state, id)).join(', ')}`
    }
    case 'grantExtraVotes': {
      const key = `extraVotes:${effect.vote}:${state.cycle}`
      state.facts[key] = Number(state.facts[key] ?? 0) + numericValue(state, effect.amount, context)
      return `added ${numericValue(state, effect.amount, context)} expected ${effect.vote} votes`
    }
    case 'suppressAction': {
      targets.forEach((id) => {
        const player = state.players.find((item) => item.id === id); if (!player) return
        player.statuses.push({ id: `wherewolf.core.status.suppress-${effect.trigger}-${state.cycle}`, name: 'Action suppressed', duration: effect.duration ?? (effect.trigger === 'day.action' ? 'day' : 'night'), appliedCycle: state.cycle, sourcePlayerId: context.ownerId, data: { suppressTrigger: effect.trigger } })
      })
      return `suppressed ${effect.trigger}`
    }
    case 'replaceQualifiedCandidate': {
      const guarded = select(state, effect.guarded, context)[0], replacement = select(state, effect.replacement, context)[0]
      if (guarded && replacement && context.ballot?.includes(guarded)) context.ballot = context.ballot.map((id) => id === guarded ? replacement : id)
      return guarded && replacement ? `${playerLabel(state, guarded)} replaced by ${playerLabel(state, replacement)}` : 'no ballot substitution'
    }
    case 'allowCandidateVote': return 'candidate may vote'
    case 'announce': state.pendingAnnouncements.push({ message: effect.message, category: effect.category ?? 'Announcement', visibility: effect.visibility }); return effect.message
    case 'setState': if (context.ownerId) state.players.find((item) => item.id === context.ownerId)!.roleState[effect.key] = effect.value; return `set ${effect.key}`
    case 'incrementState': if (context.ownerId) { const player = state.players.find((item) => item.id === context.ownerId)!; player.roleState[effect.key] = Number(player.roleState[effect.key] ?? 0) + effect.amount }; return `incremented ${effect.key}`
    case 'setStateCount': if (context.ownerId) state.players.find((item) => item.id === context.ownerId)!.roleState[effect.key] = targets.length; return `set ${effect.key} to ${targets.length}`
    case 'personalWin': targets.forEach((id) => { if (!state.personalWinners.some((winner) => winner.playerId === id)) state.personalWinners.push({ playerId: id, reason: effect.reason }) }); return `personal victory: ${effect.reason}`
    case 'personalLose': targets.forEach((id) => { if (!state.personalLosers.some((loser) => loser.playerId === id)) state.personalLosers.push({ playerId: id, reason: effect.reason }) }); return `personal loss: ${effect.reason}`
    case 'endGame': {
      finalizeVictory(state, { faction: effect.winningFaction, trait: effect.winningTrait, reason: effect.reason, type: 'ability' })
      return `game ended: ${effect.reason}`
    }
    case 'cancelNext': {
      if (effect.event === 'burn') state.facts.cancelBurnCycle = state.cycle + 1
      else if (effect.duration === 'next-night') state.facts.cancelShadowAttackCycle = state.cycle + 1
      else state.facts.cancelNextShadowAttack = true
      return `scheduled ${effect.event} cancellation`
    }
    case 'noop': return effect.message ?? 'no effect'
  }
}

function dispatch(state: GameState, trigger: AbilityDefinition['trigger'], context: Omit<EventContext, 'ownerId'>): EventContext {
  let shared = context as EventContext
  abilityOwners(state, trigger).forEach(({ owner, ability }) => {
    if (['setup.action', 'day.action', 'night.action'].includes(trigger) && !['passive', 'status'].includes(ability.kind)) return
    if (!owner.alive && !ability.persistsAfterDeath && !(trigger === 'victory.check' || (context.event.targetId === owner.id && ['death.resolved', 'burn.resolved'].includes(trigger)))) return
    const scoped = { ...shared, ownerId: owner.id }
    if (!conditionMatches(state, ability.condition, scoped)) return
    const effects = ability.effects.map((effect) => applyEffect(state, effect, scoped))
    if (scoped.voteChanges && scoped.voteValue !== shared.voteValue) {
      const status = activeStatuses(state, owner).find(item => item.abilities?.includes(ability))
      const source = status?.name ?? roleOf(state, owner)?.meta.name
      scoped.voteChanges.push(`${source ? source + ' · ' : ''}${ability.name} (${shared.voteValue} → ${scoped.voteValue})`)
    }
    shared = { ...scoped, ownerId: undefined }
    trace(state, `${roleOf(state, owner)?.meta.name ?? 'Role'} · ${ability.name}`, `Reacted to ${trigger}.`, effects, context.event.id)
  })
  return shared
}

function overnightDeaths(state: GameState) {
  const deaths = (state.facts.nightDeaths as string[] | undefined) ?? []
  return deaths.filter(id => state.players.some(player => player.id === id && !player.alive))
}

function targetCandidates(state: GameState, actor: PlayerState, ability: AbilityDefinition): string[] {
  if (ability.effects.some((effect) => effect.type === 'learnRolesAbsent')) {
    return absentRoleCandidates(state.setup, state.rules.roles)
  }
  if (ability.target?.tonightOnly || ability.effects.some(effect => effect.type === 'revive')) {
    return overnightDeaths(state)
  }
  if (!ability.target) return []
  const event = { id: '', sequence: 0, type: ability.trigger, cycle: state.cycle, phaseId: state.phaseId, visibility: 'moderator', message: '' } as GameEvent
  let candidates = select(state, ability.target.selector, { event, ownerId: actor.id, chosen: [], prevented: false })
  if (ability.target.selector.kind === 'publicPossibleRoles') candidates = candidates.filter((id) => id !== actor.roleId && !state.rules.roles.find((role) => role.id === id)?.categories.includes('Status'))
  if (ability.target.ballotOnly) candidates = candidates.filter(id => state.ballot.includes(id))
  if (ability.target.excludePreviousStatus) candidates = candidates.filter(id => !state.players.find(p => p.id === id)?.statuses.some(status => status.id === ability.target?.excludePreviousStatus && status.appliedCycle === state.cycle - 1))
  if (ability.target.excludeSelf) candidates = candidates.filter((id) => id !== actor.id)
  if (ability.target.excludeTraits?.length) candidates = candidates.filter((id) => !ability.target!.excludeTraits!.some((trait) => hasTrait(state, id, trait)))
  return candidates
}

function preparedAbsentRoles(state: GameState, actor: PlayerState, ability: AbilityDefinition) {
  if (ability.trigger !== 'setup.action' || ability.kind !== 'active' || !ability.effects.some(effect => effect.type === 'learnRolesAbsent')) return undefined
  // Older saved games have no prepared choice and retain their existing night-time selection.
  return state.setup.absentRoleSelections?.[actor.roleId]?.[ability.id]
}

export function abilityStatus(state: GameState, owner: PlayerState, ability: AbilityDefinition) {
  if (!abilityIsAvailable(state, owner, ability)) {
    const override = owner.abilityOverrides?.[ability.id]
    return override?.status === 'locked' ? `Locked until round ${override.unlockCycle}` : 'Spent'
  }
  if ((ability.activeFromNight ?? 0) > state.cycle) return `From night ${ability.activeFromNight}`
  const canActWhileDead = !owner.alive && eligibleVoter(state, owner) && activeStatuses(state, owner).some(status => status.traits?.includes(TRAIT.spirit) && status.abilities?.includes(ability))
  const suppressed = activeStatuses(state, owner).some((status) => status.data?.suppressTrigger === ability.trigger && status.appliedCycle === state.cycle)
  const event = { id: '', sequence: 0, type: ability.trigger, cycle: state.cycle, phaseId: state.phaseId, visibility: 'moderator', message: '' } as GameEvent
  const condition = conditionMatches(state, ability.condition, { event, ownerId: owner.id, chosen: [], prevented: false })
  if (!owner.alive && !canActWhileDead) return 'Inactive'
  if (suppressed) return 'Suppressed'
  if (!condition || !publicRequirementsMet(ability.publicRequirements, state.setup, state.rules.roles)) return 'Conditions unmet'
  return 'Available'
}

function actionKey(state: GameState, actorId: string, abilityId: string): string { return `${state.pipeline}:${state.cycle}:${state.phaseId}:${actorId}:${abilityId}` }

function eligibleActions(state: GameState): Array<{ actor: PlayerState; ability: AbilityDefinition }> {
  const phase = currentPhase(state)
  if (!phase || phase.type !== 'role-actions') return []
  const order = phase.trigger === 'night.action' ? effectiveNightOrder(state) : []
  return abilityOwners(state, phase.trigger).filter(({ owner, ability }) => {
    if (ability.kind !== 'active' && ability.kind !== 'shared-faction') return false
    const barrierMatches = !phase.dependencyBarrier || (phase.dependencyBarrier === 'after-attack-resolution' ? ability.dependencyBarrier === 'after-attack-resolution' : ability.dependencyBarrier !== 'after-attack-resolution')
    return barrierMatches && (!phase.abilityIds || phase.abilityIds.includes(ability.id)) && abilityStatus(state, owner, ability) === 'Available'
  }).sort((left, right) => {
    const a = order.indexOf(left.ability.id), b = order.indexOf(right.ability.id)
    return (a < 0 ? 9999 : a) - (b < 0 ? 9999 : b) || (left.ability.order ?? 100) - (right.ability.order ?? 100)
  }).map(({ owner, ability }) => ({ actor: owner, ability }))
}

function activeActions(state: GameState): Array<{ actor: PlayerState; ability: AbilityDefinition }> {
  const deduplicated = new Set<string>()
  return eligibleActions(state).filter(({ ability }) => {
    const groupKey = ability.simultaneous?.id ? `simultaneous:${ability.simultaneous.id}` : ability.kind === 'shared-faction' ? `shared:${ability.id}` : undefined
    if (!groupKey) return true
    if (deduplicated.has(groupKey)) return false
    deduplicated.add(groupKey); return true
  })
}

type ScheduledAction = { anchor?: ScheduledAction; actor?: PlayerState; ability: AbilityDefinition; role: RoleDefinition; callOnly: boolean; key: string }

function callKey(state: GameState, ability: AbilityDefinition): string { return `${state.pipeline}:${state.cycle}:${state.phaseId}:call:${ability.simultaneous?.id ?? ability.id}` }

function spokenAction(ability: AbilityDefinition): string {
  const phrase = (ability.callout?.trim() || ability.name.trim()).replace(/[.!?]+$/, '')
  const lower = phrase ? phrase[0].toLowerCase() + phrase.slice(1) : 'perform the role action'
  // Make the choice explicit when reading inspection prompts to the table.
  if (lower.startsWith('check ')) return lower.replace(/^check (a (?:dead |living )?player) for /, 'pick $1 to check for ')
  return /^(ask|choose|commune|count|create|decide|give|interrupt|learn|meet|pick|place|protect|raise|read|recruit|review|show|tell|wake)\b/i.test(phrase) ? lower : `perform ${lower}`
}

function readAloudCall(callName: string, ability: AbilityDefinition): string {
  return ability.wakeGroup?.call ?? `${callName}, please wake up and ${spokenAction(ability)}.`
}

function displayActionName(name: string): string {
  return name.replace(/^N0(?=\s|$)/, 'Night 0')
}

function moderatorInstructions(ability: AbilityDefinition): string {
  const instructions = ability.instructions?.trim().replace(/^Wake\b[^.!?]*[.!?]\s*/i, '')
  return instructions || `Have them ${spokenAction(ability)}.`
}

function previewContext(state: GameState, actor: PlayerState, ability: AbilityDefinition): EventContext {
  const previewEvent: GameEvent = {
    id: 'private-information-preview', sequence: 0, type: ability.trigger, cycle: state.cycle, phaseId: state.phaseId,
    actorId: actor.id, visibility: 'moderator', message: '',
  }
  return { event: previewEvent, ownerId: actor.id, chosen: [], prevented: false }
}

function privateInformationFor(state: GameState, actor: PlayerState, ability: AbilityDefinition, context: EventContext): PrivateInformationItem[] {
  const visibleEffects = (effects: Effect[]): Effect[] => effects.flatMap((effect) => {
    if (effect.type !== 'conditional') return [effect]
    return visibleEffects(conditionMatches(state, effect.condition, context) ? effect.effects : effect.otherwise ?? [])
  })
  // Targeted checks reveal their answer after the moderator selects a player.
  const items = visibleEffects(ability.target && ability.effects.some(effect => effect.type.startsWith('inspect')) ? [] : ability.effects).flatMap((effect): PrivateInformationItem[] => {
    if (effect.type === 'learnRoleIdentity') {
      const role = state.rules.roles.find((entry) => entry.id === effect.roleId)
      const players = state.players.filter((player) => player.roleId === effect.roleId)
      return [{ label: role?.meta.name ?? technicalLabel(effect.roleId), value: players.map((player) => player.name).join(', ') || 'NOT IN PLAY', status: players.length ? 'in-play' : 'not-in-play', playerIds: players.map((player) => player.id) }]
    }
    if (effect.type === 'learnRolePresence') {
      const role = state.rules.roles.find((entry) => entry.id === effect.roleId)
      const present = state.players.some((player) => player.roleId === effect.roleId)
      return [{ label: role?.meta.name ?? technicalLabel(effect.roleId), value: present ? 'PRESENT' : 'NOT IN PLAY', status: present ? 'in-play' : 'not-in-play' }]
    }
    if (effect.type === 'learnFactionMembers') {
      if (ability.simultaneous && context.participantIds?.length) return []
      const players = state.players.filter((player) => player.alive && factionOf(state, player) === effect.faction && player.id !== actor.id)
      return [{ label: 'KNOWN TEAM MEMBERS', value: players.map((player) => player.name).join(', ') || 'NONE', status: players.length ? 'information' : 'not-in-play', playerIds: players.map((player) => player.id) }]
    }
    if (effect.type === 'learnPlayers') {
      if (ability.simultaneous && context.participantIds?.length) return []
      const ids = select(state, effect.targets, context)
      return [{ label: effect.label.toUpperCase(), value: ids.map((id) => playerLabel(state, id)).join(', ') || 'NONE', status: ids.length ? 'information' : 'not-in-play', playerIds: ids }]
    }
    if (effect.type === 'learnCount') {
      const count = select(state, effect.targets, context).length
      return [{ label: effect.label.toUpperCase(), value: String(count), status: 'information' }]
    }
    if (effect.type === 'learnPresence') {
      const present = select(state, effect.targets, context).length > 0
      return [{ label: effect.label.toUpperCase(), value: present ? 'PRESENT' : 'ABSENT', status: present ? 'in-play' : 'not-in-play' }]
    }
    return []
  })
  const configured = ability.privateInformation?.flatMap((information): PrivateInformationItem[] => {
    const value = state.setup.roleOptions?.[actor.roleId]?.[information.optionKey]
    return value === undefined ? [] : [{ label: information.label, value: String(value), status: 'information' }]
  }) ?? []
  return [...items, ...configured]
}

function scheduledActions(state: GameState): ScheduledAction[] {
  const phase = currentPhase(state)
  if (!phase || phase.type !== 'role-actions') return []
  const actual = activeActions(state)
  const order = phase.trigger === 'night.action' ? effectiveNightOrder(state) : []
  const sort = (items: ScheduledAction[]) => items.sort((left, right) => {
    const a = order.indexOf(left.ability.id), b = order.indexOf(right.ability.id)
    return (a < 0 ? 9999 : a) - (b < 0 ? 9999 : b) || (left.ability.order ?? 100) - (right.ability.order ?? 100) || left.ability.id.localeCompare(right.ability.id)
  })
  const used = new Set<string>()
  const possibleAbilities = (phase.trigger === 'day.action' || state.setup.silentNight ? [] : state.setup.publicRoles.filter(range => range.max > 0)).flatMap((range) => {
    const role = state.rules.roles.find((entry) => entry.id === range.roleId)
    return role ? role.abilities.filter((ability) => ability.trigger === phase.trigger && (ability.kind === 'active' || ability.kind === 'shared-faction')).map((ability) => ({ role, ability })) : []
  }).filter(({ ability }) => {
    const barrierMatches = !phase.dependencyBarrier || (phase.dependencyBarrier === 'after-attack-resolution' ? ability.dependencyBarrier === 'after-attack-resolution' : ability.dependencyBarrier !== 'after-attack-resolution')
    return barrierMatches && publiclyEnabled(state, ability.condition) && publicRequirementsMet(ability.publicRequirements, state.setup, state.rules.roles) && (ability.activeFromNight ?? 0) <= state.cycle && (!phase.abilityIds || phase.abilityIds.includes(ability.id))
  })
  const possible = new Map<string, { role: RoleDefinition; ability: AbilityDefinition }>()
  possibleAbilities.forEach((entry) => possible.set(entry.ability.simultaneous?.id ?? entry.ability.id, entry))
  const result: ScheduledAction[] = []
  possible.forEach(({ role, ability }, group) => {
    const matches = actual.filter((entry) => (entry.ability.simultaneous?.id ?? entry.ability.id) === group)
    if (matches.length) matches.forEach((entry) => { used.add(`${entry.actor.id}:${entry.ability.id}`); result.push({ ...entry, role: roleOf(state, entry.actor) ?? role, callOnly: false, key: actionKey(state, entry.actor.id, entry.ability.id) }) })
    else if (!state.players.some(player => state.completedActions.includes(actionKey(state, player.id, ability.id)))) result.push({ role, ability, callOnly: true, key: callKey(state, ability) })
  })
  actual.filter((entry) => !used.has(`${entry.actor.id}:${entry.ability.id}`)).forEach((entry) => {
    const sourceRole = state.rules.roles.find((role) => role.abilities.some((ability) => ability.id === entry.ability.id)) ?? roleOf(state, entry.actor)
    if (sourceRole) result.push({ ...entry, role: sourceRole, callOnly: false, key: actionKey(state, entry.actor.id, entry.ability.id) })
  })
  const ordered = sort(result)
  if (phase.trigger !== 'night.action') return ordered
  // Reactions share the spoken call of each matching action and can be skipped independently.
  const reactions = ordered.filter(entry => entry.ability.turnDependency?.reaction && entry.actor)
  return ordered.filter(entry => !entry.ability.turnDependency?.reaction).flatMap(anchor => {
    const before = reactions.filter(entry => {
      const anchors = entry.ability.turnDependency!.anchors
      if (anchors.kind === 'abilityIds') return anchors.abilityIds.includes(anchor.ability.id)
      return anchor.ability.kind !== 'shared-faction' && anchor.role.traits.includes(anchors.trait)
    }).map(entry => ({ ...entry, anchor, key: `${entry.key}:before:${anchor.ability.id}` }))
    return [...before, anchor]
  })
}

function nextScheduledAction(state: GameState): ScheduledAction | undefined { return scheduledActions(state).find((entry) => !state.completedActions.includes(entry.key)) }

// Evaluate the remaining calls against the current players without simulating any choices.
export function remainingNightSteps(state: GameState): string[] {
  const phases = state.pipeline === 'setup' ? state.rules.scenario.setupPipeline : state.rules.scenario.cyclePipeline
  const steps: string[] = []
  for (let phaseIndex = state.phaseIndex; phaseIndex < phases.length; phaseIndex++) {
    const phase = phases[phaseIndex]
    if (phase.type === 'attack-resolution') steps.push(phase.label)
    if (phase.type !== 'role-actions' || phase.trigger === 'day.action') continue
    const preview = { ...state, phaseIndex, phaseId: phase.id }
    for (const entry of scheduledActions(preview)) {
      if (state.completedActions.includes(entry.key)) continue
      const { ability, role, actor } = entry
      const name = ability.wakeGroup?.label ?? ability.simultaneous?.label ?? role.meta.name
      const detail = entry.callOnly ? 'Call only' : ability.simultaneous ? displayActionName(ability.name) : actor?.name
      steps.push(detail ? `${name} · ${detail}` : name)
    }
  }
  return steps
}

function simultaneousActions(state: GameState, ability: AbilityDefinition): Array<{ actor: PlayerState; ability: AbilityDefinition }> {
  if (!ability.simultaneous) return []
  return eligibleActions(state).filter(({ ability: candidate }) => candidate.simultaneous?.id === ability.simultaneous?.id)
}

function candidateCanVote(state: GameState, id: string): boolean {
  const player = state.players.find((entry) => entry.id === id); if (!player) return false
  return hasTrait(state, id, TRAIT.ballotVoter) || abilityOwners(state, 'vote.beforeTally').some(({ owner, ability }) => owner.id === id && ability.effects.some((effect) => effect.type === 'allowCandidateVote'))
}

function eligibleVoter(state: GameState, player: PlayerState): boolean {
  if (!player.alive && !hasTrait(state, player.id, TRAIT.spirit)) return false
  return !activeStatuses(state, player).some((status) => {
    const blockedBy = String(status.data?.cannotVoteWhileRoleAlive ?? '')
    return blockedBy && state.players.some((candidate) => candidate.alive && candidate.roleId === blockedBy)
  })
}

function expectedVotes(state: GameState, candidates: string[], ballot: boolean): number {
  const kind = ballot ? 'ballot' : 'nomination'
  const base = state.players.filter((player) => eligibleVoter(state, player) && (!ballot || !candidates.includes(player.id) || candidateCanVote(state, player.id))).length
  return base + Number(state.facts[`extraVotes:${kind}:${state.cycle}`] ?? 0)
}

function pendingPossession(state: GameState) {
  // Resolve healing and resurrection before asking a dead player to pass on the role.
  if (phasePeriod(state) === 'night' || !state.players.some(player => player.alive)) return
  return state.players.find(player => !player.alive && player.roleState.transferPending)
}

export function availableCommand(state: GameState): PendingCommand {
  if (state.gameOver) {
    const factionNames = state.winningFactions.map((id) => factionDefinition(state, id)?.name ?? id.split('.').at(-1)).filter(Boolean)
    return { type: 'game-over', title: factionNames.length ? `${factionNames.join(' and ')} victory` : 'Game complete', winners: state.winners, factions: state.winningFactions }
  }
  const result = state.pendingAnnouncements.find((announcement) => announcement.visibility === 'moderator')
  if (result) return { type: 'advance', title: result.title ?? (result.category === 'Private result' ? 'Result' : result.category), description: result.message, privateResult: result.category === 'Private result', answers: result.answers, actionLabel: result.actionLabel, caption: result.caption, resolved: result.resolved, kind: result.kind, targetIds: result.targetIds }
  const possession = pendingPossession(state)
  if (possession) {
    return { type: 'choose', actorId: possession.id, abilityId: TRANSFER_POSSESSION, title: `${possession.name} · Pass on possession`,
      instructions: 'Ask the Possessed to choose a living player. Protection will block the transfer.',
      candidates: state.players.filter(player => player.alive).map(player => player.id), min: 1, max: 1, allowNone: false }
  }
  const spiritRoles = possibleSpiritRoles(state)
  const spiritTarget = spiritRoles.length > 0 && state.pendingSpiritAssignments.find((id) => {
    const player = state.players.find((item) => item.id === id)
    return player && !player.alive && !hasTrait(state, id, TRAIT.spirit)
  })
  if (spiritTarget) {
    return { type: 'choose', actorId: spiritTarget, abilityId: ASSIGN_SPIRIT_ABILITY, title: `${playerLabel(state, spiritTarget)} died`, instructions: 'Decide whether to give this player a Spirit role. If you assign one, show the player that role before play continues.', candidates: spiritRoles.map((role) => role.id), min: 0, max: 1, allowNone: true }
  }
  const phase = currentPhase(state)
  if (!phase) return { type: 'advance', title: 'Continue', description: 'Continue with the game.', actionLabel: 'Continue' }
  if (phase.type === 'role-actions') {
    const next = nextScheduledAction(state)
    if (!next) {
      if (state.pipeline === 'setup') return { type: 'advance', title: 'Night 0 complete', description: 'Ask everyone to wake up and begin the first day.', actionLabel: 'Begin Day 1' }
      if (phase.dependencyBarrier === 'after-attack-resolution') return { type: 'advance', title: 'The night is complete', description: 'Continue to the morning result.', actionLabel: 'Continue to morning' }
      return { type: 'advance', title: 'All active roles may sleep', description: 'All scheduled actions have been recorded. Continue to the night’s outcome.', actionLabel: 'Continue' }
    }
    const group = next.ability.wakeGroup
    const callName = group?.label ?? next.ability.simultaneous?.label ?? next.role.meta.name
    if (next.callOnly) {
      return { type: 'advance', title: `Call ${callName}`, caption: readAloudCall(callName, next.ability), description: 'Pause briefly for a response before continuing.', actionLabel: 'Continue night order' }
    }
    const actor = next.actor!
    const prepared = preparedAbsentRoles(state, actor, next.ability)
    let candidates = prepared ? [] : targetCandidates(state, actor, next.ability)
    const reaction = next.ability.turnDependency?.reaction
    if (next.anchor?.actor) {
      if (reaction === 'kill') candidates = [next.anchor.actor.id]
      if (reaction === 'recruit') candidates = [actor.id]
    }
    const absentEffect = next.ability.effects.find((effect) => effect.type === 'learnRolesAbsent')
    const minimum = prepared || !candidates.length ? 0
      : absentEffect?.type === 'learnRolesAbsent'
        ? typeof absentEffect.minimum === 'object' ? Number(constantValue(state, actor.id, absentEffect.minimum.constant)) : absentEffect.minimum
        : next.ability.target?.min ?? 0
    const maxFromStatus = next.ability.kind !== 'shared-faction' ? 0 : actor.statuses.map((status) => Number(status.data?.maxTargets ?? 0)).reduce((a, b) => Math.max(a, b), 0)
    const extraVotes = next.ability.effects.some(effect => effect.type === 'grantExtraVotes')
    const maximum = extraVotes ? Math.max(0, candidates.length - 1)
      : prepared ? 0
      : next.ability.target?.allowAll || absentEffect ? candidates.length
      : Math.max(next.ability.target?.max ?? minimum, maxFromStatus)
    const preview = previewContext(state, actor, next.ability)
    const silentWake = state.setup.silentNight && phase.trigger !== 'day.action' && !next.anchor
    const awakeIds = new Set(group
      ? group.members.flatMap(selector => select(state, selector, preview))
      : simultaneousActions(state, next.ability).map(entry => entry.actor.id))
    if (group || silentWake) awakeIds.add(actor.id)
    const participants = state.players.filter(player => awakeIds.has(player.id))
    const participantIds = participants.length ? participants.map(player => player.id) : undefined
    const information: PrivateInformationItem[] = [
      ...(prepared ? [{ label: 'Absent roles', value: formatList(prepared.map(id => playerLabel(state, id))), roleNames: prepared.map(id => playerLabel(state, id)), status: 'not-in-play' as const }] : []),
      ...privateInformationFor(state, actor, next.ability, { ...preview, participantIds }),
    ]
    const actionInstructions = prepared ? 'Tell this player the absent roles shown below, then let them go back to sleep.' : moderatorInstructions(next.ability)
    const firstReaction = next.anchor && !state.completedActions.includes(callKey(state, next.anchor.ability))
    const reactionInstructions = reaction === 'observe' ? actionInstructions
      : !next.anchor?.actor ? 'No Mystic answered. If the power was used, select the chosen player. Otherwise skip.'
      : reaction === 'recruit' ? 'The Mystic answered. Select the Guild Master to spend the power without recruiting, or skip.'
      : 'If the Assassin woke, select the answering Mystic. Otherwise skip.'
    const anchorName = next.anchor?.ability.kind === 'shared-faction' ? next.anchor.ability.name : next.anchor?.role.meta.name
    const wake = silentWake
      ? `Wake ${formatList(participants.map(participant => participant.name))}${participants.length > 1 ? ' together' : ''}`
      : undefined
    const instructions = next.anchor ? `During the ${anchorName} call. ${reactionInstructions}`
      : wake ? `${wake}. ${actionInstructions}` : actionInstructions
    const alreadyCalled = state.completedActions.includes(callKey(state, next.ability))
    const caption = state.setup.silentNight || phase.trigger === 'day.action' || alreadyCalled ? undefined
      : next.anchor ? firstReaction ? readAloudCall(anchorName!, next.anchor.ability) : undefined
      : readAloudCall(callName, next.ability)
    const actionName = displayActionName(next.ability.name)
    const title = group ? actionName : `${next.ability.simultaneous?.label ?? actor.name} · ${actionName}`
    return { type: 'choose', actorId: actor.id, abilityId: next.ability.id, title, instructions, wake, caption, candidates,
      min: minimum, max: maximum, allowNone: next.ability.target?.allowNone ?? minimum === 0, participantIds,
      participantLabel: next.ability.simultaneous?.label, information: information.length ? information : undefined }
  }
  if (phase.type === 'aggregate-vote') {
    const candidates = phase.vote === 'ballot' ? state.ballot.filter((id) => state.players.find((player) => player.id === id)?.alive) : state.players.filter((player) => player.alive).map((player) => player.id)
    return { type: 'vote', title: phase.label, candidates, expected: expectedVotes(state, candidates, phase.vote === 'ballot') }
  }
  if (phase.type === 'pause') return { type: 'advance', discussion: true, title: `Day ${state.cycle} discussion`, description: 'Let the village discuss. Continue when everyone is ready for the first vote.', actionLabel: 'Begin first vote' }
  return { type: 'advance', title: 'Continue', description: 'The rules are ready to apply the next result.', actionLabel: 'Continue' }
}

function advancePhase(state: GameState) {
  const phases = state.pipeline === 'setup' ? state.rules.scenario.setupPipeline : state.rules.scenario.cyclePipeline
  state.phaseIndex += 1
  if (state.phaseIndex >= phases.length) {
    if (state.pipeline === 'setup') { state.pipeline = 'cycle'; state.phaseIndex = 0; state.cycle = 1 }
    else { state.phaseIndex = 0; state.cycle += 1 }
  }
  state.phaseId = (state.pipeline === 'setup' ? state.rules.scenario.setupPipeline : state.rules.scenario.cyclePipeline)[state.phaseIndex]?.id ?? ''
  emit(state, 'phase.changed', `Now: ${currentPhase(state)?.label ?? state.phaseId}.`, 'moderator')
}

function tallyVote(state: GameState, raw: Record<string, number>, kind: VoteState['kind'], acceptInvalid = false) {
  const candidates = kind === 'ballot' ? state.ballot : state.players.filter((player) => player.alive).map((player) => player.id)
  if (kind === 'nomination') {
    const spy = state.players.find(player => player.alive && activeStatuses(state, player).some(status => status.id === 'wherewolf.hidden-motives.status.watching'))
    if (spy && !raw[spy.id]) throw new Error(`Include ${spy.name}’s required self-vote.`)
  }
  const expected = expectedVotes(state, candidates, kind === 'ballot')
  const entered = Object.values(raw).reduce((sum, value) => sum + Number(value || 0), 0)
  if (entered !== expected && !acceptInvalid) throw new Error(`Entered ${entered} votes; expected ${expected}. Recount or explicitly accept the invalid tally.`)
  if (entered !== expected) state.acceptedInvalidTallies += 1
  const adjustments: Record<string, string[]> = {}
  const effective: Record<string, number> = {}
  candidates.forEach((targetId) => {
    const event = emit(state, 'vote.beforeTally', `Tallying votes received by ${playerLabel(state, targetId)}.`, 'moderator', { targetId, data: { voteKind: kind, raw: raw[targetId] ?? 0 } })
    const target = state.players.find(player => player.id === targetId)!
    const voteChanges = activeStatuses(state, target).filter(status => status.data?.extraVoteReceived).map(status => `${status.name} (+1)`)
    const bonus = voteChanges.length
    const context = dispatch(state, 'vote.beforeTally', { event, chosen: [], prevented: false, voteValue: Number(raw[targetId] ?? 0) + bonus, voteChanges })
    if (voteChanges.length) adjustments[targetId] = voteChanges
    effective[targetId] = context.voteValue ?? Number(raw[targetId] ?? 0)
  })
  if (kind === 'ballot') {
    const signal = state.players.find(player => candidates.includes(player.id) && activeStatuses(state, player).some(status => status.id === 'wherewolf.hidden-motives.status.executioner'))
    if (signal) for (const id of candidates) if (id !== signal.id) {
      if (effective[id]) (adjustments[id] ??= []).push(`Executioner (${effective[id]} → 0)`)
      effective[id] = 0
    }
  }
  state.votes = { kind, candidates, raw: Object.fromEntries(candidates.map((id) => [id, Number(raw[id] ?? 0)])), effective, ...(Object.keys(adjustments).length ? { adjustments } : {}), expected, acceptedInvalid: entered !== expected }
  const tallied = emit(state, 'vote.afterTally', `${kind === 'ballot' ? 'Ballot' : 'First vote'} tally complete.`, 'moderator', {
    targets: candidates,
    data: { voteKind: kind, raw: state.votes.raw, effective: state.votes.effective, expected, entered, acceptedInvalid: entered !== expected },
  })
  dispatch(state, 'vote.afterTally', { event: tallied, chosen: candidates, prevented: false })
  trace(state, `${kind === 'ballot' ? 'Ballot' : 'First vote'} tally`, `${entered}/${expected} raw votes entered${entered !== expected ? ' — accepted invalid' : ''}.`, candidates.map((id) => `${playerLabel(state, id)} ${raw[id] ?? 0} → ${effective[id]}`))
}

function qualifyBallot(state: GameState) {
  const totals = state.votes?.effective ?? {}
  const forced = (Array.isArray(state.facts.forcedBallot) ? state.facts.forcedBallot as string[] : []).filter((id) => state.players.find((player) => player.id === id)?.alive)
  const ranked = Object.entries(totals).filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1])
  if (!ranked.length) { state.ballot = [...new Set(forced)]; delete state.facts.forcedBallot; return }
  const top = ranked[0][1], leaders = ranked.filter(([, value]) => value === top).map(([id]) => id)
  let qualified = leaders.length > 1 ? leaders : [...leaders, ...ranked.filter(([, value]) => value === ranked.find(([, candidate]) => candidate < top)?.[1]).map(([id]) => id)]
  qualified = [...new Set([...qualified, ...forced])]
  delete state.facts.forcedBallot
  for (const targetId of [...qualified]) {
    const event = emit(state, 'ballot.qualified', `${playerLabel(state, targetId)} qualified for the Ballot.`, 'public', { targetId })
    const context = dispatch(state, 'ballot.qualified', { event, chosen: [], prevented: false, ballot: qualified })
    const next = context.ballot ?? qualified
    if (state.votes) next.filter((id) => !qualified.includes(id)).forEach((replacementId) => {
      state.votes!.raw[replacementId] = state.votes!.raw[targetId] ?? 0
      state.votes!.effective[replacementId] = state.votes!.effective[targetId] ?? 0
      const adjustments = state.votes!.adjustments
      if (adjustments) {
        if (adjustments[targetId]) adjustments[replacementId] = [...adjustments[targetId]]
        else delete adjustments[replacementId]
      }
    })
    qualified = next
  }
  state.ballot = [...new Set(qualified)]
  trace(state, 'Ballot qualification', `Ballot: ${state.ballot.map((id) => playerLabel(state, id)).join(', ') || 'none'}.`)
}

function resolveBurn(state: GameState) {
  if (Number(state.facts.cancelBurnCycle) === state.cycle) {
    delete state.facts.cancelBurnCycle
    emit(state, 'burn.resolved', 'No one is burned; a delayed role effect cancels today’s burn.', 'public', { data: { cancelled: true } })
    queueModeratorStep(state, 'The village is undecided.', 'Wait until everyone has closed their eyes.', 'Continue to night',
      { kind: 'vote-result', caption: 'No one burns today. Everyone, please go to sleep.' })
    trace(state, 'Burn resolution', 'The chronological next-day cancellation was consumed.'); return
  }
  const totals = state.votes?.effective ?? {}
  const top = Math.max(0, ...state.ballot.map((id) => totals[id] ?? 0))
  const leaders = state.ballot.filter((id) => (totals[id] ?? 0) === top)
  if (top <= 0 || leaders.length !== 1) {
    emit(state, 'burn.resolved', 'The Ballot is hung. No one is burned.', 'public')
    queueModeratorStep(state, 'The village is undecided.', 'Wait until everyone has closed their eyes.', 'Continue to night',
      { kind: 'vote-result', caption: 'No one burns today. Everyone, please go to sleep.' })
    return
  }
  const targetId = leaders[0]
  const resolving = emit(state, 'burn.resolving', `${playerLabel(state, targetId)} is selected to burn.`, 'moderator', { targetId })
  const context = dispatch(state, 'burn.resolving', { event: resolving, chosen: [], prevented: false })
  if (context.prevented) {
    emit(state, 'burn.resolved', `No one is burned: ${context.preventReason}.`, 'public', { targetId, data: { prevented: true } })
    queueModeratorStep(state, 'The village is undecided.', 'Wait until everyone has closed their eyes.', 'Continue to night',
      { kind: 'vote-result', caption: 'No one burns today. Everyone, please go to sleep.', resolved: [context.preventReason ?? 'A role effect prevented the burn.'] })
    return
  }
  killPlayer(state, targetId, 'Burned', context)
  const burned = emit(state, 'burn.resolved', `${playerLabel(state, targetId)} was burned at the stake.`, 'public', { targetId })
  dispatch(state, 'burn.resolved', { event: burned, chosen: [], prevented: false })
  queueModeratorStep(state, `The village has decided to burn ${playerLabel(state, targetId)}.`, 'Wait until everyone has closed their eyes.', 'Continue to night',
    { kind: 'vote-result', caption: 'Everyone, please go to sleep.' })
}

function consumeProtection(state: GameState, targetId: string, attackType: string) {
  const player = state.players.find((entry) => entry.id === targetId)
  if (!player) return
  const protections = activeStatuses(state, player).filter(status => status.data?.attackType === attackType)
  const protection = protections.find(status => !status.data?.singleUse) ?? protections[0]
  if (protection?.data?.singleUse) player.statuses = player.statuses.filter(status => status !== protection)
  return protection
}

function resolveAttack(state: GameState, attack: GameState['attacks'][number]) {
  const modifiers = resolvedAttackModifiers({ ...attack.modifiers, notifyTargetOnHit: attack.modifiers?.notifyTargetOnHit ?? attack.notifyTargetOnHit, healable: attack.modifiers?.healable ?? attack.healable }, { guardable: true, healable: false, protectable: true, notifyTargetOnHit: false })
  const attacker = state.players.find(player => player.id === attack.actorId)
  if (attack.type === 'shadow' && attacker && hasTrait(state, attacker.id, TRAIT.werewolf)) {
    const reason = hasTrait(state, attacker.id, TRAIT.infected) ? 'Infection' : activeStatuses(state, attacker).find(status => status.data?.preventBite)?.name
    if (reason) {
      emit(state, 'attack.prevented', `${reason} prevented the bite.`, 'moderator', { actorId: attacker.id, targetId: attack.targetId, data: { attackType: attack.type, reason } })
      return
    }
  }
  if ((state.facts.cancelNextShadowAttack || Number(state.facts.cancelShadowAttackCycle) === state.cycle) && attack.type === 'shadow') {
    delete state.facts.cancelNextShadowAttack; delete state.facts.cancelShadowAttackCycle
    const prevented = emit(state, 'attack.prevented', `${playerLabel(state, attack.targetId)}’s attack was prevented by the Madman’s effect.`, 'moderator', { targetId: attack.targetId, actorId: attack.actorId, data: { attackType: attack.type, reason: 'Madman cancellation', ...modifiers } })
    dispatch(state, 'attack.prevented', { event: prevented, chosen: [], prevented: false }); return
  }
  const attemptTarget = (targetId: string, allowProtection: boolean): { targetId: string; prevented: boolean; reason?: string; protectedBy?: string; redirect?: EventContext['redirect'] } => {
    const attempted = emit(state, 'attack.attempted', `${attack.type} attack attempted on ${playerLabel(state, targetId)}.`, 'moderator', { targetId, actorId: attack.actorId, data: { attackType: attack.type } })
    if (allowProtection && modifiers.protectable) {
      const protection = consumeProtection(state, targetId, attack.type)
      if (protection) return { targetId, prevented: true, reason: protection.name, protectedBy: protection.sourcePlayerId }
    }
    const attemptedContext: EventContext = allowProtection ? dispatch(state, 'attack.attempted', { event: attempted, chosen: [], prevented: false }) : { event: attempted, chosen: [], prevented: false }
    if (attemptedContext.prevented) return { targetId, prevented: true, reason: attemptedContext.preventReason }
    const successful = emit(state, 'attack.successful', `${attack.type} attack would strike ${playerLabel(state, targetId)}.`, 'moderator', { targetId, actorId: attack.actorId, data: { attackType: attack.type, ...modifiers } })
    const successContext = dispatch(state, 'attack.successful', { event: successful, chosen: [], prevented: false })
    return { targetId, prevented: successContext.prevented, reason: successContext.preventReason, redirect: successContext.redirect }
  }
  let outcome = attemptTarget(attack.targetId, true)
  if (outcome.prevented) {
    const prevented = emit(state, 'attack.prevented', `Attack on ${playerLabel(state, outcome.targetId)} prevented: ${outcome.reason}.`, 'moderator', { targetId: outcome.targetId, actorId: attack.actorId, data: { attackType: attack.type, reason: outcome.reason, protectedBy: outcome.protectedBy, ...modifiers } })
    dispatch(state, 'attack.prevented', { event: prevented, chosen: [], prevented: false }); return
  }
  if (outcome.redirect) {
    const from = outcome.targetId; attack.redirectedFrom = from; attack.targetId = outcome.redirect.targetId
    const redirected = emit(state, 'attack.redirected', `Attack retargeted from ${playerLabel(state, from)} to ${playerLabel(state, attack.targetId)}: ${outcome.redirect.reason}.`, 'moderator', { targetId: attack.targetId, actorId: attack.actorId, data: { attackType: attack.type, redirectedFrom: from, reason: outcome.redirect.reason, ...modifiers } })
    dispatch(state, 'attack.redirected', { event: redirected, chosen: [], prevented: false })
    outcome = attemptTarget(attack.targetId, outcome.redirect.preventable)
    if (outcome.prevented) {
      const prevented = emit(state, 'attack.prevented', `Redirected attack on ${playerLabel(state, outcome.targetId)} prevented: ${outcome.reason}.`, 'moderator', { targetId: outcome.targetId, actorId: attack.actorId, data: { attackType: attack.type, reason: outcome.reason, protectedBy: outcome.protectedBy, ...modifiers } })
      dispatch(state, 'attack.prevented', { event: prevented, chosen: [], prevented: false }); return
    }
  }
  const resolving = emit(state, 'attack.resolving', `${attack.type} attack resolving on ${playerLabel(state, outcome.targetId)}.`, 'moderator', { targetId: outcome.targetId, actorId: attack.actorId, data: { attackType: attack.type } })
  const context = dispatch(state, 'attack.resolving', { event: resolving, chosen: [], prevented: false })
  if (context.prevented) {
    const prevented = emit(state, 'attack.prevented', `Attack on ${playerLabel(state, outcome.targetId)} resolved without death: ${context.preventReason}.`, 'moderator', { targetId: outcome.targetId, actorId: attack.actorId, data: { attackType: attack.type, reason: context.preventReason, ...modifiers } })
    dispatch(state, 'attack.prevented', { event: prevented, chosen: [], prevented: false }); return
  }
  if (modifiers.notifyTargetOnHit && modifiers.healable) {
    const hit = emit(state, 'attack.hit', `${playerLabel(state, outcome.targetId)} was bitten; tap them before after-attack actions.`, 'moderator', { targetId: outcome.targetId, actorId: attack.actorId, data: { attackType: attack.type, ...modifiers } })
    dispatch(state, 'attack.hit', { event: hit, chosen: [], prevented: false })
  }
  killPlayer(state, outcome.targetId, attack.type, context)
}

export function protectionSummary(state: GameState, event: GameEvent) {
  if (event.type !== 'attack.prevented' || !event.targetId || !event.data?.protectedBy) return
  const protector = state.players.find(player => player.id === event.data?.protectedBy)
  if (!protector) return
  const target = playerLabel(state, event.targetId)
  return `${protector.name}, the ${playerLabel(state, protector.roleId)}, protected ${target} from an attack.`
}

function attackOutcome(state: GameState, event: GameEvent): string {
  if (event.type !== 'attack.prevented' || !event.targetId || !event.data?.reason) return event.message
  return protectionSummary(state, event) ?? `${playerLabel(state, event.targetId)} · ${event.data.reason}`
}

function resolveAttacks(state: GameState, showModeratorStep = false) {
  const attacks = [...state.attacks]; state.attacks = []
  const eventStart = state.events.length
  attacks.forEach((attack) => resolveAttack(state, attack))
  if (!showModeratorStep) return
  const outcomes = state.events.slice(eventStart)
  const deaths = [...new Set(outcomes.filter((event) => event.type === 'death.resolved').map((event) => event.targetId).filter((id): id is string => Boolean(id)))]
  const details = outcomes.filter(event => event.type === 'attack.redirected' || event.type === 'attack.prevented')
    .map(event => attackOutcome(state, event))
  const pendingTapTargets = Array.isArray(state.facts.pendingTapTargets) ? state.facts.pendingTapTargets as string[] : []
  delete state.facts.pendingTapTargets
  const tapTargets = [...new Set([...pendingTapTargets, ...outcomes.filter((event) => event.type === 'attack.hit' && event.data?.notifyTargetOnHit).map((event) => event.targetId).filter((id): id is string => Boolean(id))])]
  if (tapTargets.length && state.setup.silentNight) tapTargets.forEach((id, index) => queueModeratorStep(state, `Show ${playerLabel(state, id)} the result`, 'Turn the phone towards this player without speaking.', index === tapTargets.length - 1 ? 'Continue to attack results' : 'Show next bitten player', { kind: 'bite-reveal', targetIds: [id] }))
  else if (tapTargets.length) queueModeratorStep(state, 'Tap the bitten players.', 'Silently tap each named player before continuing.', 'Continue to attack results', { kind: 'tap', targetIds: tapTargets })
  const outcome = !attacks.length ? 'No night attack was made.' : deaths.length
    ? `${formatList(deaths.map(id => playerLabel(state, id)))} ${deaths.length === 1 ? 'was' : 'were'} killed during the night.`
    : 'No one died from the night attacks.'
  queueModeratorStep(state, outcome, 'Keep the outcome private until morning. Continue to the next role or morning report.', 'Continue', { resolved: details })
}

function resolveMorningHiddenState(state: GameState) {
  const queued = [...state.pendingDeaths]
  state.pendingDeaths = []
  queued.forEach((death) => {
    const sourceAlive = death.sourceDeathPlayerId ? state.players.find((player) => player.id === death.sourceDeathPlayerId)?.alive : false
    if (death.sourceDeathPlayerId && sourceAlive) return
    const event = emit(state, 'morning.beforeVictory', `Resolving delayed death for ${playerLabel(state, death.playerId)}.`, 'moderator', { targetId: death.playerId, data: { cause: death.cause } })
    killPlayer(state, death.playerId, death.cause, { event, chosen: [], prevented: false }, { reportAsNightDeath: death.reportAsNightDeath, spiritEligible: death.spiritEligible })
  })
}

function resolveMorningBeforeVictory(state: GameState) {
  resolveMorningHiddenState(state)
  resolveInfection(state)
  if (state.gameOver) return
  const morningEvent = emit(state, 'morning.beforeVictory', 'Resolving hidden morning role effects.', 'moderator')
  dispatch(state, 'morning.beforeVictory', { event: morningEvent, chosen: [], prevented: false })
}

function evaluateVictory(state: GameState) {
  resolveMorningBeforeVictory(state)
  if (state.gameOver) return
  const checkEvent = emit(state, 'victory.check', 'Checking role and scenario victory conditions.', 'moderator', { data: { terminal: false } })
  dispatch(state, 'victory.check', { event: checkEvent, chosen: [], prevented: false })
  if (state.gameOver) return
  const terminal = victoryProgress(state).find(rule => rule.met)
  if (terminal) finalizeVictory(state, terminal)
}

// Read-only scenario checks. Never resolve morning effects when inspecting the table.
export function victoryProgress(state: GameState) {
  const alive = state.players.filter(player => player.alive)
  return [...state.rules.scenario.victoryRules].sort((a, b) => a.priority - b.priority).map(rule => {
    let met = false
    let progress = ''
    const faction = rule.type === 'relationship-final-pair' ? rule.faction : rule.winningFaction
    let reason: string
    if (rule.type === 'relationship-final-pair') {
      progress = `Final pair · ${alive.length} alive`
      met = alive.length === 2 && state.relationships.some((rel) => rel.type === rule.relationship && new Set(alive.map((player) => player.id)).has(rel.from) && new Set(alive.map((player) => player.id)).has(rel.to))
      reason = 'The linked pair are the final two alive.'
    } else if (rule.type === 'faction-eliminated') {
      const traitLabel = state.rules.roles.flatMap((role) => role.traitDefinitions ?? []).find((trait) => trait.id === rule.eliminatedTrait)?.label ?? technicalLabel(rule.eliminatedTrait.split('.').at(-1) ?? rule.eliminatedTrait)
      const remaining = alive.filter((player) => hasTrait(state, player.id, rule.eliminatedTrait) && !(rule.excludedFactions ?? []).includes(factionOf(state, player))).length
      met = remaining === 0
      progress = `${remaining} ${traitLabel} remaining`
      reason = `All ${traitLabel} players have been eliminated.`
    } else {
      const counted = alive.filter((player) => hasTrait(state, player.id, rule.countingTrait) && factionOf(state, player) === rule.winningFaction).length
      const undead = rule.winningFaction === FACTION.vampire || rule.winningFaction === FACTION.nosferatu
      const opponents = alive.filter(player => {
        if (undead) return factionOf(state, player) !== rule.winningFaction && !hasTrait(state, player.id, TRAIT.undeadSupport) && !(hasTrait(state, player.id, TRAIT.anyShadowWinner) && !hasTrait(state, player.id, TRAIT.littleFolk))
        return !(hasTrait(state, player.id, rule.countingTrait) && factionOf(state, player) === rule.winningFaction)
          && !(rule.winningFaction === FACTION.wolves && hasTrait(state, player.id, TRAIT.littleFolk))
      })
      const rivalShadow = alive.some(player => hasTrait(state, player.id, TRAIT.shadow) && factionOf(state, player) !== rule.winningFaction)
      const blocked = rule.winningFaction === FACTION.wolves && rivalShadow
      met = counted > 0 && !blocked && (undead ? opponents.length === 0 : counted >= opponents.length)
      progress = `${counted} vs ${opponents.length} · ${blocked ? 'Rival Shadow alive' : undead ? 'Eliminate opposition' : 'Reach parity'}`
      reason = undead ? 'Only the Undead faction and its supporters remain.' : 'The winning faction reached parity.'
    }
    const relevant = rule.type === 'relationship-final-pair'
      ? state.relationships.some(link => link.type === rule.relationship)
      : rule.type === 'faction-eliminated' || state.players.some(p => factionOf(state, p) === faction)
    return { id: rule.id, type: rule.type, faction, reason, met, progress, relevant }
  })
}

/** All terminal paths award faction supporters and final personal victories together. */
function finalizeVictory(state: GameState, terminal: { faction?: string; trait?: string; reason: string; type: string }) {
  if (state.gameOver) return
  // Set this before reactions so a custom end-game effect cannot recursively end the game.
  state.gameOver = true
  const victoryEvent = emit(state, 'victory.check', terminal.reason, 'moderator', { data: { terminal: true, winningFaction: terminal.faction, winningTrait: terminal.trait } })
  dispatch(state, 'victory.check', { event: victoryEvent, chosen: [], prevented: false })
  state.relationships.filter((relationship) => relationship.type.endsWith('.guarded')).forEach((relationship) => dispatch(state, 'victory.check', { event: { ...victoryEvent, targetId: relationship.to }, chosen: [], prevented: false }))
  const alignment = terminal.faction ? factionDefinition(state, terminal.faction)?.alignment : undefined
  const littleFolkAlive = state.players.filter((player) => player.alive && hasTrait(state, player.id, TRAIT.littleFolk)).length
  const living = state.players.filter(player => player.alive)
  const hasLivingFaction = (id: string) => living.some(player => factionOf(state, player) === id)
  const humanEnd = state.rules.scenario.id === OFFICIAL_SCENARIO.id && terminal.faction === FACTION.village && terminal.type === 'faction-eliminated'
  const humanFactions: string[] = []
  if (humanEnd) {
    const guardAlive = living.some(player => hasTrait(state, player.id, TRAIT.guard) && factionOf(state, player) === FACTION.village)
    const criminals = state.players.some(player => factionOf(state, player) === FACTION.criminals)
    if (guardAlive || !hasLivingFaction(FACTION.criminals)) humanFactions.push(FACTION.village)
    if (criminals && !guardAlive) humanFactions.push(FACTION.criminals)
    if (state.players.some(player => factionOf(state, player) === FACTION.inquisition) && !living.some(player => hasTrait(state, player.id, TRAIT.mystic))) humanFactions.push(FACTION.inquisition)
    if (state.players.some(player => factionOf(state, player) === FACTION.city)) humanFactions.push(FACTION.city)
  }
  const humanTeams = new Set<string>([FACTION.village, FACTION.city, FACTION.criminals, FACTION.inquisition])
  const factionWinners = state.players.filter((player) => {
    if (player.roleState.replacedBySpirit || hasTrait(state, player.id, TRAIT.spirit)) {
      const spirit = activeStatuses(state, player).find(status => status.traits?.includes(TRAIT.spirit))
      if (!spirit || !alignment || spirit.data?.winningAlignment !== alignment) return false
      return alignment !== 'shadow' || spirit.traits?.includes(TRAIT.anyShadowWinner) || terminal.faction === FACTION.wolves || terminal.faction === FACTION.loneWolf
    }
    if (hasTrait(state, player.id, TRAIT.littleFolk) && littleFolkAlive < 2) return false
    if (hasTrait(state, player.id, TRAIT.littleFolk) && state.setup.roleOptions?.[player.roleId]?.wolvesOnly) return terminal.faction === FACTION.wolves
    if (humanEnd) {
      const faction = factionOf(state, player)
      if (hasLivingFaction(FACTION.inquisition) && hasTrait(state, player.id, TRAIT.mystic)) return false
      if (hasTrait(state, player.id, TRAIT.seducer) && faction === FACTION.village) return true
      if (humanTeams.has(faction)) return humanFactions.includes(faction)
    }
    if (terminal.trait) return hasTrait(state, player.id, terminal.trait)
    if (!terminal.faction) return false
    const playerAlignment = factionDefinition(state, factionOf(state, player))?.alignment
    if (factionOf(state, player) === terminal!.faction) return true
    if (factionWinScopeOf(state, player) === 'alignment' && alignment && playerAlignment === alignment) return true
    if ([FACTION.vampire, FACTION.nosferatu].includes(terminal!.faction as typeof FACTION.vampire | typeof FACTION.nosferatu) && hasTrait(state, player.id, TRAIT.undeadSupport)) return true
    return false
  }).map((player) => player.id)
  const lovers = terminal.type !== 'parity' ? state.relationships.filter((rel) => rel.type.endsWith('.romeo') && state.players.find((player) => player.id === rel.from)?.alive && state.players.find((player) => player.id === rel.to)?.alive).flatMap((rel) => [rel.from, rel.to]) : []
  const losers = new Set(state.personalLosers.map((loser) => loser.playerId))
  state.winners = [...new Set([...factionWinners, ...lovers, ...state.personalWinners.map((winner) => winner.playerId)])].filter((id) => !losers.has(id))
  state.winningFactions = [...new Set([...(humanEnd ? humanFactions : terminal.faction ? [terminal.faction] : []), ...(lovers.length ? ['wherewolf.base.faction.lovers'] : [])])]
  emit(state, 'victory.check', `Game over. ${terminal.reason}`, 'public', { data: { winners: state.winners } })
}

function privateNightOutcomes(state: GameState) {
  const prevented: string[] = []
  const revived: string[] = []
  for (const event of state.events) {
    if (event.cycle !== state.cycle || !event.targetId) continue
    if (event.type === 'attack.prevented' && event.data?.attackType === 'shadow') {
      prevented.push(attackOutcome(state, event))
    }
    if (event.type === 'command' && event.data?.effect === 'revive') {
      const source = state.players.find(player => player.id === event.actorId)
      const role = source && roleOf(state, source)
      revived.push(`${playerLabel(state, event.targetId)}${role ? ' · ' + role.meta.name : ''}`)
    }
  }
  return prevented.length || revived.length ? { prevented, revived } : undefined
}

function resolveAnnouncements(state: GameState, categories: string[]) {
  if (state.pipeline === 'setup' && state.players.some(player => player.roleState.spreadInfection)) {
    resolveInfection(state)
    if (state.gameOver) return
    categories = [...categories, 'Deaths']
  }
  const event = emit(state, 'morning.announcements', 'Preparing morning announcements.', 'moderator')
  dispatch(state, 'morning.announcements', { event, chosen: [], prevented: false })
  const lines: NonNullable<GameState['morningReport']>['lines'] = []
  if (categories.includes('Deaths')) {
    const names = overnightDeaths(state).map(id => playerLabel(state, id))
    lines.push({ category: 'Deaths', names, message: names.length ? `Deaths: ${names.join(', ')}.` : 'There were no deaths in the night.' })
  }
  // Keep the read-aloud script limited to the public items selected by this phase.
  state.pendingAnnouncements = state.pendingAnnouncements.filter(item => {
    if (item.visibility !== 'public' || !categories.includes(item.category)) return true
    lines.push({ category: item.category, message: item.message })
    return false
  })
  state.facts.nightDeaths = []
  delete state.facts['last-village-check']
  delete state.facts['last-clairvoyant-corrupt']
  if (!lines.length) return
  for (const { message, category } of lines) {
    emit(state, 'morning.announcements', message, 'public', { data: { category } })
  }
  state.morningReport = { day: state.cycle + 1, lines, privateOutcomes: privateNightOutcomes(state) }
  const first = state.pipeline === 'setup'
  queueModeratorStep(state, first ? 'Make the first morning announcement.' : 'Make the morning announcements.',
    lines.map(line => line.message).join(' '), first ? 'Begin Day 1' : 'Begin the next day', { kind: 'morning' })
}

function finishCycle(state: GameState) {
  // The recorded tally stays in its snapshot for history and corrections.
  delete state.votes
  state.ballot = []
  state.players.forEach((player) => { player.statuses = player.statuses.filter((status) => status.duration === 'permanent' || (status.duration === 'next-day' && status.appliedCycle >= state.cycle)) })
  if (Number(state.facts.cancelBurnCycle) <= state.cycle) delete state.facts.cancelBurnCycle
  if (Number(state.facts.cancelShadowAttackCycle) <= state.cycle) delete state.facts.cancelShadowAttackCycle
}

function settleAutomaticPhases(state: GameState) {
  for (let guard = 0; guard < 30; guard += 1) {
    if (state.gameOver || pendingPossession(state) || state.pendingAnnouncements.some((announcement) => announcement.visibility === 'moderator')) return
    const phase = currentPhase(state)
    if (!phase) return
    if (phase.type === 'role-actions') {
      const hasAction = Boolean(nextScheduledAction(state))
      if (hasAction) return
      advancePhase(state); continue
    }
    if (phase.type === 'qualification') {
      qualifyBallot(state)
      if (state.ballot.length <= 1) {
        resolveBurn(state)
        const phases = state.rules.scenario.cyclePipeline
        const burnIndex = phases.findIndex((candidate, index) => index > state.phaseIndex && candidate.type === 'burn-resolution')
        if (burnIndex >= 0) state.phaseIndex = burnIndex
        advancePhase(state)
      } else {
        const names = state.ballot.map((id) => playerLabel(state, id))
        queueModeratorStep(state, `On the ballot: ${formatList(names)}.`, 'Count only votes for the players on the ballot.', 'Begin Ballot vote',
          { kind: 'vote-result', caption: 'Only these players can receive votes in the second vote.' })
        advancePhase(state)
      }
      continue
    }
    if (phase.type === 'burn-resolution') { resolveBurn(state); advancePhase(state); continue }
    if (phase.type === 'attack-resolution') { resolveAttacks(state, true); advancePhase(state); continue }
    if (phase.type === 'victory-check') { evaluateVictory(state); if (!state.gameOver) advancePhase(state); continue }
    if (phase.type === 'announcements') { resolveAnnouncements(state, phase.categories); advancePhase(state); continue }
    if (phase.type === 'cycle-end') { finishCycle(state); advancePhase(state); continue }
    return
  }
  throw new Error('The automatic phase pipeline did not reach a moderator action.')
}

function executeAdvance(state: GameState) {
  const resultIndex = state.pendingAnnouncements.findIndex((announcement) => announcement.visibility === 'moderator')
  if (resultIndex >= 0) {
    const [result] = state.pendingAnnouncements.splice(resultIndex, 1)
    trace(state, result.category === 'Private result' ? 'Result' : result.category, result.message)
    settleAutomaticPhases(state)
    return
  }
  const phase = currentPhase(state)
  if (!phase) { advancePhase(state); settleAutomaticPhases(state); return }
  if (phase.type === 'role-actions') {
    const next = nextScheduledAction(state)
    if (next?.callOnly) {
      if (!state.completedActions.includes(next.key)) state.completedActions.push(next.key)
      trace(state, 'Night order call', `${next.ability.wakeGroup?.label ?? next.ability.simultaneous?.label ?? next.role.meta.name} was called; no action was recorded.`)
    } else advancePhase(state)
  } else if (phase.type === 'pause') advancePhase(state)
  settleAutomaticPhases(state)
}

function applyOverride(state: GameState, command: Extract<GameCommand, { type: 'override' }>) {
  if (!command.reason.trim()) throw new Error('Overrides require a reason.')
  const operation = command.operation
  const playerId = 'playerId' in operation ? operation.playerId : undefined
  const player = playerId ? state.players.find((item) => item.id === playerId) : undefined
  if (playerId && !player) throw new Error('The override names an unknown player.')
  if (operation.type === 'life') player!.alive = operation.alive
  else if (operation.type === 'role') {
    const definition = state.rules.roles.find((role) => role.id === operation.roleId)
    if (!definition) throw new Error('The override names an unavailable role.')
    const policy = defaultFactionPolicy(state.setup, definition, state.rules.roles)
    player!.roleId = operation.roleId; player!.factionOverride = policy.faction === definition.faction ? undefined : policy.faction; player!.factionWinScope = policy.winScope; player!.abilityOverrides = {}
  } else if (operation.type === 'faction') {
    if (!factionDefinition(state, operation.faction)) throw new Error('The override names an unavailable faction.')
    player!.factionOverride = operation.faction; player!.factionWinScope = operation.winScope ?? 'exact'
  } else if (operation.type === 'ability') {
    const roleAbility = roleOf(state, player!)?.abilities.some((ability) => ability.id === operation.abilityId)
    const statusAbility = activeStatuses(state, player!).some((status) => status.abilities?.some((ability) => ability.id === operation.abilityId))
    if (!roleAbility && !statusAbility) throw new Error('The override names an unavailable ability for this player.')
    const unlockCycle = operation.unlockCycle
    if (operation.status === 'locked' && (unlockCycle === undefined || !Number.isInteger(unlockCycle) || unlockCycle <= state.cycle)) throw new Error('A locked ability must use a valid future cycle.')
    player!.abilityOverrides = { ...(player!.abilityOverrides ?? {}), [operation.abilityId]: { status: operation.status, ...(operation.unlockCycle === undefined ? {} : { unlockCycle: operation.unlockCycle }) } }
    if (operation.status === 'available') delete player!.roleState[`ability-used:${operation.abilityId}`]
    if (operation.status === 'spent') player!.roleState[`ability-used:${operation.abilityId}`] = true
    if (operation.status === 'locked') delete player!.roleState[`ability-used:${operation.abilityId}`]
  } else if (operation.type === 'status') {
    const status = operation.status
    if (!status?.id || !status.name || !['permanent', 'night', 'day', 'next-day'].includes(status.duration) || !Number.isInteger(status.appliedCycle) || status.appliedCycle < 0 || (status.traits !== undefined && !Array.isArray(status.traits)) || (status.abilities !== undefined && !Array.isArray(status.abilities)) || (status.data !== undefined && (typeof status.data !== 'object' || status.data === null || Array.isArray(status.data)))) throw new Error('Status overrides require a valid status shape.')
    player!.statuses = operation.remove ? player!.statuses.filter((status) => status.id !== operation.status.id) : [...player!.statuses.filter((status) => status.id !== operation.status.id), operation.status]
  } else if (operation.type === 'roleState') {
    if (!operation.key.trim()) throw new Error('Role-state overrides require a key.')
    player!.roleState[operation.key] = operation.value
  }
  else if (operation.type === 'tally' && state.votes) { state.votes.raw = clone(operation.totals); state.votes.effective = clone(operation.totals); delete state.votes.adjustments }
  else if (operation.type === 'tally') throw new Error('There is no vote tally to override.')
  else if (operation.type === 'phase') { const phases = operation.pipeline === 'setup' ? state.rules.scenario.setupPipeline : state.rules.scenario.cyclePipeline; if (!Number.isInteger(operation.phaseIndex) || operation.phaseIndex < 0 || operation.phaseIndex >= phases.length) throw new Error('The override names an unavailable phase.'); state.pipeline = operation.pipeline; state.phaseIndex = operation.phaseIndex; state.phaseId = currentPhase(state)?.id ?? '' }
  else if (operation.type === 'victory') { state.gameOver = true; state.winners = operation.winners; state.winningFactions = operation.factions }
  else if (operation.type === 'reorderPlayers') {
    if (operation.playerIds.length !== state.players.length || new Set(operation.playerIds).size !== state.players.length || operation.playerIds.some((id) => !state.players.some((player) => player.id === id))) throw new Error('The seating order must include every player exactly once.')
    const order = new Map(operation.playerIds.map((id, index) => [id, index]))
    state.players.sort((left, right) => order.get(left.id)! - order.get(right.id)!)
    state.setup.players.sort((left, right) => order.get(left.id)! - order.get(right.id)!)
  } else if (operation.type === 'addPlayer') {
    const name = operation.player.name.trim()
    const definition = state.rules.roles.find((role) => role.id === operation.player.roleId)
    if (!name || !definition) throw new Error('A new player needs a name and an available role.')
    if (state.players.some((candidate) => candidate.id === operation.player.id || candidate.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new Error('The new player must have a unique name and id.')
    const policy = defaultFactionPolicy(state.setup, definition, state.rules.roles)
    const options = state.setup.roleOptions?.[definition.id] ?? {}
    state.players.push({
      id: operation.player.id, name, alive: true, initialRoleId: definition.id, roleId: definition.id,
      factionOverride: policy.faction === definition.faction ? undefined : policy.faction, factionWinScope: policy.winScope,
      abilityOverrides: {}, statuses: [], roleState: Object.fromEntries(definition.state.map((entry) => [entry.key, options[entry.key] ?? entry.initial])),
    })
    state.setup.players.push({ id: operation.player.id, name, lockedRoleId: definition.id })
    state.setup.exactDeck.push(definition.id)
    state.setup.manualAssignments = { ...(state.setup.manualAssignments ?? {}), [operation.player.id]: definition.id }
  }
  const event = emit(state, 'override', `Moderator override: ${command.reason}`, 'moderator', { data: { operation } })
  trace(state, 'Moderator override', command.reason, [operation.type], event.id)
}

export function applyCommand(input: GameState, command: GameCommand): ApplyResult {
  // Definitions and earlier log entries are immutable. Share them across checkpoints.
  const { rules, setup, events, trace: previousTrace, ...mutable } = input
  const changesSeats = command.type === 'override' && ['reorderPlayers', 'addPlayer'].includes(command.operation.type)
  const state: GameState = { ...clone(mutable), rules, setup: changesSeats ? clone(setup) : setup, events: [...events], trace: [...previousTrace] }
  const eventStart = events.length, traceStart = previousTrace.length
  if (state.gameOver && command.type !== 'override') throw new Error('The game is already complete.')
  if (command.type === 'advance') {
    if (availableCommand(state).type !== 'advance') throw new Error('The current moderator action must be completed first.')
    executeAdvance(state)
  }
  else if (command.type === 'choose') {
    const pending = availableCommand(state)
    if (pending.type !== 'choose' || pending.actorId !== command.actorId || pending.abilityId !== command.abilityId) throw new Error('That action is no longer current.')
    let unique = [...new Set(command.targets)]
    if (unique.length < pending.min || unique.length > pending.max || unique.some((target) => !pending.candidates.includes(target))) throw new Error(`Choose ${pending.min}–${pending.max} legal target(s).`)
    if (command.abilityId === TRANSFER_POSSESSION) {
      const owner = pendingPossession(state)!
      const targetId = unique[0]
      delete owner.roleState.transferPending
      const blocked = consumeProtection(state, targetId, 'shadow')?.name
      const event = emit(state, 'command', `${owner.name} chose ${playerLabel(state, targetId)} for possession.`, 'moderator', { actorId: owner.id, targetId })
      if (!blocked) {
        applyEffect(state, { type: 'transformRole', targets: { kind: 'chosen' }, roleId: owner.roleId },
          { event, ownerId: owner.id, chosen: unique, prevented: false })
      }
      if (blocked) queueModeratorStep(state, 'Possession blocked', blocked)
      else answer(state, playerLabel(state, targetId), `You are now Possessed. Your predecessor was ${owner.name}.`, 'information')
      trace(state, 'Possession', event.message, [blocked ?? 'Transferred'], event.id)
    } else if (command.abilityId === ASSIGN_SPIRIT_ABILITY) {
      const player = state.players.find((item) => item.id === command.actorId)
      const spirit = possibleSpiritRoles(state).find((role) => role.id === unique[0])
      state.pendingSpiritAssignments = state.pendingSpiritAssignments.filter((id) => id !== command.actorId)
      if (player && spirit) {
        const metadata = ((state.facts.deathMetadata as Record<string, unknown> | undefined)?.[player.id] ?? {}) as Record<string, unknown>
        player.roleState.replacedBySpirit = true
        state.personalWinners = state.personalWinners.filter(winner => winner.playerId !== player.id)
        state.personalLosers = state.personalLosers.filter(loser => loser.playerId !== player.id)
        const template = spirit.statuses?.[0]
        const templateData = template?.data ?? {}
        const causes = Array.isArray(templateData.shadowDeathCauses) ? templateData.shadowDeathCauses.map(String) : []
        const winningAlignment = templateData.winningAlignment ?? (templateData.winnerFromCorrupt ? metadata.wasCorrupt ? 'shadow' : 'human' : causes.length ? causes.includes(String(metadata.cause)) ? 'shadow' : 'human' : undefined)
        player.statuses.push({ id: 'wherewolf.hidden-motives.status.spirit', name: spirit.meta.name, traits: spirit.traits, abilities: clone(spirit.abilities), duration: 'permanent', appliedCycle: state.cycle, data: { ...templateData, grantedRoleId: spirit.id, ...metadata, winningAlignment } })
        if (templateData.cursesRole) {
          for (const target of state.players.filter(entry => entry.alive && entry.roleId === templateData.cursesRole)) {
            target.statuses.push({ id: 'wherewolf.hidden-motives.status.spirit-curse', name: 'Spirit Curse',
              traits: [TRAIT.corrupt], sourcePlayerId: player.id, duration: 'permanent', appliedCycle: state.cycle,
              data: { sourceMustHaveStatus: 'wherewolf.hidden-motives.status.spirit', extraVoteReceived: true } })
          }
        }
        trace(state, 'Spirit assignment', `${player.name} received ${spirit.meta.name}.`, [`Granted status role ${spirit.meta.name}`])
      } else if (player) trace(state, 'Spirit assignment', `${player.name} was not given a Spirit role.`)
      settleAutomaticPhases(state)
    } else {
    const actor = state.players.find((player) => player.id === command.actorId)!
    const ability = roleOf(state, actor)?.abilities.find((entry) => entry.id === command.abilityId)
      ?? actor.statuses.flatMap((status) => status.abilities ?? []).find((entry) => entry.id === command.abilityId)
      ?? state.rules.roles.flatMap((role) => role.abilities).find((entry) => entry.id === command.abilityId)
    if (!ability) throw new Error('Ability definition is unavailable.')
    const scheduled = nextScheduledAction(state)
    const prepared = preparedAbsentRoles(state, actor, ability)
    if (prepared) unique = [...prepared]
    const groupedActions = ability.simultaneous ? simultaneousActions(state, ability) : []
    const participants = [...new Map(groupedActions.map(({ actor: participant }) => [participant.id, participant])).values()]
    const sourceLabel = ability.simultaneous?.label ?? actor.name
    const skipped = Boolean(ability.target && pending.min === 0 && ability.target.max > 0 && unique.length === 0)
    const event = emit(state, ability.trigger, `${sourceLabel} ${skipped ? 'skipped' : 'resolved'} ${ability.name}.`, 'moderator', { actorId: actor.id, targets: unique, targetId: unique[0], data: { abilityId: ability.id, skipped, preparedInformation: Boolean(prepared), abilityIds: groupedActions.map(({ ability: groupedAbility }) => groupedAbility.id), participantIds: ability.wakeGroup ? pending.participantIds : participants.map((participant) => participant.id) } })
    const recruited = ability.turnDependency?.reaction === 'recruit' && state.players.find(player => player.id === unique[0] && factionOf(state, player) !== FACTION.criminals)
    const announcementStart = state.pendingAnnouncements.length
    const actionsToExecute = groupedActions.length ? groupedActions : [{ actor, ability }]
    const effects = actionsToExecute.flatMap(({ actor: owner, ability: groupedAbility }) => {
      if (skipped || (ability.turnDependency?.reaction === 'recruit' && scheduled?.anchor?.actor)) return []
      const context: EventContext = { event, ownerId: owner.id, participantIds: participants.length ? participants.map((participant) => participant.id) : undefined, chosen: unique, prevented: false }
      return groupedAbility.effects.map((effect) => applyEffect(state, effect, context))
    })
    const informationWasInline = ability.trigger === 'setup.action' && Boolean(pending.information?.length)
    if (ability.simultaneous || informationWasInline) {
      const newAnnouncements = state.pendingAnnouncements.splice(announcementStart)
      const moderatorResults = newAnnouncements.filter((announcement) => announcement.visibility === 'moderator')
      state.pendingAnnouncements.push(...newAnnouncements.filter((announcement) => announcement.visibility !== 'moderator'))
      if (moderatorResults.length && !informationWasInline && ability.resultPresentation !== 'inline') {
        const distinct = new Map(moderatorResults.map(item => [item.message, item]))
        state.pendingAnnouncements.push({ message: [...distinct.keys()].join(' · '), category: 'Private result', visibility: 'moderator',
          answers: [...distinct.values()].flatMap(item => item.answers ?? [{ value: item.message, tone: 'information' as const }]) })
      }
    }
    // Reactions such as a Hex apply after the answer and belong to a separate recipient.
    if (!skipped) dispatch(state, ability.trigger, { event, chosen: unique, prevented: false })
    if (scheduled?.anchor && !state.completedActions.includes(callKey(state, scheduled.anchor.ability))) {
      state.completedActions.push(callKey(state, scheduled.anchor.ability))
    }
    if (!skipped && !scheduled?.anchor?.actor && recruited && factionOf(state, recruited) === FACTION.criminals) {
      answer(state, recruited.name, `You are now a Criminal. ${actor.name} is the Guild Master.`, 'information')
    }
    actionsToExecute.forEach(({ actor: participant, ability: completedAbility }) => {
      if (!skipped && completedAbility.once === 'game') participant.roleState[`ability-used:${completedAbility.id}`] = true
      const key = scheduled?.anchor ? scheduled.key : actionKey(state, participant.id, completedAbility.id)
      if (!state.completedActions.includes(key)) state.completedActions.push(key)
    })
    const resolution = prepared ? `Shared prepared information: ${formatList(prepared.map(id => state.rules.roles.find(role => role.id === id)?.meta.name ?? id))}.` : skipped ? 'Skipped; the power remains available.' : unique.length ? `Targets: ${unique.map((id) => playerLabel(state, id)).join(', ')}.` : participants.length ? `Participants: ${participants.map((participant) => participant.name).join(', ')}.` : 'No target selected.'
    trace(state, `${sourceLabel} · ${ability.name}`, resolution, [...new Set(effects)], event.id)
    settleAutomaticPhases(state)
    }
  } else if (command.type === 'vote') {
    const pending = availableCommand(state); if (pending.type !== 'vote') throw new Error('A vote is not expected now.')
    const phase = currentPhase(state)
    tallyVote(state, command.totals, phase?.type === 'aggregate-vote' && phase.vote === 'ballot' ? 'ballot' : 'nomination', command.acceptInvalid)
    advancePhase(state)
    settleAutomaticPhases(state)
  } else applyOverride(state, command)
  return { state, events: state.events.slice(eventStart), trace: state.trace.slice(traceStart) }
}

export function applyToSession(session: GameSession, command: GameCommand): GameSession {
  if (session.roleDeal && !session.roleDeal.finished) throw new Error('Finish distributing the roles before starting the game.')
  const current = session.snapshots[session.cursor].state
  const result = applyCommand(current, command)
  const snapshots: SessionSnapshot[] = [...session.snapshots.slice(0, session.cursor + 1), { state: result.state, command: clone(command) }]
  return { ...session, setup: command.type === 'override' && (command.operation.type === 'reorderPlayers' || command.operation.type === 'addPlayer') ? clone(result.state.setup) : session.setup, snapshots, cursor: snapshots.length - 1, updatedAt: new Date().toISOString() }
}

export function restore(session: GameSession, cursor: number): GameSession {
  if (cursor === session.cursor || !session.snapshots[cursor]) return session
  return { ...session, cursor, setup: session.snapshots[cursor].state.setup }
}
export function undo(session: GameSession) { return restore(session, session.cursor - 1) }
export function redo(session: GameSession) { return restore(session, session.cursor + 1) }
export function currentState(session: GameSession): GameState { return session.snapshots[session.cursor].state }

export function runRoleTestBench(role: RoleDefinition, trigger: AbilityDefinition['trigger']): { state: GameState; events: GameEvent[]; trace: TraceEntry[] } {
  const testRoles = [...BASE_ROLES.filter((entry) => entry.id !== role.id), clone(role)]
  const targetRole = testRoles.find((entry) => entry.id !== role.id && !entry.traits.includes(TRAIT.shadow))
  const eventActorRole = testRoles.find((entry) => entry.id !== role.id && entry.id !== targetRole?.id && entry.traits.includes(TRAIT.shadow))
  if (!targetRole || !eventActorRole) throw new Error('The role test bench needs generic target and event-actor fixtures.')
  const testDeck = [role.id, targetRole.id, eventActorRole.id]
  const testCounts = new Map<string, number>(); testDeck.forEach((id) => testCounts.set(id, (testCounts.get(id) ?? 0) + 1))
  const setup: GameSetup = {
    scenarioId: BASE_SCENARIO.id, packIds: [], seed: 7, assignment: 'manual',
    players: [{ id: 'author', name: 'Author role' }, { id: 'target', name: 'Mock target' }, { id: 'wolf', name: 'Mock wolf' }],
    exactDeck: testDeck,
    publicRoles: [...testCounts].map(([roleId, count]) => ({ roleId, min: count, max: count })),
    manualAssignments: { author: role.id, target: targetRole.id, wolf: eventActorRole.id },
    rules: { scenario: clone(BASE_SCENARIO), roles: testRoles },
  }
  // Supply explicit mock information for roles whose information is prepared before play.
  setup.publicRoles.push(...testRoles.filter(entry => !testDeck.includes(entry.id) && !entry.categories.includes('Status')).map(entry => ({ roleId: entry.id, min: 0, max: 1 })))
  setup.absentRoleSelections = {}
  for (const requirement of absentRoleRequirements(setup, testRoles, setup.rules!.scenario)) {
    (setup.absentRoleSelections[requirement.roleId] ??= {})[requirement.abilityId] = absentRoleCandidates(setup, testRoles).slice(0, requirement.minimum)
  }
  const state = createInitialState(setup)
  state.events = []; state.trace = []; state.cycle = 1; state.phaseId = 'test-bench'
  const event = emit(state, trigger, `Fired ${trigger} in the author test bench.`, 'moderator', { actorId: 'wolf', targetId: 'author', data: { attackType: 'shadow', cause: 'shadow', voteKind: 'ballot', raw: 3 } })
  const context: EventContext = { event, ownerId: 'author', chosen: ['target'], prevented: false, voteValue: 3, ballot: ['author', 'target'] }
  role.abilities.filter((ability) => ability.trigger === trigger).forEach((ability) => {
    if (!conditionMatches(state, ability.condition, context) || !publicRequirementsMet(ability.publicRequirements, state.setup, state.rules.roles)) { trace(state, `${role.meta.name} · ${ability.name}`, 'Condition did not match the mock event.'); return }
    const prepared = setup.absentRoleSelections?.[role.id]?.[ability.id]
    const effects = ability.effects.map((effect) => applyEffect(state, effect, prepared ? { ...context, chosen: prepared } : context))
    trace(state, `${role.meta.name} · ${ability.name}`, 'Condition matched.', effects, event.id)
  })
  return { state, events: state.events, trace: state.trace }
}

/** Deterministic lifecycle harness used by provider-free conformance tests. */
export function resolveAttackForTest(input: GameState, targetId: string, attackType = 'shadow', metadata: { modifiers?: AttackModifiers; notifyTargetOnHit?: boolean; healable?: boolean } = {}): GameState {
  const state = clone(input)
  state.attacks.push({ id: `test-attack-${state.events.length}`, targetId, type: attackType, ...metadata })
  resolveAttacks(state)
  return state
}

export function resolveAttacksForTest(input: GameState, showModeratorStep = true): GameState {
  const state = clone(input)
  resolveAttacks(state, showModeratorStep)
  return state
}

export function executeAbilityForTest(input: GameState, ownerId: string, abilityId: string, chosen: string[] = []): GameState {
  const state = clone(input), owner = state.players.find((player) => player.id === ownerId)
  const ability = owner ? roleOf(state, owner)?.abilities.find((entry) => entry.id === abilityId) : undefined
  if (!owner || !ability) throw new Error('Test ability or owner is unavailable.')
  const event = emit(state, ability.trigger, `Test execution: ${ability.name}.`, 'moderator', { actorId: ownerId, targetId: chosen[0], targets: chosen, data: { abilityId } })
  const context: EventContext = { event, ownerId, chosen, prevented: false }
  ability.effects.forEach((effect) => applyEffect(state, effect, context))
  return state
}

export function killPlayerForTest(input: GameState, targetId: string, cause = 'test'): GameState {
  const state = clone(input)
  const event = emit(state, 'command', `Test death for ${playerLabel(state, targetId)}.`, 'moderator', { targetId, data: { cause } })
  killPlayer(state, targetId, cause, { event, chosen: [], prevented: false })
  return state
}

export function resolveMorningForTest(input: GameState): GameState {
  const state = clone(input); resolveMorningBeforeVictory(state); return state
}

export function evaluateVictoryForTest(input: GameState): GameState {
  const state = clone(input); evaluateVictory(state); return state
}
