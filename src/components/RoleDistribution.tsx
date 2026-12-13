import { Privacy, HideScreen } from './Privacy'
import { ArrowRight, Check, Smartphone } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { GameSession } from '../domain/types'
import { confirmDealCard, displayDealCards, finishRoleDeal, pickDealCard, remainingDealCards } from '../engine/dealing'
import { currentState } from '../engine/engine'
import { moderatorTraits, roleSummary, roleTeamLabel } from '../ui/labels'

const cardBackUrl = `${import.meta.env.BASE_URL}role-card-back.png`

export default function RoleDistribution({ session, onChange }: { session: GameSession; onChange: (next: GameSession) => Promise<void> }) {
  const deal = session.roleDeal!
  const player = session.setup.players[deal.picks.length]
  const [uncovered, setUncovered] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [concealed, setConcealed] = useState(false)
  const saving = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const cards = displayDealCards(session)
  const remainingCards = remainingDealCards(session)
  const cardCountText = `${cards.length} ${cards.length === 1 ? 'card' : 'cards'} to pick from · ${remainingCards.length} ${remainingCards.length === 1 ? 'card' : 'cards'} left in the deck`
  const selectedCard = deal.cards.find((card) => card.id === deal.selectedCardId)
  const rules = currentState(session).rules
  const role = rules.roles.find((role) => role.id === selectedCard?.roleId)
  const faction = [...rules.scenario.factions, ...rules.scenario.packs.flatMap((pack) => pack.factions ?? [])].find((faction) => faction.id === role?.faction)
  const factionLabel = role && session.setup.roleOptions?.[role.id]?.wolvesOnly
    ? 'Little Folk · Wolf Pack only'
    : role ? roleTeamLabel(role, faction?.name) : undefined
  const traitDefinitions = [...rules.scenario.packs.flatMap((pack) => pack.traitDefinitions ?? []), ...(role?.traitDefinitions ?? [])]

  useEffect(() => {
    window.scrollTo({ top: 0 })
    heading.current?.focus()
  }, [player?.id, uncovered, selectedCard?.id])
  useEffect(() => {
    const cover = () => { if (document.hidden) setUncovered(false) }
    document.addEventListener('visibilitychange', cover)
    return () => document.removeEventListener('visibilitychange', cover)
  }, [])

  async function save(action: (session: GameSession) => GameSession, hideRole = false) {
    if (saving.current) return
    saving.current = true; setBusy(true); setError('')
    if (hideRole) setConcealed(true)
    try {
      await onChange(action(session))
      if (hideRole) setUncovered(false)
    } catch {
      setError('Could not save your progress. Please try again before passing the phone.')
    } finally {
      saving.current = false; setBusy(false); setConcealed(false)
    }
  }

  return <Privacy><main className="role-distribution">
    <header className="deal-header"><span>WHEREWOLF</span><span>{deal.picks.length} / {session.setup.players.length} ready</span><HideScreen /></header>
    {concealed ? <section className="deal-handoff"><p role="status">Saving…</p></section> : !player ? <section className="deal-handoff">
      <Check className="deal-symbol" />
      <h1 ref={heading} tabIndex={-1}>All roles dealt</h1>
      <p>Return the phone to the moderator.</p>
      <button className="primary" disabled={busy} onClick={() => save(finishRoleDeal)}>Begin game <ArrowRight /></button>
    </section> : !uncovered ? <section className="deal-handoff">
      <Smartphone className="deal-symbol" />
      <span className="eyebrow">PASS THE PHONE TO</span>
      <h1 ref={heading} tabIndex={-1}>{player.name}</h1>
      <p>Only look when it is your turn.</p>
      <p className="deal-card-count" aria-live="polite">{cardCountText}</p>
      <button className="primary" disabled={busy} onClick={() => setUncovered(true)}>{selectedCard ? 'View my card' : 'Choose my card'} <ArrowRight /></button>
    </section> : selectedCard && role ? <section className="deal-reveal">
      <p className="deal-player">{player.name}, this is your role.</p>
      <div className="deal-flip" key={selectedCard.id}>
        <div className="deal-flipper">
          <div className="deal-flip-back" aria-hidden="true"><img src={cardBackUrl} alt="" /></div>
          <article className="deal-role-front">
            <img className="deal-crest" src={`${import.meta.env.BASE_URL}lantern-logo.png`} alt="" />
            <span className="eyebrow">YOUR ROLE</span>
            <h1 ref={heading} tabIndex={-1}>{role.meta.name}</h1>
            {factionLabel && <p className="deal-faction">{factionLabel}</p>}
            <p className="deal-summary">{roleSummary(role, session.setup.roleOptions)}</p>
            {role.text.description !== role.text.summary && <p className="deal-description">{role.text.description}</p>}
            {moderatorTraits(role.traits, traitDefinitions).length > 0 && <div className="deal-traits">{moderatorTraits(role.traits, traitDefinitions).map((trait) => {
              return <span key={trait.id} style={{ borderColor: trait.colour }}>{trait.label}</span>
            })}</div>}
          </article>
        </div>
      </div>
      <button className="primary deal-ready" disabled={busy} onClick={() => save(confirmDealCard, true)}>Ready <Check /></button>
      <p className="deal-hint">Your card will close before the phone is passed on.</p>
    </section> : <section className="deal-selection">
      <h1 ref={heading} tabIndex={-1}>{player.name}, pick a card</h1>
      <p>Tap a card to turn it over.</p>
      <p className="deal-card-count" aria-live="polite">{cardCountText}</p>
      <div className="deal-card-grid">{cards.map((card, index) => <button className="deal-card-back" key={card.id} disabled={busy} aria-label={`Pick card ${index + 1}`} onClick={() => save((current) => pickDealCard(current, card.id))}><img src={cardBackUrl} alt="" draggable={false} /></button>)}</div>
    </section>}
    {error && <div className="error-banner" role="alert">{error}</div>}
  </main></Privacy>
}
