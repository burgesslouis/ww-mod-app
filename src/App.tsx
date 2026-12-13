import { clearGameTools, freshSetup } from './ui/gameNight'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { BookOpen, ChevronLeft, Home as HomeIcon, Moon, Plus } from 'lucide-react'
import { BASE_PACK, BASE_ROLES } from './data/base'
import { DARKEST_NIGHT_PACK, HIDDEN_MOTIVES_PACK, OFFICIAL_SCENARIO } from './data/expansions'
import { SCENARIO_ID } from './domain/ids'
import type { GameSetup, GameSession, PackDefinition, RoleDefinition, ScenarioDefinition, TraitDefinition } from './domain/types'
import { applyToSession, createSession, currentState, redo, undo } from './engine/engine'
import { deleteSession, listArtifacts, saveSession, seedBuiltIns } from './storage/db'
import HomeScreen from './components/HomeScreen'
import SetupWizard from './components/SetupWizard'
import RoleDistribution from './components/RoleDistribution'
import { createRoleDeal } from './engine/dealing'
import { appUpdater, type AppUpdater } from './pwa/updates'

const GameView = lazy(() => import('./components/GameView'))
const Editor = lazy(() => import('./components/Editor'))
const Library = lazy(() => import('./components/Library'))

type Screen = 'home' | 'setup' | 'game' | 'library' | 'editor'
const logoUrl = `${import.meta.env.BASE_URL}lantern-logo.png`
type Artifact = RoleDefinition | PackDefinition | ScenarioDefinition

export default function App({ updater = appUpdater }: { updater?: AppUpdater }) {
  const update = useSyncExternalStore(updater.subscribe, updater.getSnapshot)
  const [screen, setScreen] = useState<Screen>('home')
  const [session, setSession] = useState<GameSession | null>(null)
  const [artifacts, setArtifacts] = useState<Artifact[]>([])
  const [editArtifact, setEditArtifact] = useState<Artifact | null>(null)
  const [editingSetupSessionId, setEditingSetupSessionId] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ setup?: GameSetup; step: number }>({ step: 0 })
  function newGame(setup?: GameSetup, step = 0) {
    setEditingSetupSessionId(null)
    setDraft({ setup, step })
    setScreen('setup')
  }
  function rematch(review: boolean) {
    if (!session) return
    const state = currentState(session)
    const setup = freshSetup(state.setup, state.players)
    newGame(setup, review ? 2 : 4)
  }
  const [ready, setReady] = useState(false)

  const refreshArtifacts = useCallback(async () => setArtifacts(await listArtifacts()), [])
  useEffect(() => { seedBuiltIns().then(refreshArtifacts).finally(() => setReady(true)) }, [refreshArtifacts])

  const roles = useMemo(() => {
    const all = artifacts.filter((artifact) => !artifact.meta.unavailableReasons?.length).flatMap((artifact): RoleDefinition[] => 'faction' in artifact ? [artifact] : 'roles' in artifact ? artifact.roles : artifact.packs.flatMap((pack) => pack.roles))
    return [...new Map([...BASE_ROLES, ...DARKEST_NIGHT_PACK.roles, ...HIDDEN_MOTIVES_PACK.roles, ...all].map((role) => [role.id, role])).values()]
  }, [artifacts])
  const packs = useMemo(() => {
    const available = artifacts.filter((item) => !item.meta.unavailableReasons?.length)
    const embedded = available.filter((item): item is ScenarioDefinition => 'packs' in item).flatMap((scenario) => scenario.packs)
    return [...new Map([BASE_PACK, DARKEST_NIGHT_PACK, HIDDEN_MOTIVES_PACK, ...available.filter((item): item is PackDefinition => 'roles' in item), ...embedded].map((pack) => [pack.id, pack])).values()]
  }, [artifacts])
  const scenarios = useMemo(() => [...new Map([OFFICIAL_SCENARIO, ...artifacts.filter((item): item is ScenarioDefinition => 'packs' in item && item.id !== SCENARIO_ID && !item.meta.unavailableReasons?.length)].map((scenario) => [scenario.id, scenario])).values()], [artifacts])
  const traits = useMemo(() => {
    const catalogue = new Map<string, TraitDefinition>()
    roles.flatMap((role) => role.traitDefinitions ?? []).forEach((trait) => catalogue.set(trait.id, trait))
    roles.flatMap((role) => role.traits).forEach((id) => { if (!catalogue.has(id)) catalogue.set(id, { id, label: id.split('.').at(-1)?.replace(/-/g, ' ') ?? id, colour: '#8c857b' }) })
    return [...catalogue.values()].sort((left, right) => left.label.localeCompare(right.label))
  }, [roles])

  function openSession(next: GameSession) { setSession(next); setEditingSetupSessionId(null); setScreen('game') }
  async function updateSession(next: GameSession) { await saveSession(next); setSession(next) }
  async function removeSession(target: Pick<GameSession, 'id'>) {
    await deleteSession(target.id)
    clearGameTools(target.id)
    if (session?.id === target.id) setSession(null)
    if (editingSetupSessionId === target.id) setEditingSetupSessionId(null)
  }
  function openEditor(artifact: Artifact) { setEditArtifact(artifact); setScreen('editor') }

  if (!ready) return <div className="boot"><img src={logoUrl} alt="" /><p>Loading…</p></div>
  if (screen === 'game' && session?.roleDeal && !session.roleDeal.finished) return <RoleDistribution session={session} onChange={updateSession} />

  return (
    <div className={`app-shell app-screen-${screen}`}>
      <header className="topbar">
        <button className="brand" disabled={update.applying} onClick={() => setScreen('home')} aria-label="Wherewolf home">
          <img src={logoUrl} alt="" /><span>WHEREWOLF</span><small>MODERATOR</small>
        </button>
        {screen !== 'home' && <button className="icon-button desktop-back" disabled={update.applying} onClick={() => setScreen(screen === 'editor' ? 'library' : 'home')}><ChevronLeft size={18} /> Back</button>}
        <div className="offline-pill"><span /> Offline ready</div>
      </header>

      <main className={`main-content screen-${screen}`}>
        {screen === 'home' && <HomeScreen onNew={newGame} onResume={openSession} onDelete={removeSession} onLibrary={() => setScreen('library')} update={update} onUpdate={updater.apply} />}
        {screen === 'setup' && <SetupWizard roles={roles} packs={packs} scenarios={scenarios} initialStep={editingSetupSessionId ? 0 : draft.step} initialSetup={editingSetupSessionId && session?.id === editingSetupSessionId ? session.setup : draft.setup} onCancel={() => { setEditingSetupSessionId(null); setScreen(editingSetupSessionId ? 'game' : 'home') }} onStart={async setup => {
          const next = (setup.distributeRolesInApp ? createRoleDeal : createSession)(setup, `${new Date().toLocaleDateString()} game`)
          if (editingSetupSessionId && session?.id === editingSetupSessionId) { next.id = session.id; next.createdAt = session.createdAt }
          await saveSession(next)
          openSession(next)
        }} />}
        <Suspense fallback={<p role="status">Opening…</p>}>
          {screen === 'game' && session && <GameView key={session.id} onRematch={rematch} onRules={() => setScreen('library')} session={session} roles={roles} onChange={updateSession} onExit={() => setScreen('home')} onReturnToSetup={() => { setEditingSetupSessionId(session.id); setScreen('setup') }} onUndo={() => updateSession(undo(session))} onRedo={() => updateSession(redo(session))} onCommand={(command) => updateSession(applyToSession(session, command))} />}
          {screen === 'library' && <Library artifacts={artifacts} roles={roles} packs={packs} scenarios={scenarios} traitCatalogue={traits} onRefresh={refreshArtifacts} onEdit={openEditor} />}
          {screen === 'editor' && editArtifact && <Editor artifact={editArtifact} traitCatalogue={traits} onSaved={async (artifact) => { await refreshArtifacts(); setEditArtifact(artifact) }} onClose={() => setScreen('library')} />}
        </Suspense>
      </main>

      <nav className="bottom-nav" aria-label="Primary navigation">
        <button className={screen === 'home' ? 'active' : ''} disabled={update.applying} onClick={() => setScreen('home')}><HomeIcon /><span>Home</span></button>
        <button className={screen === 'game' ? 'active' : ''} disabled={!session || update.applying} onClick={() => session && setScreen('game')}><Moon /><span>Game</span></button>
        <button className={screen === 'setup' ? 'active' : ''} disabled={update.applying} onClick={() => newGame()}><Plus /><span>New</span></button>
        <button className={screen === 'library' || screen === 'editor' ? 'active' : ''} disabled={update.applying} onClick={() => setScreen('library')}><BookOpen /><span>Rules</span></button>
      </nav>
    </div>
  )
}
