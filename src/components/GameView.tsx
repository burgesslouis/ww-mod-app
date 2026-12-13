import VoteEntry from './VoteEntry'
import MorningReport, { PrivateOutcomes } from './MorningReport'
import { usePhoneLayout, PrivateResult, ModeratorInstruction, Resolved, ReadAloudCaption, PlayerFacingInformation } from './InformationDisplay'
import { Privacy, HideScreen } from './Privacy'
import { useLocal } from '../ui/gameNight'
import TableView, { PlayerLookup } from './TableView'
import Discussion from './Discussion'
import { History as Timeline, Finish, stepName, Explanation } from './History'
import { roleSummary } from '../ui/labels'
import { BookOpen, ListOrdered, Moon, MoonStar, Sun, Sunrise, Search, Ellipsis, Home, AlertTriangle, ArrowRight, Check, ChevronDown, History, Plus, RotateCcw, RotateCw, Settings2, Users, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Effect, GameCommand, GameSession, PhaseDefinition, PlayerState, RoleDefinition, VoteState } from '../domain/types'
import { availableCommand, currentState, restore, phasePeriod, remainingNightSteps } from '../engine/engine'
import ReorderableList from './ReorderableList'

interface Props {
  onRematch?: (review: boolean) => void
  session: GameSession; roles: RoleDefinition[]; onChange: (session: GameSession) => void; onExit: () => void; onRules?: () => void
  onUndo: () => void; onRedo: () => void; onCommand: (command: GameCommand) => void; onReturnToSetup?: () => void
}

export function canReturnToSetup(session: GameSession): boolean {
  const state = currentState(session)
  return session.cursor === 0 && session.snapshots.length === 1 && state.pipeline === 'setup' && state.cycle === 0 && !state.gameOver && state.events.length === 1 && state.events[0]?.type === 'game.started' && (!session.roleDeal || session.roleDeal.finished)
}

function phaseTitle(title: string) {
  return title.split(/(\d+)/g).map((part, index) => part.match(/^\d+$/) ? <span className="heading-number" key={`${part}-${index}`}>{part}</span> : part)
}

export function voteUiContext(phase: PhaseDefinition | undefined, latestVoteKind?: VoteState['kind']) {
  const activeVoteKind = phase?.type === 'aggregate-vote' ? phase.vote : undefined
  return {
    activeVoteKind,
    showLatestTally: Boolean(latestVoteKind && (activeVoteKind === 'ballot' || latestVoteKind === activeVoteKind)),
  }
}

function isInformational(effect: Effect): boolean {
  if (effect.type === 'conditional') return [...effect.effects, ...(effect.otherwise ?? [])].every(isInformational)
  return effect.type.startsWith('inspect') || effect.type.startsWith('learn')
}

export default function GameView({ session, roles, onRematch, onChange, onExit, onRules, onUndo, onRedo, onCommand, onReturnToSetup }: Props) {
  const state = currentState(session)
  const pending = useMemo(() => availableCommand(state), [state])
  const phone = usePhoneLayout()
  const [saving, setSaving] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [error, setError] = useState('')
  const menu = useRef<HTMLDialogElement>(null)
  const [lookup, setLookup] = useState<string>()
  const [nightColours, setNightColours] = useLocal<'Auto' | 'On' | 'Off'>('night-colours', 'Auto')
  const [awake, setAwake] = useState(false)
  const [showTable, setShowTable] = useState(false)
  const [showOrder, setShowOrder] = useState(false)
  const [showTrace, setShowTrace] = useState(false)
  const [overrideId, setOverrideId] = useState<string>()
  const [undoNotice, notifyUndo] = useState('')
  useEffect(() => {
    if (!undoNotice) return
    const id = setTimeout(() => notifyUndo(''), 3500)
    return () => clearTimeout(id)
  }, [undoNotice])
  function undoLast() {
    notifyUndo(stepName(session, session.cursor))
    onUndo()
  }
  const [showPublic, setShowPublic] = useState(false)
  const [showPlayers, setShowPlayers] = useState(false)

  const alive = state.players.filter((player) => player.alive)
  const phases = state.pipeline === 'setup' ? state.rules.scenario.setupPipeline : state.rules.scenario.cyclePipeline
  const { activeVoteKind, showLatestTally } = voteUiContext(phases[state.phaseIndex], state.votes?.kind)
  const roleFor = (id: string) => state.rules.roles.find((role) => role.id === id) ?? roles.find((role) => role.id === id)
  const label = (id: string): string => state.players.find((player) => player.id === id)?.name ?? roleFor(id)?.meta.name ?? id.split('.').at(-1) ?? id
  const victoryMessage = [...state.events].reverse().find((event) => event.type === 'victory.check' && event.visibility === 'public')?.message.replace(/^Game over\.\s*/, '')
  const formatList = (items: string[]): string => items.length < 2 ? items[0] ?? '' : items.length === 2 ? `${items[0]} and ${items[1]}` : `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`

  async function submit(command: GameCommand) {
    if (saving) return
    notifyUndo('')
    setSaving(true)
    setError('')
    try {
      await onCommand(command)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That command could not be applied.')
    } finally {
      setSaving(false)
    }
  }
  function pickTarget(id: string) {
    if (pending.type !== 'choose' || saving) return
    if (instant) {
      submit({ type: 'choose', actorId: pending.actorId, abilityId: pending.abilityId, targets: [id] })
    } else toggleTarget(id)
  }
  function toggleTarget(id: string) {
    if (pending.type !== 'choose') return
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : current.length < pending.max ? [...current, id] : pending.max === 1 ? [id] : current)
  }
  const voteResult = pending.type === 'advance' && pending.kind === 'vote-result'
  const period = voteResult ? 'day' : phasePeriod(state)
  const morning = pending.type === 'advance' && pending.kind === 'morning' ? state.morningReport : undefined
  const phaseLabel = state.gameOver ? 'FINAL' : morning ? `MORNING ${morning.day}` : period === 'setup' ? 'N0' : period === 'day' ? `DAY ${state.cycle}` : period === 'morning' ? `MORNING ${state.cycle + 1}` : `N${state.cycle}`

  const night = !morning && !state.gameOver && (period === 'night' || period === 'setup')
  const dim = nightColours === 'On' || (nightColours === 'Auto' && night)
  const PhaseIcon = morning ? Sunrise : night ? Moon : Sun
  const actor = pending.type === 'choose' ? state.players.find(player => player.id === pending.actorId) : undefined
  const ability = actor && pending.type === 'choose' ? roleFor(actor.roleId)?.abilities.find(item => item.id === pending.abilityId) : undefined
  const instant = pending.type === 'choose' && pending.max === 1 && !!ability &&
    ability.effects.some(effect => effect.type.startsWith('inspect')) && ability.effects.every(isInformational)
  const reveal = pending.type === 'advance' && (pending.privateResult || pending.kind === 'bite-reveal')
  const inlineInfo = pending.type === 'choose' && pending.max === 0 && Boolean(pending.information?.length || pending.participantLabel)
  const wake = !awake && pending.type === 'choose' && (inlineInfo || pending.candidates.length > 0) ? pending.wake : undefined
  const ready = reveal || (inlineInfo && !wake)
  const playerFacing = reveal || pending.type === 'choose'
  const compact = phone || playerFacing
  const showContext = !morning && !playerFacing
  const noTargets = pending.type === 'choose' && !pending.candidates.length && pending.max > 0
  const groupChoice = ability?.wakeGroup ? actor : undefined
  const groupName = ability?.wakeGroup?.label ?? ability?.simultaneous?.label
  const sleepCue = night && groupName && <p className="sleep-cue"><Moon aria-hidden="true" />
    {state.setup.silentNight ? 'Signal the group to go back to sleep.' : `“${groupName}, please go back to sleep.”`}
  </p>
  const decision = groupChoice && pending.type === 'choose' && <>
    <div className="acting-player"><strong>{groupChoice.name} decides</strong></div>
    {!pending.wake && pending.participantIds && pending.participantIds.length > 1 &&
      <p className="phase-instruction">Wake {formatList(pending.participantIds.map(label))} together</p>}
  </>
  const roleHeading = pending.type === 'choose' && !pending.participantLabel && actor && ability &&
    ability.kind !== 'shared-faction' ? roleFor(actor.roleId)?.meta.name : undefined
  const heading = wake && pending.type === 'choose' ? pending.participantLabel ?? roleHeading ?? ability?.name : roleHeading
  // Reactions need the moderator's timing cue during another role's call.
  const prompt = !ability?.turnDependency && ability?.callout?.trim()
  const undoButton = <button className="icon-button" onClick={undoLast} disabled={saving || session.cursor <= 0} aria-label="Undo" title="Undo"><RotateCcw /></button>
  const gameActions = <>
    {night && <button className="icon-button" onClick={() => setShowOrder(true)}><ListOrdered /> Night order</button>}
    {onReturnToSetup && canReturnToSetup(session) && <button className="icon-button edit-setup-button" onClick={onReturnToSetup}><Settings2 /> Edit setup</button>}
    {compact && <button className="icon-button" onClick={() => setLookup('')}><Search /> Player lookup</button>}
    <button className="icon-button" onClick={() => setShowPlayers(true)}><Users /> Players</button>
    {!compact && undoButton}
    <label className="night-setting"><Moon /> Night colours
      <select value={nightColours} onChange={event => setNightColours(event.target.value as typeof nightColours)}>
        <option>Auto</option><option>On</option><option>Off</option>
      </select>
    </label>
    <button className="icon-button" onClick={() => { notifyUndo(''); onRedo() }} disabled={saving || session.cursor >= session.snapshots.length - 1} title="Redo"><RotateCw />{compact && 'Redo'}</button>
    <button className="icon-button" onClick={() => setShowTrace(true)}><History /> History</button>
    <button className="icon-button" onClick={() => setOverrideId('')}><Settings2 /> Override</button>
  </>
  const stage = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    setAwake(false)
    setSelected([])
    setError('')
    setShowTable(false)
    setShowOrder(false)
    if (menu.current?.open) menu.current.close()
  }, [state])
  useLayoutEffect(() => {
    if (compact) stage.current?.scrollIntoView?.({ block: 'start' })
  }, [compact, session.cursor, wake])

  return <Privacy><div ref={stage} data-theme={dim ? "night" : "standard"} className={`game-page${playerFacing ? ' player-facing' : ''}${wake ? ' wake-step' : ready ? ' role-answer' : instant ? ' role-check-step' : ''}`}>
    <div className="game-statusbar">
      <div><PhaseIcon className="phase-icon" aria-hidden="true" /><strong>{phaseLabel}</strong><small>{state.rules.scenario.meta.name}</small></div>
      {playerFacing ? <div className="alive-label">{alive.length} alive</div> :
        <button className="alive-count" onClick={() => setLookup('')} aria-label={`Player lookup, ${alive.length} alive`}>
          <Users />{alive.length} alive
        </button>}
      <div className="command-topline">
        <HideScreen />
        {compact && <>
          {undoButton}
          {!ready && <button className="icon-button" onClick={() => setShowTable(true)}>Table</button>}
          <button className="icon-button" aria-label="More game actions" aria-haspopup="dialog" onClick={() => menu.current?.showModal()}><Ellipsis /></button>
        </>}
      </div>
    </div>
    {compact && <dialog ref={menu} className="game-menu" aria-label="Game actions">
      <header>Game actions<HideScreen /><button className="icon-button" aria-label="Close menu" onClick={() => menu.current?.close()}><X /></button></header>
      <div onClick={event => { if ((event.target as Element).closest('button')) menu.current?.close() }}>
        {ready && <button onClick={() => setShowTable(true)}><Users /> Table</button>}
        {gameActions}
        {onRules && <button onClick={onRules}><BookOpen /> Rules</button>}
        <button onClick={onExit}><Home /> Wherewolf home</button>
      </div>
    </dialog>}
    <div className="game-layout">
      {(!compact || showTable) && <TableView key={session.cursor} session={session} pending={pending} selected={selected} open={showTable}
        onTarget={wake ? undefined : pickTarget} close={() => setShowTable(false)}
        edit={id => { setShowTable(false); setOverrideId(id) }}
        manage={() => { setShowTable(false); setShowPlayers(true) }}
        read={() => setShowPublic(true)} />}
      <section className="command-stage">
        {!compact && <div className="command-topline">
          <button className="icon-button mobile-only" onClick={() => setShowTable(true)}><Users /> Table</button>
          <div className="history-actions">{gameActions}</div>
        </div>}

        {undoNotice && showContext && <div role="status" className="undo-notice">Undid {undoNotice}
          <button className="icon-button" onClick={() => { notifyUndo(''); onRedo() }}>Redo</button></div>}
        {showContext && state.setup.setupWarnings?.map((warning) => <div className="warning-box" role="status" key={warning}><AlertTriangle /> {warning}</div>)}
        <div className={`phase-card ${morning ? 'morning-card' : pending.type === 'game-over' ? 'game-over-card' : ''}`}>
          {!playerFacing && <span className="eyebrow">{pending.type === 'vote' ? 'VOTE' : pending.type === 'game-over' ? 'GAME OVER' : 'NEXT STEP'}</span>}
          {pending.type === 'advance' && pending.resolved && !voteResult && <Resolved />}
          {wake && <div className="wake-symbol" aria-hidden="true"><MoonStar /></div>}
          {!voteResult && !(pending.type === 'advance' && pending.privateResult) &&
            <h1>{morning ? 'Morning announcements' : phaseTitle(heading ?? pending.title)}</h1>}
          {pending.type === 'choose' && (wake ? <>
            <div className="wake-cue">
              <p className="wake-instruction">{wake}</p>
              {decision}
            </div>
            <button className="primary command-button" onClick={() => { setShowTable(false); setAwake(true) }}>Continue <ArrowRight /></button>
          </> : <>
            {decision}
            {roleHeading && actor && !awake && <div className="acting-player">{pending.wake ?? actor.name}</div>}
            {pending.caption && <ReadAloudCaption>{pending.caption}</ReadAloudCaption>}
            {groupChoice && pending.max > 1
              ? <p className="phase-instruction"><strong>Double bite</strong> · Choose up to {pending.max} players tonight.</p>
              : !ready && !noTargets && (prompt
              ? !pending.caption && <p className="phase-instruction">{prompt[0].toUpperCase() + prompt.slice(1)}</p>
              : <ModeratorInstruction>{pending.instructions}</ModeratorInstruction>)}
            <PlayerFacingInformation participantIds={pending.participantLabel ? pending.participantIds : undefined} information={pending.information} label={label} />
            {pending.candidates.length > 0 && <div className="target-grid">{pending.candidates.map(id => {
              const seat = state.players.findIndex(player => player.id === id)
              const player = state.players[seat]
              const chosen = selected.includes(id)
              return <button key={id} className={chosen ? 'selected' : ''} aria-pressed={instant ? undefined : chosen}
                disabled={saving} onClick={() => pickTarget(id)}>
                <span aria-hidden="true">{chosen ? <Check /> : player ? seat + 1 : label(id).slice(0, 1)}</span>
                <strong>{label(id)}</strong>
                {player && <small>{player.alive ? 'Alive' : 'Dead'}</small>}
              </button>
            })}</div>}
            {noTargets && <div className="empty-action">No eligible targets. The power remains available.</div>}
            {(!instant || pending.min === 0) && <div className={pending.max > 0 && !noTargets ? 'target-actions' : 'role-continue'}>
              {selected.length > 0 && <div className="chosen-names" role="status">
                {groupChoice && `${groupChoice.name} has chosen `}{formatList(selected.map(label))}
                {groupChoice && <button className="icon-button" disabled={saving} onClick={() => setSelected([])}>Change</button>}
              </div>}
              {sleepCue}
              <button className="primary command-button" disabled={saving || selected.length < pending.min || selected.length > pending.max} onClick={() => submit({ type: 'choose', actorId: pending.actorId, abilityId: pending.abilityId, targets: selected })}>{ready ? 'Ready' : noTargets ? 'Continue' : selected.length < pending.min ? pending.min === 1 ? 'Choose a target' : `Choose ${pending.min} targets` : selected.length ? `Confirm ${selected.length} selection${selected.length === 1 ? '' : 's'}` : pending.max === 0 ? 'Confirm' : 'Skip'} <ArrowRight /></button>
            </div>}
          </>)}
          {pending.type === 'vote' && <VoteEntry key={session.cursor} session={session} vote={pending} lookup={setLookup}
            ballot={activeVoteKind === 'ballot'} saving={saving} submit={submit} clearError={() => setError('')} />}
          {pending.type === 'advance' && <>
            {!!pending.resolved?.length && <div className="outcome-details">
              {voteResult && <Resolved />}
              {pending.resolved.map((line, i) => <p key={i}>{line}</p>)}
            </div>}
            {pending.caption && <ReadAloudCaption title={voteResult ? pending.title : undefined}>{pending.caption}</ReadAloudCaption>}
            {morning ? <>
                  <MorningReport report={morning} />
                  {morning.privateOutcomes && <PrivateOutcomes outcomes={morning.privateOutcomes} />}
                </>
              : pending.discussion ? <Discussion key={state.cycle} sessionId={session.id} state={state} lookup={setLookup} />
              : pending.kind === 'bite-reveal' && pending.targetIds?.length ? <section className="bite-private-reveal" role="status">
                  <div><AlertTriangle /><span>{label(pending.targetIds[0])}</span><strong>YOU HAVE BEEN BITTEN</strong>
                    <p>Please raise your hand.</p></div>
                </section>
              : pending.privateResult ? <PrivateResult answers={pending.answers} message={pending.description} />
              : pending.kind === 'tap' && pending.targetIds?.length
                ? <ModeratorInstruction><strong className="tap-names">{formatList(pending.targetIds.map(label))}</strong>{pending.description}</ModeratorInstruction>
              : <ModeratorInstruction>{pending.description}</ModeratorInstruction>}
            <button className="primary command-button" disabled={saving} onClick={() => submit({ type: 'advance' })}>
              {ready ? 'Ready' : pending.actionLabel ?? 'Continue'} <ArrowRight />
            </button>
          </>}
          {pending.type === 'game-over' && <>
            {victoryMessage && <p className="phase-instruction">{victoryMessage}</p>}
            <h2 className="winner-heading">Winners</h2>
            {pending.winners.length ? <>
              <p className="phase-instruction">{formatList(pending.winners.map(label))} {pending.winners.length === 1 ? 'wins' : 'win'} the game.</p>
              <div className="winner-list">{pending.winners.map(id => <div key={id}>
                <span>{label(id).slice(0, 1)}</span><strong>{label(id)}</strong>
              </div>)}</div>
            </> : <p className="phase-instruction">No individual winners were recorded.</p>}
            <Finish session={session} rematch={onRematch} />
            <button className="secondary command-button" onClick={onExit}>Return home</button>
          </>}
          {error && <div className="error-banner"><AlertTriangle /> {error}</div>}
        </div>

        {showContext && state.votes && (showLatestTally || session.snapshots[session.cursor].command?.type === 'vote') &&
          <details key={session.cursor} className="tally-details">
            <summary>{state.votes.kind === 'ballot' ? 'Ballot' : 'First vote'} · Raw → effective votes <ChevronDown /></summary>
            {session.snapshots[session.cursor].command?.type === 'vote' &&
              <button className="icon-button" onClick={() => {
                if (window.confirm('Return to vote entry? This reverses the outcome. Players may already know the result.')) undoLast()
              }}>Correct this vote</button>}
            <div>{state.votes.candidates.map(id => <div key={id}>
              <p><span>{label(id)}</span><strong>{state.votes!.raw[id] ?? 0} → {state.votes!.effective[id] ?? 0}</strong></p>
              {state.votes!.adjustments?.[id]?.map((change, index) => <small key={index}>{change}</small>)}
            </div>)}</div>
          </details>}
        {showContext && !state.gameOver && session.snapshots[session.cursor].command?.type !== 'vote' && <Explanation session={session} />}
      </section>
    </div>

    {lookup !== undefined && <PlayerLookup session={session} initial={lookup} close={() => setLookup(undefined)}
      edit={id => { setLookup(undefined); setOverrideId(id) }} />}
    {showOrder && <Drawer title="Night order" onClose={() => setShowOrder(false)}>
      <p className="muted">Moderator only. Remaining steps can change as players act.</p>
      <ol className="remaining-steps">
        {remainingNightSteps(state).map((step, i) => <li key={i}>{step}</li>)}
        <li>Morning</li>
      </ol>
    </Drawer>}
    {showTrace && <Drawer title="Game history" onClose={() => setShowTrace(false)}>
      <Timeline session={session} restore={async index => {
        try {
          await onChange(restore(session, index))
          notifyUndo('')
          setShowTrace(false)
          setSelected([])
        } catch { window.alert('Could not restore the game. Try again.') }
      }} />
    </Drawer>}
    {showPlayers && <PlayerManager state={state} onClose={() => setShowPlayers(false)} onSubmit={(command) => { submit(command); if (command.operation.type !== 'roleState') setShowPlayers(false) }} />}
    {overrideId !== undefined && <OverridePanel initialPlayer={overrideId} state={state} onClose={() => setOverrideId(undefined)} onSubmit={(command) => { submit(command); setOverrideId(undefined) }} />}
    {showPublic && <div className="modal-backdrop" onMouseDown={() => setShowPublic(false)}><div className="modal" onMouseDown={(event) => event.stopPropagation()}><HideScreen /><button className="modal-close" aria-label="Close" onClick={() => setShowPublic(false)}><X /></button><span className="eyebrow">READ-ALOUD LIST</span><h2>Possible roles</h2><div className="public-summary">{state.setup.publicRoles.map((range) => { const role = roleFor(range.roleId)!; return <article key={range.roleId}><header><strong>{role.meta.name}</strong><span>{range.min === range.max ? range.min : `${range.min}–${range.max}`}</span></header><p>{roleSummary(role, state.setup.roleOptions)}</p></article> })}</div></div></div>}
  </div></Privacy>
}

function PlayerManager({ state, onClose, onSubmit }: { state: ReturnType<typeof currentState>; onClose: () => void; onSubmit: (command: Extract<GameCommand, { type: 'override' }>) => void }) {
  const [orderedPlayers, setOrderedPlayers] = useState<PlayerState[]>(state.players)
  const [name, setName] = useState('')
  const availableRoles = state.rules.roles.filter((role) => !role.categories.includes('Status'))
  const [roleId, setRoleId] = useState(availableRoles[0]?.id ?? '')
  const roleName = (id: string) => availableRoles.find((role) => role.id === id)?.meta.name ?? id
  const changed = orderedPlayers.some((player, index) => player.id !== state.players[index]?.id)
  const canAdd = Boolean(name.trim() && roleId && !state.players.some((player) => player.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase()))

  return <div className="modal-backdrop" onMouseDown={onClose}>
    <div className="modal player-manager-modal" onMouseDown={(event) => event.stopPropagation()}>
      <HideScreen /><button className="modal-close" aria-label="Close" onClick={onClose}><X /></button>
      <span className="eyebrow">PLAYERS & SEATING</span>
      <h2>Edit the table</h2>
      {!state.gameOver && <FarmerSetup state={state} onCommand={onSubmit} />}
      <p className="muted">Drag the players into clockwise seating order. Changes are saved in game history and can be undone.</p>
      <ReorderableList items={orderedPlayers} onChange={setOrderedPlayers} ariaLabel="Current player seating order" renderItem={(player) => <div className="managed-player"><div><strong>{player.name}</strong><small>{roleName(player.roleId)} · {player.alive ? 'Alive' : 'Dead'}</small></div></div>} />
      <button type="button" className="secondary full" disabled={!changed} onClick={() => onSubmit({ type: 'override', reason: 'Changed the player seating order.', operation: { type: 'reorderPlayers', playerIds: orderedPlayers.map((player) => player.id) } })}>Save seating order</button>
      <section className="live-add-player">
        <h3>Add player with role</h3>
        <p>The new player joins alive at the end of the seating order with the selected role.</p>
        <label className="field"><span>Player name</span><input value={name} onChange={(event) => setName(event.target.value)} autoCapitalize="words" /></label>
        <label className="field"><span>Role</span><select value={roleId} onChange={(event) => setRoleId(event.target.value)}>{availableRoles.map((role) => <option key={role.id} value={role.id}>{role.meta.name}</option>)}</select></label>
        <button type="button" className="primary full" disabled={!canAdd} onClick={() => onSubmit({ type: 'override', reason: `Added ${name.trim()} to the game as ${roleName(roleId)}.`, operation: { type: 'addPlayer', player: { id: crypto.randomUUID(), name: name.trim(), roleId } } })}><Plus /> Add player</button>
      </section>
    </div>
  </div>
}

function FarmerSetup({ state, onCommand }: { state: ReturnType<typeof currentState>; onCommand: (command: Extract<GameCommand, { type: 'override' }>) => void }) {
  const farmers = state.players.filter(player => player.alive && state.rules.roles.find(role => role.id === player.roleId)?.state.some(entry => entry.key === 'latent'))
  if (!farmers.length) return null
  return <details className="tool-panel">
    <summary>Farmer variants</summary>
    <p>Choose each Farmer’s variant before an attack resolves it. Changes save immediately.</p>
    {farmers.map(farmer => <label key={farmer.id} className="field"><span>{farmer.name}</span>
      <select value={String(farmer.roleState.latent)} onChange={event => onCommand({
        type: 'override', reason: `Changed ${farmer.name}’s Farmer variant.`,
        operation: { type: 'roleState', playerId: farmer.id, key: 'latent', value: event.target.value },
      })}>
        <option value="ordinary">Ordinary</option>
        <option value="wolf_descendant">Wolf Descendent</option>
        <option value="hero_farmer">Hero Farmer</option>
      </select>
    </label>)}
  </details>
}

function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) { return <div className="drawer-backdrop" onMouseDown={onClose}><aside className="drawer" onMouseDown={(event) => event.stopPropagation()}><header><h2>{title}</h2><HideScreen /><button className="icon-button" aria-label="Close" onClick={onClose}><X /></button></header>{children}</aside></div> }

function parseOverrideValue(value: string): unknown {
  const trimmed = value.trim()
  if (!trimmed) return ''
  try { return JSON.parse(trimmed) } catch { return value }
}

function OverridePanel({ initialPlayer, state, onClose, onSubmit }: { initialPlayer: string; state: ReturnType<typeof currentState>; onClose: () => void; onSubmit: (command: Extract<GameCommand, { type: 'override' }>) => void }) {
  const allRoles = state.rules.roles
  const factions = [...new Map([...state.rules.scenario.factions, ...state.rules.scenario.packs.filter((pack) => state.packIds.includes(pack.id)).flatMap((pack) => pack.factions ?? [])].map((faction) => [faction.id, faction])).values()]
  const [reason, setReason] = useState('')
  const [playerId, setPlayerId] = useState(initialPlayer || state.players[0]?.id || '')
  const [operation, setOperation] = useState<'life' | 'role' | 'faction' | 'ability' | 'status' | 'roleState'>('life')
  const [alive, setAlive] = useState(!state.players.find(p => p.id === playerId)?.alive)
  const [roleId, setRoleId] = useState(allRoles[0]?.id ?? '')
  const [factionId, setFactionId] = useState(factions[0]?.id ?? '')
  const [winScope, setWinScope] = useState<'exact' | 'alignment'>('exact')
  const [abilityId, setAbilityId] = useState('')
  const [abilityStatus, setAbilityStatus] = useState<'available' | 'spent' | 'locked'>('available')
  const [unlockCycle, setUnlockCycle] = useState(state.cycle + 1)
  const [statusId, setStatusId] = useState('')
  const [statusName, setStatusName] = useState('')
  const [removeStatus, setRemoveStatus] = useState(false)
  const [stateKey, setStateKey] = useState('')
  const [stateValue, setStateValue] = useState('')
  const player = state.players.find((entry) => entry.id === playerId)
  const abilities = [...(state.rules.roles.find((role) => role.id === player?.roleId)?.abilities ?? []), ...((player?.statuses ?? []).flatMap((status) => status.abilities ?? []))]
  useEffect(() => {
    if (!player) return
    setAlive(!player.alive)
    setRoleId(player.roleId)
    setFactionId(player.factionOverride ?? allRoles.find(role => role.id === player.roleId)?.faction ?? '')
  }, [playerId])
  useEffect(() => { setAbilityId(abilities.length === 1 ? abilities[0].id : '') }, [playerId, player?.roleId])
  useEffect(() => {
    setStatusId(removeStatus ? player?.statuses[0]?.id ?? '' : '')
    setStatusName('')
  }, [playerId, removeStatus])
  const submitOverride = () => {
    let operationValue: Extract<GameCommand, { type: 'override' }>['operation']
    if (operation === 'life') operationValue = { type: 'life', playerId, alive }
    else if (operation === 'role') operationValue = { type: 'role', playerId, roleId }
    else if (operation === 'faction') operationValue = { type: 'faction', playerId, faction: factionId, winScope }
    else if (operation === 'ability') operationValue = { type: 'ability', playerId, abilityId, status: abilityStatus, ...(abilityStatus === 'locked' ? { unlockCycle } : {}) }
    else if (operation === 'status') {
      const existing = player?.statuses.find((status) => status.id === statusId)
      if (removeStatus && !existing) return
      operationValue = { type: 'status', playerId, status: existing ?? { id: statusId, name: statusName, duration: 'permanent', appliedCycle: state.cycle }, remove: removeStatus }
    }
    else operationValue = { type: 'roleState', playerId, key: stateKey, value: parseOverrideValue(stateValue) }
    onSubmit({ type: 'override', reason, operation: operationValue })
  }
  const statusReady = removeStatus ? Boolean(statusId) : Boolean(statusId.trim() && statusName.trim())
  return <div className="modal-backdrop">
    <div className="modal override-modal">
      <HideScreen /><button className="modal-close" aria-label="Close" onClick={onClose}><X /></button>
      <span className="eyebrow">ADVANCED OVERRIDE</span>
      <h2>Change the game state</h2>
      <div className="warning-box"><AlertTriangle /> Use this for corrections and table rulings. Add a reason so the change is clear in the game history.</div>
      <label className="field"><span>Player</span><select value={playerId} onChange={(event) => setPlayerId(event.target.value)}>{state.players.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      <label className="field"><span>Change</span><select value={operation} onChange={(event) => setOperation(event.target.value as typeof operation)}><option value="life">Life state</option><option value="role">Role (including status roles)</option><option value="faction">Faction and win scope</option><option value="ability">Ability availability</option><option value="status">Add or remove status</option><option value="roleState">Role state</option></select></label>
      {operation === 'life' && <label className="field"><span>New state</span><select value={alive ? 'alive' : 'dead'} onChange={(event) => setAlive(event.target.value === 'alive')}><option value="alive">Alive</option><option value="dead">Dead</option></select></label>}
      {operation === 'role' && <label className="field"><span>New role</span><select value={roleId} onChange={(event) => setRoleId(event.target.value)}>{allRoles.map((role) => <option key={role.id} value={role.id}>{role.meta.name}</option>)}</select></label>}
      {operation === 'faction' && <>
        <label className="field"><span>Faction</span><select value={factionId} onChange={(event) => setFactionId(event.target.value)}>{factions.map((faction) => <option key={faction.id} value={faction.id}>{faction.name}</option>)}</select></label>
        <label className="field"><span>Win scope</span><select value={winScope} onChange={(event) => setWinScope(event.target.value as typeof winScope)}><option value="exact">Exact faction</option><option value="alignment">Whole alignment</option></select></label>
      </>}
      {operation === 'ability' && <>
        <label className="field"><span>Ability</span><select value={abilityId} disabled={!abilities.length} onChange={(event) => setAbilityId(event.target.value)}><option value="" disabled>{abilities.length ? 'Choose an ability…' : 'No abilities available'}</option>{abilities.map((ability) => <option key={ability.id} value={ability.id}>{ability.name}</option>)}</select></label>
        <label className="field"><span>Availability</span><select value={abilityStatus} disabled={!abilities.length} onChange={(event) => setAbilityStatus(event.target.value as typeof abilityStatus)}><option value="available">Available</option><option value="spent">Spent</option><option value="locked">Locked until cycle</option></select></label>
        {abilityStatus === 'locked' && abilities.length > 0 && <label className="field"><span>Unlock cycle</span><input type="number" min={state.cycle + 1} value={unlockCycle} onChange={(event) => setUnlockCycle(Number(event.target.value))} /></label>}
      </>}
      {operation === 'status' && <>
        <label className="check-row"><input type="checkbox" checked={removeStatus} onChange={(event) => setRemoveStatus(event.target.checked)} /><span>Remove an existing status</span></label>
        {removeStatus
          ? <label className="field"><span>Existing status</span><select value={statusId} disabled={!player?.statuses.length} onChange={(event) => setStatusId(event.target.value)}><option value="" disabled>{player?.statuses.length ? 'Choose a status…' : 'No statuses to remove'}</option>{player?.statuses.map((status) => <option key={status.id} value={status.id}>{status.name}</option>)}</select></label>
          : <><label className="field"><span>Status id</span><input value={statusId} onChange={(event) => setStatusId(event.target.value)} placeholder="wherewolf.core.status.example" /></label><label className="field"><span>Status name</span><input value={statusName} onChange={(event) => setStatusName(event.target.value)} placeholder="Visible status name" /></label></>}
      </>}
      {operation === 'roleState' && <>
        <label className="field"><span>State key</span><input value={stateKey} onChange={(event) => setStateKey(event.target.value)} placeholder="state key" /></label>
        <label className="field"><span>Value</span><input value={stateValue} onChange={(event) => setStateValue(event.target.value)} placeholder="Text or JSON value" /><small>Numbers, true, false, null, arrays and objects are stored as typed JSON; other input remains text.</small></label>
      </>}
      <label className="field"><span>Reason</span><textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="What was corrected or decided?" /></label>
      <button className="danger-button full" disabled={!reason.trim() || (operation === 'ability' && !abilityId) || (operation === 'status' && !statusReady) || (operation === 'roleState' && !stateKey.trim())} onClick={submitOverride}>Apply override</button>
    </div>
  </div>
}
