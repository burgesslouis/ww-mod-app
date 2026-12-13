import { AlertTriangle, Check, Eye, X, Hand, AudioLines, CircleCheck } from 'lucide-react'
import { useSyncExternalStore, type ReactNode } from 'react'
import type { Answer, PrivateInformationItem } from '../domain/types'

// Old saved answers may only contain display text.
function privateResultTone(value: string): Answer['tone'] {
  const result = value.trim().toUpperCase()
  if (/^(?:NOT\b|NO RESULT$|ABSENT$|NONE$|NOT IN PLAY$)/.test(result)) return 'neutral'
  if (result.includes('CORRUPT') || result.includes('CURSED')) return 'danger'
  if (result.includes('MYSTIC')) return 'mystic'
  if (result === 'PRESENT' || result === 'VILLAGE') return 'positive'
  return 'information'
}

export function privateResultItems(message: string): Answer[] {
  return message.split(/\s+·\s+/).map((part) => {
    const separator = part.indexOf(':')
    const subject = separator >= 0 ? part.slice(0, separator).trim() : undefined
    const value = (separator >= 0 ? part.slice(separator + 1) : part).trim()
    return { ...(subject ? { subject } : {}), value, tone: privateResultTone(value) }
  }).filter((item) => item.value)
}

const phoneLayout = globalThis.matchMedia?.('(max-width: 650px), (pointer: coarse) and (max-height: 650px)')

function subscribeToLayout(notify: () => void) {
  phoneLayout?.addEventListener('change', notify)
  return () => phoneLayout?.removeEventListener('change', notify)
}

export function usePhoneLayout() {
  return useSyncExternalStore(subscribeToLayout, () => phoneLayout?.matches ?? false)
}

export function PrivateResult({ message, answers }: { message: string; answers?: Answer[] }) {
  const results: Answer[] = answers ?? privateResultItems(message)
  return <section className="private-result-reveal" role="status" aria-label="Private check result">
    <div className={`private-result-list ${results.length > 1 ? 'multiple' : ''}`}>
      {results.map((result, index) => <article className={`private-result-outcome ${result.tone}`} key={`${result.subject ?? 'result'}-${index}`}>
        <div className="private-result-icon" aria-hidden="true">{result.tone === 'danger' ? <AlertTriangle /> : result.tone === 'neutral' ? <X /> : result.tone === 'positive' ? <Check /> : <Eye />}</div>
        {result.subject && <span className="private-result-subject">{result.subject}</span>}
        {result.items
          ? <div className="private-result-people">{result.items.map((name, i) => <span key={i}>{name}</span>)}</div>
          : <strong>{result.value}</strong>}
      </article>)}
    </div>
  </section>
}

export function ReadAloudCaption({ children, title }: { children: string; title?: string }) {
  return <blockquote className="read-aloud-caption"><span><AudioLines aria-hidden="true" /> READ ALOUD</span>{title && <h1>{title}</h1>}<p>“{children}”</p></blockquote>
}

export function PlayerFacingInformation({ participantIds, information, label }: { participantIds?: string[]; information?: PrivateInformationItem[]; label: (id: string) => string }) {
  if (!participantIds?.length && !information?.length) return null
  const absent = information?.flatMap(item => item.roleNames ?? [])
  const other = information?.filter(item => !item.roleNames)
  return <section className="player-facing-information" aria-label="Role information">
    {participantIds?.length ? <div className="reveal-group">
      <div className="reveal-player-grid">{participantIds.map((id) => <article key={id}><span>{label(id).slice(0, 1)}</span><strong>{label(id)}</strong></article>)}</div>
    </div> : null}
    {absent?.length ? <div className="absent-list"><h2>Not in play</h2>{absent.map(name => <strong key={name}>{name}</strong>)}</div> : null}
    {other?.length ? <div className="reveal-information-grid">{other.map((item, index) => <article className={`reveal-information-card ${item.status}`} key={`${item.label}-${index}`}>
      <span>{item.label}</span>
      {item.playerIds?.length ? <div className="reveal-player-grid compact">{item.playerIds.map((id) => <div key={id}><i>{label(id).slice(0, 1)}</i><strong>{label(id)}</strong></div>)}</div> : <strong>{item.value}</strong>}
      {item.playerIds?.length && item.status === 'in-play' ? <small>In play</small> : null}
    </article>)}</div> : null}
  </section>
}

export function ModeratorInstruction({ children }: { children: ReactNode }) {
  return <div className="moderator-cue">
    <span><Hand aria-hidden="true" /> Your action</span>
    <p className="phase-instruction">{children}</p>
  </div>
}

export function Resolved() {
  return <div className="resolved-cue">
    <span><CircleCheck aria-hidden="true" /> Resolved by the app</span>
  </div>
}
