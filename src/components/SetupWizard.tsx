import { GroupPicker, SaveTemplate } from './SavedSetup'
import { ArrowLeft, ArrowRight, Castle, Drama, Layers, MoonStar, Search, Check, ChevronDown, ChevronUp, Eye, Leaf, Minus, Moon as MoonIcon, Plus, Shuffle, Users, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { GameSetup, PackDefinition, PlayerSetup, PublicRoleRange, RoleDefinition, ScenarioDefinition } from '../domain/types'
import { DARKEST_ROLE, HIDDEN_ROLE, FACTION, PACK_ID, DARKEST_PACK_ID, HIDDEN_PACK_ID, TRAIT } from '../domain/ids'
import { validateSetup } from '../engine/engine'
import { capitaliseLabel, displayActionLabel, moderatorTraits, roleSummary, roleTeamLabel } from '../ui/labels'
import { reconcileGardenedSeats } from '../ui/setup'
import { absentRoleCandidates, absentRoleRequirements, publicNightOrder, publicRequirementsMet, reconcileAbsentRoleSelections, publiclyPossibleFactions, spokenTurnBlockers } from '../engine/setupInformation'
import ReorderableList from './ReorderableList'

interface Props { roles: RoleDefinition[]; packs: PackDefinition[]; scenarios: ScenarioDefinition[]; initialStep?: number; initialSetup?: GameSetup; onCancel: () => void; onStart: (setup: GameSetup) => void | Promise<void> }
type RoleConfig = { possible: boolean; min: number; max: number; exact: number }

function PackIcon({ id }: { id: string }) {
  const Icon = id === PACK_ID ? Castle : id === DARKEST_PACK_ID ? MoonStar : id === HIDDEN_PACK_ID ? Drama : Layers
  return <span className="pack-icon" aria-hidden="true"><Icon /></span>
}

const player = (name = ''): PlayerSetup => ({ id: crypto.randomUUID(), name })
const defaultRoleConfig = (role: RoleDefinition, possible = false): RoleConfig => ({ possible, min: role.multiplicity.min, max: role.multiplicity.max, exact: role.multiplicity.min })
const initialRoleConfig = (roles: RoleDefinition[], packs: PackDefinition[]): Record<string, RoleConfig> => {
  const baseRoleIds = new Set(packs.find((pack) => pack.id === PACK_ID)?.roleIds ?? [])
  return Object.fromEntries(roles.filter((role) => baseRoleIds.has(role.id) && !role.categories.includes('Status')).map((role) => [role.id, defaultRoleConfig(role, true)]))
}
const roleConfigFromSetup = (setup: GameSetup, roles: RoleDefinition[], packs: PackDefinition[]): Record<string, RoleConfig> => {
  const selectedIds = new Set(packs.filter(pack => setup.packIds.includes(pack.id)).flatMap(pack => pack.roleIds))
  const publicRanges = new Map(setup.publicRoles.map(range => [range.roleId, range]))
  const exactCounts = new Map<string, number>(); setup.exactDeck.forEach(id => exactCounts.set(id, (exactCounts.get(id) ?? 0) + 1))
  return Object.fromEntries(roles.filter(role => selectedIds.has(role.id) && (!role.categories.includes('Status') || role.traits.includes(TRAIT.spirit))).map(role => {
    const range = publicRanges.get(role.id)
    return [role.id, { possible: Boolean(range), min: range?.min ?? role.multiplicity.min, max: range?.max ?? role.multiplicity.max, exact: exactCounts.get(role.id) ?? 0 }]
  }))
}
const restoredNightOrder = (saved: string[] | undefined, standard: string[]): string[] => {
  if (!saved) return standard
  const restored = [...saved]
  standard.forEach((abilityId, index) => {
    if (restored.includes(abilityId)) return
    const nextKnown = standard.slice(index + 1).find((candidate) => restored.includes(candidate))
    if (nextKnown) restored.splice(restored.indexOf(nextKnown), 0, abilityId)
    else restored.push(abilityId)
  })
  return restored
}

export default function SetupWizard({ roles, packs, scenarios, initialSetup, initialStep = 0, onCancel, onStart }: Props) {
  const nameInputs = useRef<Array<HTMLInputElement | null>>([])
  const [checkNames, setCheckNames] = useState(false)
  const roleList = useRef<HTMLDivElement>(null)
  const [expandedRole, setExpandedRole] = useState('')
  const [roleFilter, setRoleFilter] = useState('All')
  const [packFilter, setPackFilter] = useState('')
  const [roleSearch, setRoleSearch] = useState('')
  const [step, setStep] = useState(initialStep)
  const [minutes, setMinutes] = useState((initialSetup?.discussionSeconds ?? 300) / 60)
  const [scenarioId, setScenarioId] = useState(initialSetup?.scenarioId ?? scenarios[0]?.id ?? '')
  const scenario = scenarios.find((item) => item.id === scenarioId) ?? scenarios[0]
  const [packIds, setPackIds] = useState<string[]>(initialSetup?.packIds ?? scenario?.defaultPackIds ?? [])
  const [players, setPlayers] = useState<PlayerSetup[]>(initialSetup?.players.map(item => ({ ...item })) ?? Array.from({ length: 6 }, () => player()))
  const [roleConfig, setRoleConfig] = useState<Record<string, RoleConfig>>(() => initialSetup ? roleConfigFromSetup(initialSetup, roles, packs) : initialRoleConfig(roles, packs))
  const [assignment, setAssignment] = useState<'random' | 'locked-random'>(initialSetup?.assignment === 'locked-random' ? 'locked-random' : 'random')
  const [nightOrder, setNightOrder] = useState<string[]>(() => restoredNightOrder(initialSetup?.nightOrder, scenario?.nightOrder ?? []))
  const [silentNight, setSilentNight] = useState(initialSetup?.silentNight ?? false)
  const [distributeRolesInApp, setDistributeRolesInApp] = useState(initialSetup?.distributeRolesInApp ?? false)
  const [showSummary, setShowSummary] = useState(false)
  const [error, setError] = useState<string>('')
  const [starting, setStarting] = useState(false)
  const [allocationNotice, setAllocationNotice] = useState('')
  const [absentRoleSelections, setAbsentRoleSelections] = useState<NonNullable<GameSetup['absentRoleSelections']>>(initialSetup?.absentRoleSelections ?? {})
  const [informationNotice, setInformationNotice] = useState('')
  const [setupNotice, setSetupNotice] = useState(initialSetup?.setupWarnings?.[0] ?? '')
  const [factionPolicies, setFactionPolicies] = useState<GameSetup['factionPolicies']>(initialSetup?.factionPolicies ?? {})
  const [roleOptions, setRoleOptions] = useState<NonNullable<GameSetup['roleOptions']>>(initialSetup?.roleOptions ?? {})
  const [newPlayerName, setNewPlayerName] = useState('')
  const [newPlayerRoleId, setNewPlayerRoleId] = useState('')

  const selectedPacks = useMemo(() => packs.filter((pack) => packIds.includes(pack.id)), [packs, packIds])
  const selectedRoles = useMemo(() => {
    const selectedIds = new Set(selectedPacks.flatMap((pack) => pack.roleIds))
    return roles.filter((role) => selectedIds.has(role.id))
  }, [roles, selectedPacks])
  const factionNames = useMemo(() => new Map([...scenario.factions, ...selectedPacks.flatMap((pack) => pack.factions ?? [])].map((faction) => [faction.id, faction.name === 'Neutral' ? 'Third Party' : faction.name])), [scenario.factions, selectedPacks])
  const availableRoles = useMemo(() => selectedRoles.filter((role) => !role.categories.includes('Status')), [selectedRoles])
  const spiritRoles = selectedRoles.filter((role) => role.categories.includes('Status') && role.traits.includes(TRAIT.spirit))
  const possibleSpirits = spiritRoles.filter((role) => roleConfig[role.id]?.possible)
  const filterPack = selectedPacks.find(pack => pack.id === packFilter)
  const matchingRoles = availableRoles.filter(role => {
    const config = roleConfig[role.id]
    return (!filterPack || filterPack.roleIds.includes(role.id)) &&
      (roleFilter === 'All' || (config?.possible && (roleFilter === 'Possible' || config.exact > 0))) &&
      role.meta.name.toLowerCase().includes(roleSearch.trim().toLowerCase())
  })
  const activeRoles = availableRoles.filter((role) => roleConfig[role.id]?.possible)
  const exactDeck = activeRoles.flatMap((role) => Array.from({ length: roleConfig[role.id].exact }, () => role.id))
  const wolvesOnly = roleOptions[HIDDEN_ROLE.goblin]?.wolvesOnly ?? (factionPolicies?.[HIDDEN_ROLE.goblin]?.faction === FACTION.wolves)
  const vagrantMode = roleOptions[DARKEST_ROLE.vagrant]?.victoryMode === 'day' ? 'day' : 'players'
  const vagrantTarget = Math.max(vagrantMode === 'day' ? 2 : 1, Number(roleOptions[DARKEST_ROLE.vagrant]?.victoryTarget ?? (vagrantMode === 'day' ? 3 : 6)))
  const resolvedRoleOptions: NonNullable<GameSetup['roleOptions']> = {
    ...roleOptions,
    [HIDDEN_ROLE.goblin]: { wolvesOnly: Boolean(wolvesOnly) },
    [DARKEST_ROLE.vagrant]: {
      ...(roleOptions[DARKEST_ROLE.vagrant] ?? {}),
      victoryMode: vagrantMode,
      victoryTarget: vagrantTarget,
      victoryMessage: vagrantMode === 'day' ? `Survive to Day ${vagrantTarget}.` : `Survive until ${vagrantTarget} or fewer players remain.`,
    },
  }
  const publicRoles: PublicRoleRange[] = [
    ...activeRoles.map((role) => ({ roleId: role.id, min: roleConfig[role.id].min, max: roleConfig[role.id].max })),
    ...possibleSpirits.map((role) => ({ roleId: role.id, min: 0, max: role.multiplicity.max })),
  ]
  const publicSetupFacts = { packIds, publicRoles, nightOrder }
  const possibleFactionIds = publiclyPossibleFactions(publicSetupFacts, selectedRoles)
  const possibleFactionSet = new Set(possibleFactionIds)
  const resolvedFactionPolicies = Object.fromEntries(activeRoles.map((role) => {
    const current = factionPolicies?.[role.id]
    if (role.id !== HIDDEN_ROLE.goblin && current && possibleFactionSet.has(current.faction)) return [role.id, current]
    const recommendation = [...(role.factionRecommendations ?? [])].filter((entry) => !entry.when || publicRequirementsMet(entry.when, publicSetupFacts, selectedRoles)).sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0)).find((entry) => entry.autoDefault && possibleFactionSet.has(entry.faction))
    const faction = recommendation?.faction ?? role.faction
    const winScope = faction === role.faction
      ? (role.factionWinScope ?? (faction === FACTION.anyShadow || faction === FACTION.anyHuman ? 'alignment' : 'exact'))
      : (faction === FACTION.anyShadow || faction === FACTION.anyHuman ? 'alignment' : 'exact')
    return [role.id, { faction, winScope }]
  })) as GameSetup['factionPolicies']
  const silentNightBlockers = spokenTurnBlockers(publicSetupFacts, selectedRoles)
  const nightOrderEntries = publicNightOrder(publicSetupFacts, selectedRoles, scenario.nightOrder).flatMap((abilityId) => {
    const owners = activeRoles.filter((role) => {
      const ability = role.abilities.find((candidate) => candidate.id === abilityId)
      return ability && publicRequirementsMet(ability.publicRequirements, { packIds, publicRoles }, selectedRoles)
    })
    const ability = owners.flatMap((role) => role.abilities).find((candidate) => candidate.id === abilityId)
    return ability && owners.length ? [{ id: abilityId, name: displayActionLabel(capitaliseLabel(ability.name)), roles: owners.map((role) => role.meta.name), spoken: Boolean(ability.turnDependency?.requiresSpokenCall) }] : []
  })
  const gardenedPlayers = reconcileGardenedSeats(players, exactDeck)
  const setup: GameSetup = {
    discussionSeconds: minutes * 60, scenarioId, packIds, players: gardenedPlayers.map((player) => assignment === 'random' ? { ...player, lockedRoleId: undefined } : player), publicRoles, exactDeck, assignment, distributeRolesInApp,
    nightOrder: nightOrderEntries.map((entry) => entry.id), silentNight, absentRoleSelections, factionPolicies: resolvedFactionPolicies, roleOptions: resolvedRoleOptions, seed: Math.floor(Date.now() % 0xffffffff), rules: { scenario, roles: selectedRoles },
  }
  const informationRequirements = absentRoleRequirements(setup, selectedRoles, scenario)
  const informationCandidates = absentRoleCandidates(setup, selectedRoles)
  const reconciledInformation = reconcileAbsentRoleSelections(setup, selectedRoles, scenario)
  setup.absentRoleSelections = reconciledInformation
  const informationChanged = JSON.stringify(reconciledInformation) !== JSON.stringify(absentRoleSelections)
  const validation = validateSetup(setup)

  useEffect(() => { window.scrollTo({ top: 0 }) }, [step])
  useEffect(() => {
    const list = roleList.current
    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: 'start' })
  }, [roleFilter, packFilter, roleSearch])
  useEffect(() => {
    if (informationChanged) {
      setAbsentRoleSelections(reconciledInformation)
      setInformationNotice('The roles changed. Choices that are no longer eligible have been removed. Review the information before starting.')
    }
  }, [informationChanged, reconciledInformation])
  useEffect(() => {
    if (gardenedPlayers !== players) {
      setPlayers(gardenedPlayers)
      setAllocationNotice('The deck changed. Seats without an available card have returned to Shuffle this seat.')
    }
  }, [gardenedPlayers, players])
  useEffect(() => {
    if (silentNightBlockers.length && silentNight) {
      setSilentNight(false)
      setSetupNotice(initialSetup?.setupWarnings?.[0] ?? 'Silent Night was turned off because this setup includes a role that depends on a spoken night turn.')
    }
  }, [initialSetup, silentNightBlockers.length, silentNight])

  function togglePack(id: string) { setPackIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]) }
  function updatePlayer(id: string, patch: Partial<PlayerSetup>) { setPlayers((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item)) }
  function pasteNames(start: number, names: string[]) {
    // Keep existing names and IDs, including seats shared with a saved group.
    const seats = [...players]
    let index = start
    for (const name of names) {
      while (seats[index]?.name.trim()) index++
      seats[index] = seats[index] ? { ...seats[index], name } : player(name)
      index++
    }
    if (start === 0 && players.every(seat => !seat.name.trim() && !seat.lockedRoleId)) {
      seats.splice(Math.max(3, names.length))
    }
    setPlayers(seats)
    setError('')
  }
  function setPossible(roleId: string, value: boolean) {
    const role = [...availableRoles, ...spiritRoles].find((item) => item.id === roleId)
    if (!role) return
    setRoleConfig((current) => ({ ...current, [roleId]: { ...(current[roleId] ?? defaultRoleConfig(role)), possible: value } }))
  }
  function setAllPossible(value: boolean) {
    setExpandedRole('')
    setRoleFilter('All')
    setRoleConfig((current) => Object.fromEntries([...availableRoles, ...spiritRoles].map((role) => [role.id, { ...(current[role.id] ?? defaultRoleConfig(role)), possible: value }])))
  }
  function updateRole(roleId: string, key: keyof RoleConfig, value: number) {
    setRoleConfig((current) => {
      const role = availableRoles.find((item) => item.id === roleId)
      if (!role) return current
      const next = { ...(current[roleId] ?? defaultRoleConfig(role, true)), [key]: Math.max(0, value) }
      next.max = Math.max(next.min, next.max); next.exact = Math.max(next.min, Math.min(next.max, next.exact))
      return { ...current, [roleId]: next }
    })
  }
  function updateFactionPolicy(roleId: string, faction: string) {
    const role = selectedRoles.find((entry) => entry.id === roleId)
    if (!role || !possibleFactionSet.has(faction)) return
    const winScope = faction === FACTION.anyShadow || faction === FACTION.anyHuman ? 'alignment' : 'exact'
    setFactionPolicies((current) => ({ ...(current ?? {}), [roleId]: { faction, winScope } }))
  }
  function configureVagrant(mode: 'players' | 'day', target: number) {
    const value = Math.max(mode === 'day' ? 2 : 1, Math.floor(target || 0))
    setRoleOptions((current) => ({
      ...current,
      [DARKEST_ROLE.vagrant]: {
        ...(current[DARKEST_ROLE.vagrant] ?? {}),
        victoryMode: mode,
        victoryTarget: value,
        victoryMessage: mode === 'day' ? `Survive to Day ${value}.` : `Survive until ${value} or fewer players remain.`,
      },
    }))
  }
  function addPlayerWithRole() {
    const name = newPlayerName.trim()
    const role = activeRoles.find((entry) => entry.id === newPlayerRoleId)
    const config = role && roleConfig[role.id]
    if (!name || !role || !config) return setError('Enter a player name and choose an available role.')
    if (players.some((entry) => entry.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) return setError('Every player needs a unique name.')
    if (config.exact >= role.multiplicity.max) return setError(`${role.meta.name} is already at its maximum number of copies.`)
    setPlayers((current) => [...current, { id: crypto.randomUUID(), name, lockedRoleId: role.id }])
    setRoleConfig((current) => {
      const previous = current[role.id] ?? defaultRoleConfig(role, true)
      const exact = previous.exact + 1
      return { ...current, [role.id]: { ...previous, possible: true, exact, max: Math.max(previous.max, exact) } }
    })
    setAssignment('locked-random')
    setNewPlayerName(''); setNewPlayerRoleId(''); setError('')
  }
  function moveNight(abilityId: string, direction: -1 | 1) {
    const visibleIndex = nightOrderEntries.findIndex((entry) => entry.id === abilityId), destination = visibleIndex + direction
    if (visibleIndex < 0 || destination < 0 || destination >= nightOrderEntries.length) return
    const next = publicNightOrder(publicSetupFacts, selectedRoles, scenario.nightOrder), targetId = nightOrderEntries[destination].id
    const sourceIndex = next.indexOf(abilityId), targetIndex = next.indexOf(targetId)
    if (sourceIndex < 0 || targetIndex < 0) return
    ;[next[sourceIndex], next[targetIndex]] = [next[targetIndex], next[sourceIndex]]; setNightOrder(next)
  }
  const seatNames = players.map(item => item.name.trim().toLowerCase())
  function nameIssue(index: number) {
    const name = seatNames[index]
    if (!name) return 'Enter a name or remove this seat.'
    const first = seatNames.indexOf(name)
    if (first !== index) return `Same name as seat ${first + 1}. Use a distinct name.`
  }
  function nextStep() {
    if (step === 0 && !packIds.length) return setError('Attach at least one pack.')
    if (step === 1) {
      if (players.length < 3) return setError('Add at least three players.')
      setCheckNames(true)
      const invalid = players.findIndex((_, index) => nameIssue(index))
      if (invalid >= 0) {
        setError('')
        nameInputs.current[invalid]?.focus()
        return
      }
      setCheckNames(false)
      setRoleSearch(''); setPackFilter(''); setRoleFilter('All'); setExpandedRole('')
    }
    setError(''); setStep((current) => Math.min(4, current + 1))
  }
  async function start() {
    if (starting) return
    if (!validation.valid) return setError(validation.issues.filter((issue) => issue.severity === 'error').map((issue) => issue.message).join(' '))
    setStarting(true); setError('')
    try { await onStart(setup) }
    catch { setError('Could not save this game. Please try again.'); setStarting(false) }
  }

  return <div className="setup-page page-width">
    <div className="page-heading"><div><span className="eyebrow">NEW GAME</span><h1>Prepare the village</h1></div><button className="icon-button" onClick={onCancel}><X /> Cancel</button></div>
    <ol className="steps" aria-label="Game setup">{['Rules', 'Players', 'Role pool', 'Night mode', 'Deal & review'].map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined} className={index === step ? 'active' : index < step ? 'complete' : ''}><span>{index < step ? <Check /> : index + 1}</span><small>{label}</small></li>)}</ol>

    <section className="setup-card">
      {step === 0 && <>
        <div className="section-title"><div><div><h2>Choose role packs</h2><p>Select the packs you want to play with.</p></div></div></div>
        {scenarios.length > 1 && <label className="field"><span>Scenario</span><select value={scenarioId} onChange={(event) => { const next = scenarios.find((item) => item.id === event.target.value)!; setScenarioId(next.id); setPackIds(next.defaultPackIds); setNightOrder(next.nightOrder) }}>{scenarios.map((item) => <option key={item.id} value={item.id}>{item.meta.name}</option>)}</select></label>}
        {scenarios.length > 1 && <div className="scenario-preview"><strong>{scenario.meta.name}</strong><p>{scenario.description}</p></div>}
        <div className="choice-grid">{packs.map((pack) => <button key={pack.id} className={`choice-card ${packIds.includes(pack.id) ? 'selected' : ''}`} aria-pressed={packIds.includes(pack.id)} onClick={() => togglePack(pack.id)}>
          <PackIcon id={pack.id} />
          <div><strong>{pack.meta.name}</strong><p>{pack.roles.filter((role) => !role.categories.includes('Status')).length} dealt roles · {pack.id === PACK_ID ? 'Base game' : pack.meta.builtIn ? 'Expansion' : 'Custom'}</p></div>
          <span className="check-box">{packIds.includes(pack.id) && <Check />}</span>
        </button>)}</div>
      </>}

      {step === 1 && <>
        <div className="section-title"><div><div><h2>Who is playing?</h2><p>Type each name or paste a list into an empty seat, one name per line.</p></div></div><span className="count-pill"><Users /> {players.length} players</span></div>
        <GroupPicker players={players} onChange={setPlayers} />
        <p className="reorder-hint">Drag the handles to match clockwise seating order.</p>
        <ReorderableList items={players} onChange={setPlayers} ariaLabel="Player seating order" renderItem={(item, index) => {
          const issue = checkNames && nameIssue(index)
          const last = index === players.length - 1
          return <div className="setup-player-fields">
            <input ref={input => { nameInputs.current[index] = input }} aria-label={`Player ${index + 1} name`}
              aria-invalid={!!issue} aria-describedby={issue ? 'issue-' + item.id : undefined}
              value={item.name} placeholder={`Player ${index + 1}`} autoCapitalize="words" enterKeyHint={last ? 'done' : 'next'}
              onChange={event => updatePlayer(item.id, { name: event.target.value })}
              onKeyDown={event => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                if (last) event.currentTarget.blur()
                else nameInputs.current[index + 1]?.focus()
              }}
              onPaste={event => {
                if (item.name.trim()) return
                const list = event.clipboardData.getData('text/plain').split(/[\r\n]+/).map(line => line.trim()).filter(Boolean)
                if (list.length < 2) return
                event.preventDefault()
                pasteNames(index, list)
              }} />
            <button className="icon-button danger" aria-label={`Remove ${item.name || `player ${index + 1}`}`} disabled={players.length <= 3}
              onClick={() => setPlayers(current => current.filter(candidate => candidate.id !== item.id))}><X /></button>
            {issue && <small className="seat-issue" id={'issue-' + item.id}>{issue}</small>}
          </div>
        }} />
        <button className="dashed-button" onClick={() => {
          setPlayers([...players, player()])
          requestAnimationFrame(() => nameInputs.current[players.length]?.focus())
        }}><Plus /> Add player</button>
      </>}

      {step === 2 && <>
        <div className="section-title"><div><div><h2>Choose the roles</h2><p>Set the range announced to the table and the number actually in play.</p></div></div><div className="heading-actions"><button className="icon-button" onClick={() => setAllPossible(true)}><Check /> Select all</button><button className="icon-button" onClick={() => setAllPossible(false)}><X /> Clear all</button></div></div>
        <div className="role-picker" ref={roleList}>
          <div className="role-tools">
            <div className="deck-meter"><span className={exactDeck.length === players.length ? 'ok' : ''}>{exactDeck.length} / {players.length}</span><div><i style={{ width: `${Math.min(100, (exactDeck.length / Math.max(1, players.length)) * 100)}%` }} /></div><small>{exactDeck.length === players.length ? 'Deck complete' : `${Math.abs(players.length - exactDeck.length)} role${Math.abs(players.length - exactDeck.length) === 1 ? '' : 's'} ${exactDeck.length < players.length ? 'still needed' : 'too many'}`}</small></div>
            <div className="role-search">
              <Search aria-hidden="true" />
              <input type="search" aria-label="Find a role" placeholder="Find a role…" value={roleSearch} onChange={event => setRoleSearch(event.target.value)} />
              {selectedPacks.length > 1 && <select aria-label="Filter by pack" value={filterPack?.id ?? ''} onChange={event => setPackFilter(event.target.value)}>
                <option value="">All packs</option>
                {selectedPacks.map(pack => <option key={pack.id} value={pack.id}>{pack.meta.name}</option>)}
              </select>}
            </div>
            <div className="role-filters" role="group" aria-label="Filter roles">
              {['All', 'Possible', 'In play'].map(filter => <button key={filter} aria-pressed={roleFilter === filter} onClick={() => setRoleFilter(filter)}>{filter}</button>)}
            </div>
          </div>
          {!matchingRoles.length && <p role="status">No roles match these filters.</p>}
          <div className="role-config-table">
            <div className="role-config-head"><span>Available role</span><span>Announced min</span><span>Announced max</span><span>In play</span></div>
            {matchingRoles.map((role) => {
              const config = roleConfig[role.id] ?? defaultRoleConfig(role)
              const expanded = config.possible && expandedRole === role.id
              return <div data-in-play={config.exact > 0 && config.possible} className={`role-config-row ${config.possible ? 'enabled' : ''}${expanded ? ' expanded' : ''}`} key={role.id}>
                <label className="role-check"><input type="checkbox" checked={config.possible} onChange={(event) => { setPossible(role.id, event.target.checked); setExpandedRole(event.target.checked ? role.id : '') }} /><span className="check-box">{config.possible && <Check />}</span><div><strong>{role.meta.name}</strong><small>{[roleTeamLabel(role, factionNames.get(role.faction)), ...moderatorTraits(role.traits, role.traitDefinitions ?? []).map((trait) => trait.label)].join(' · ')}</small></div></label>
                {config.possible && <button className="role-counts" aria-label={`Edit ${role.meta.name} counts`} aria-expanded={expanded} onClick={() => setExpandedRole(expanded ? '' : role.id)}>
                  <span>{config.exact} in play<small>{config.min === config.max ? config.min : `${config.min}–${config.max}`} announced</small></span>
                  {expanded ? <ChevronUp /> : <ChevronDown />}
                </button>}
                <div className="role-config-control"><small>Announced min</small><Stepper label={`${role.meta.name} announced minimum`} max={players.length} value={config.min} disabled={!config.possible} onChange={(value) => updateRole(role.id, 'min', value)} /></div>
                <div className="role-config-control"><small>Announced max</small><Stepper label={`${role.meta.name} announced maximum`} min={config.min} value={config.max} disabled={!config.possible} onChange={(value) => updateRole(role.id, 'max', value)} /></div>
                <div className="role-config-control"><small>In play</small><ExactCount seats={players.length} role={role} config={config} onChange={(value) => updateRole(role.id, 'exact', value)} /></div>
              </div>
            })}
          </div>
        </div>
        {activeRoles.some(role => role.id === HIDDEN_ROLE.goblin) && <section className="role-option-card" aria-label="Goblin victory">
          <h3>Goblin wins with</h3>
          <div className="segmented">{[false, true].map(only => <button key={String(only)} type="button"
            aria-pressed={wolvesOnly === only} className={wolvesOnly === only ? 'active' : ''}
            onClick={() => setRoleOptions(current => ({ ...current, [HIDDEN_ROLE.goblin]: { wolvesOnly: only } }))}>
            {only ? 'Wolf Pack only' : 'Any Shadow'}
          </button>)}</div>
          <p>At least two Little Folk must still be alive. The Goblin wakes with the Little Folk.</p>
        </section>}
        <details className="faction-policy-option">
          <summary><div><span className="section-kicker">OPTIONAL</span><strong>Alternate win conditions</strong><small>Change which side a selected role wins with for this game.</small></div><ChevronDown /></summary>
          <div className="faction-policy-list">{activeRoles.filter(role => role.id !== HIDDEN_ROLE.goblin).map((role) => { const currentFaction = resolvedFactionPolicies?.[role.id]?.faction ?? role.faction; const recommendedFactions = [...(role.factionRecommendations ?? [])].filter((entry) => (!entry.when || publicRequirementsMet(entry.when, publicSetupFacts, selectedRoles)) && possibleFactionSet.has(entry.faction)); const recommendedIds = new Set(recommendedFactions.map((entry) => entry.faction)); const otherFactions = possibleFactionIds.filter((faction) => faction !== role.faction && !recommendedIds.has(faction)); const reason = recommendedFactions.find((entry) => entry.faction === currentFaction)?.reason; return <article className="faction-policy-row" key={role.id}>
            <div><strong>{role.meta.name}</strong><small>Normally wins with {factionNames.get(role.faction) ?? role.faction.split('.').at(-1)}</small></div>
            <label className="faction-policy-control"><span>Wins as</span><select aria-label={`${role.meta.name} wins as`} value={currentFaction} onChange={(event) => updateFactionPolicy(role.id, event.target.value)}><option value={role.faction}>{factionNames.get(role.faction) ?? role.faction.split('.').at(-1)} · role default</option>{recommendedFactions.filter((entry) => entry.faction !== role.faction).length > 0 && <optgroup label="Recommended for this setup">{recommendedFactions.filter((entry) => entry.faction !== role.faction).map((entry) => <option key={entry.faction} value={entry.faction}>{factionNames.get(entry.faction) ?? entry.faction.split('.').at(-1)}</option>)}</optgroup>}{otherFactions.length > 0 && <optgroup label="Other publicly possible factions">{otherFactions.map((faction) => <option key={faction} value={faction}>{factionNames.get(faction) ?? faction.split('.').at(-1)}</option>)}</optgroup>}</select><em>{resolvedFactionPolicies?.[role.id]?.winScope === 'alignment' ? 'Whole alignment' : 'Exact faction'}{reason ? ` · ${reason}` : ''}</em></label>
          </article> })}</div>
        </details>
        {activeRoles.some((role) => role.id === DARKEST_ROLE.vagrant) && <section className="role-option-card" aria-label="Vagrant survival condition">
          <span className="section-kicker">PRIVATE ROLE OPTION</span>
          <h3>Vagrant survival condition</h3>
          <p>The Vagrant will be shown this goal privately on Night 0.</p>
          <div className="segmented"><button type="button" className={vagrantMode === 'players' ? 'active' : ''} onClick={() => configureVagrant('players', vagrantMode === 'players' ? vagrantTarget : 6)}>Player threshold</button><button type="button" className={vagrantMode === 'day' ? 'active' : ''} onClick={() => configureVagrant('day', vagrantMode === 'day' ? vagrantTarget : 3)}>Day target</button></div>
          <label className="field"><span>{vagrantMode === 'day' ? 'Survive to day' : 'Win when this many or fewer players remain'}</span><input type="number" min={vagrantMode === 'day' ? 2 : 1} max={vagrantMode === 'day' ? 99 : Math.max(players.length, vagrantTarget)} value={vagrantTarget} onChange={(event) => configureVagrant(vagrantMode, Number(event.target.value))} /></label>
          <div className="private-option-preview"><Eye /><span>Night 0 reveal</span><strong>{resolvedRoleOptions[DARKEST_ROLE.vagrant].victoryMessage as string}</strong></div>
        </section>}
      </>}

      {step === 2 && spiritRoles.length > 0 && <section className="spirit-options" aria-label="Possible Spirits">
        <h3>Possible Spirits</h3><p className="muted">Choose which Spirits may be assigned after a death. They are not part of the starting deck.</p>
        <div className="choice-grid">{spiritRoles.map((role) => <label className={`choice-card ${roleConfig[role.id]?.possible ? 'selected' : ''}`} key={role.id}>
          <input type="checkbox" aria-label={`${role.meta.name} possible`} checked={roleConfig[role.id]?.possible ?? false} onChange={(event) => setPossible(role.id, event.target.checked)} />
          <div><strong>{role.meta.name}</strong><p>{roleSummary(role, resolvedRoleOptions)}</p></div>
        </label>)}</div>
      </section>}

      {step === 3 && <>
        <div className="section-title"><div><div><h2>Choose the night procedure</h2><p>This changes which role prompts the moderator sees.</p></div></div></div>
        <div className="night-mode-explainer"><MoonIcon /><div><strong>Why this matters</strong><p>In Silent Night, the app shows <em>only roles actually in the game</em> and tells you who to wake by tapping them. In Read Aloud mode, every publicly possible role is called so the table cannot infer which roles were dealt.</p></div></div>
        <div className="night-mode-options" role="radiogroup" aria-label="Night procedure">
          <button type="button" role="radio" aria-checked={!silentNight} className={`choice-card night-mode ${!silentNight ? 'selected' : ''}`} onClick={() => setSilentNight(false)}><span className="check-box">{!silentNight && <Check />}</span><div><strong>Read role calls aloud</strong><p>The app gives you a natural caption for every possible role action. Read it to the table, pause briefly, then continue.</p></div></button>
          <button type="button" role="radio" aria-checked={silentNight} disabled={silentNightBlockers.length > 0} className={`choice-card night-mode ${silentNight ? 'selected' : ''} ${silentNightBlockers.length ? 'unavailable' : ''}`} onClick={() => setSilentNight(true)}><span className="check-box">{silentNight && <Check />}</span><div><strong>Silent Night</strong><p>{silentNightBlockers.length ? `Unavailable: ${silentNightBlockers.map((blocker) => blocker.roleName).join(', ')} needs a spoken turn.` : 'No role names are called. Only roles that are actually in play appear, and the moderator wakes those players by touch.'}</p></div></button>
        </div>
        {setupNotice && <p className="warning-box" role="status">{setupNotice}</p>}
      </>}

      {step === 4 && <>
        <div className="section-title"><div><div><h2>Deal and review</h2><p>Confirm the seating order, choose how roles are assigned, then review the night order.</p></div></div></div>
        <section className="final-seating" aria-label="Final seating order">
          <div className="subsection-heading"><div><h3>Final seating order</h3><p>Drag players into their clockwise order. This order is used throughout the game.</p></div><span className="count-pill"><Users /> {players.length}</span></div>
          <ReorderableList items={players} onChange={setPlayers} ariaLabel="Final player seating order" renderItem={(item, index) => <div className="setup-player-fields final"><input aria-label={`Final player ${index + 1} name`} value={item.name} onChange={(event) => updatePlayer(item.id, { name: event.target.value })} autoCapitalize="words" />{item.lockedRoleId && <small>{selectedRoles.find((role) => role.id === item.lockedRoleId)?.meta.name}</small>}</div>} />
          <div className="add-player-role">
            <div><strong>Add player with role</strong><small>The new seat is gardened to this role; other unassigned seats remain shuffled.</small></div>
            <input aria-label="New player name" value={newPlayerName} placeholder="Player name" onChange={(event) => setNewPlayerName(event.target.value)} />
            <select aria-label="New player role" value={newPlayerRoleId} onChange={(event) => setNewPlayerRoleId(event.target.value)}><option value="">Choose role…</option>{activeRoles.filter((role) => roleConfig[role.id].exact < role.multiplicity.max).map((role) => <option key={role.id} value={role.id}>{role.meta.name}</option>)}</select>
            <button type="button" className="secondary" onClick={addPlayerWithRole}><Plus /> Add player</button>
          </div>
        </section>
        <div className="deal-options single" aria-label="Before dealing">
          <button type="button" aria-pressed={distributeRolesInApp} className={`choice-card deal-option ${distributeRolesInApp ? 'selected' : ''}`} onClick={() => setDistributeRolesInApp((value) => !value)}><span className="check-box">{distributeRolesInApp && <Check />}</span><div><strong>Use app to distribute roles</strong><p>Pass the phone around. Each player picks a card, reads their role and presses Ready.</p>{distributeRolesInApp && assignment === 'locked-random' && <p>Selected seats receive their assigned card. Other players draw from the remaining deck.</p>}</div></button>
        </div>
        {allocationNotice && <p className="allocation-notice" role="status">{allocationNotice}</p>}
        <div className="segmented"><button className={assignment === 'random' ? 'active' : ''} onClick={() => setAssignment('random')}><Shuffle /> Random allocation</button><button className={assignment === 'locked-random' ? 'active' : ''} onClick={() => setAssignment('locked-random')}><Leaf /> Gardened allocation</button></div>
        {assignment === 'locked-random' && <div className="assignment-list">{players.map((item) => <label key={item.id}><span>{item.name}</span><select value={item.lockedRoleId ?? ''} onChange={(event) => updatePlayer(item.id, { lockedRoleId: event.target.value || undefined })}><option value="">Shuffle this seat</option>{activeRoles.filter((role) => roleConfig[role.id].exact > 0).map((role) => { const usedElsewhere = players.filter((player) => player.id !== item.id && player.lockedRoleId === role.id).length; const unavailable = usedElsewhere >= roleConfig[role.id].exact && item.lockedRoleId !== role.id; return <option key={role.id} value={role.id} disabled={unavailable}>{role.meta.name}</option> })}</select></label>)}</div>}
        {informationRequirements.length > 0 && <section className="setup-information" aria-label="Role information">
          <h3>Role information</h3>
          {informationNotice && <p role="status" className="allocation-notice">{informationNotice}</p>}
          {informationRequirements.map(requirement => {
            const selected = reconciledInformation[requirement.roleId]?.[requirement.abilityId] ?? []
            return <fieldset key={`${requirement.roleId}:${requirement.abilityId}`}>
              <legend>{requirement.roleName} · {requirement.abilityName}</legend>
              <p>Choose at least {requirement.minimum} possible roles that are not in the deck. Tell the player these roles on Night 0.</p>
              <div className="prepared-role-options">{informationCandidates.map(id => {
                const name = selectedRoles.find(role => role.id === id)!.meta.name
                return <label key={id} className={selected.includes(id) ? 'selected' : ''}>
                  <input type="checkbox" checked={selected.includes(id)} aria-label={`${requirement.roleName}: reveal ${name}`} onChange={() => setAbsentRoleSelections(current => ({ ...current, [requirement.roleId]: { ...current[requirement.roleId], [requirement.abilityId]: selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id] } }))} />
                  <span>{name}</span>
                </label>
              })}</div>
              <p aria-live="polite">{selected.length} selected · minimum {requirement.minimum}</p>
              {informationCandidates.length < requirement.minimum && <p className="error-banner">Not enough absent roles. Go back and add more possible roles, or change the deck.</p>}
            </fieldset>
          })}
        </section>}
        <details className="tool-panel"><summary>Discussion timer · {minutes ? `${minutes} min` : 'Count up'}</summary>
          <label className="field">Minutes per discussion (0 counts up)
            <input type="number" inputMode="numeric" min={0} max={180} value={minutes} onFocus={event => event.target.select()} onChange={event => setMinutes(Math.max(0, Math.min(180, Math.floor(Number(event.target.value)))))} />
          </label>
        </details>
        <div className="review-grid"><div><h3>Game summary</h3><dl><div><dt>Scenario</dt><dd>{scenario.meta.name}</dd></div><div><dt>Players</dt><dd>{players.length}</dd></div><div><dt>Possible roles</dt><dd>{publicRoles.length}</dd></div><div><dt>Roles in play</dt><dd>{exactDeck.length}</dd></div><div><dt>Night calls</dt><dd>{silentNight ? 'Silent' : 'Read aloud'}</dd></div></dl><button className="secondary" onClick={() => setShowSummary(true)}><Eye /> Preview read-aloud summary</button></div>
          <div><h3>Night order</h3><p className="muted">Actions for possible roles are shown in this order.</p><div className="night-order">{nightOrderEntries.map((entry, index) => <div key={entry.id}><span>{index + 1}</span><div className="night-action-label"><strong>{entry.name} {entry.spoken && <em className="dependency-badge">spoken turn</em>}</strong><div className="night-role-tags">{entry.roles.map((role) => <span key={role}>{role}</span>)}</div></div><button disabled={index === 0} onClick={() => moveNight(entry.id, -1)}><ChevronUp /></button><button disabled={index === nightOrderEntries.length - 1} onClick={() => moveNight(entry.id, 1)}><ChevronDown /></button></div>)}</div></div>
        </div>
        <SaveTemplate setup={setup} />
        {!validation.valid && <div className="validation-box">{validation.issues.map((item, index) => <p key={index}>{item.message}</p>)}</div>}
      </>}

      {error && <div className="error-banner">{error}</div>}
      <div className="wizard-actions"><button className="secondary" disabled={starting} onClick={() => step === 0 ? onCancel() : setStep((current) => current - 1)}><ArrowLeft /> {step === 0 ? 'Cancel' : 'Back'}</button>{step < 4 ? <button className="primary" onClick={nextStep}>Continue <ArrowRight /></button> : <button className="primary" onClick={start} disabled={!validation.valid || starting}>{starting ? 'Saving…' : distributeRolesInApp ? 'Distribute roles' : 'Deal roles & begin'} <ArrowRight /></button>}</div>
    </section>

    {showSummary && <div className="modal-backdrop" onMouseDown={() => setShowSummary(false)}><div className="modal" onMouseDown={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setShowSummary(false)}><X /></button><span className="eyebrow">READ-ALOUD LIST</span><h2>Possible roles</h2><p className="muted">This shows only the ranges announced to the players.</p><div className="public-summary">{publicRoles.map((range) => { const role = roles.find((item) => item.id === range.roleId)!; return <article key={range.roleId}><header><strong>{role.meta.name}</strong><span>{range.min === range.max ? range.min : `${range.min}–${range.max}`}</span></header><p>{roleSummary(role, resolvedRoleOptions)}</p></article> })}</div></div></div>}
  </div>
}

function ExactCount({ role, config, seats, onChange }: { seats: number; role: RoleDefinition; config: RoleConfig; onChange: (value: number) => void }) {
  if (config.max === 1) return <label className={`exact-checkbox ${config.exact === 1 ? 'checked' : ''}`}><input aria-label={`${role.meta.name} in play`} type="checkbox" checked={config.exact === 1} disabled={!config.possible || config.min === 1} onChange={(event) => onChange(event.target.checked ? 1 : 0)} /><span className="check-box">{config.exact === 1 && <Check />}</span></label>
  return <Stepper label={`${role.meta.name} in play`} min={config.min} max={Math.min(config.max, seats)} value={config.exact} disabled={!config.possible} onChange={onChange} />
}

type StepperProps = {
  label: string
  value: number
  min?: number
  max?: number
  disabled: boolean
  onChange: (value: number) => void
}

function Stepper({ label, value, min = 0, max = Number.MAX_SAFE_INTEGER, onChange, disabled }: StepperProps) {
  // Apply once on blur. The first digit of a two-digit maximum must not
  // temporarily remove cards and release their assigned seats.
  const [draft, setDraft] = useState<string>()
  function commit() {
    if (draft) {
      const count = Math.max(min, Math.min(max, Number(draft)))
      if (count !== value) onChange(count)
    }
    setDraft(undefined)
  }
  return <div className="stepper">
    <button aria-label={`Decrease ${label}`} disabled={disabled || value <= min} onClick={() => onChange(value - 1)}><Minus /></button>
    <input aria-label={label} inputMode="numeric" enterKeyHint="done" disabled={disabled} value={draft ?? value}
      onFocus={event => event.target.select()} onBlur={commit}
      onChange={event => { if (/^\d*$/.test(event.target.value)) setDraft(event.target.value) }}
      onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') setDraft(undefined)
      }} />
    <button aria-label={`Increase ${label}`} disabled={disabled || value >= max} onClick={() => onChange(value + 1)}><Plus /></button>
  </div>
}
