import { Check, Circle, EyeOff, Sunrise } from 'lucide-react'
import { useState } from 'react'
import type { GameState } from '../domain/types'

type Report = NonNullable<GameState['morningReport']>

function ScriptLine({ line }: { line: Report['lines'][number] }) {
  if (!line.names) return <>{line.message}</>
  if (!line.names.length) return <>Nobody died last night.</>
  const parts = new Intl.ListFormat('en-GB').formatToParts(line.names)
  return <>{parts.map((part, i) => part.type === 'element'
    ? <strong key={i}>{part.value}</strong> : part.value)} died last night.</>
}

export function PrivateOutcomes({ outcomes }: { outcomes: NonNullable<Report['privateOutcomes']> }) {
  const [open, setOpen] = useState(false)
  return <div className="night-outcomes">
    <button className="icon-button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <EyeOff aria-hidden="true" /> {open ? 'Hide' : 'Show'} night details · Moderator only
    </button>
    {open && <section aria-label="Private night details">
      <strong>Keep these details private</strong>
      {outcomes.prevented.length > 0 && <><h3>Prevented bites</h3>
        {outcomes.prevented.map((line, i) => <p key={i}>{line}</p>)}</>}
      {outcomes.revived.length > 0 && <><h3>Healed or revived</h3>
        {outcomes.revived.map((line, i) => <p key={i}>{line}</p>)}</>}
    </section>}
  </div>
}

export default function MorningReport({ report, recap = false }: { report: Report; recap?: boolean }) {
  const [read, setRead] = useState<number[]>([])
  const checklist = !recap && report.lines.length > 1
  return <section className="morning-report" aria-label={recap ? 'Morning recap' : 'Read aloud'}>
    {!recap && <header><Sunrise aria-hidden="true" /> Read aloud
      {checklist && <small aria-live="polite">{read.length} of {report.lines.length} read</small>}
    </header>}
    {report.lines.map((line, i) => {
      const done = read.includes(i)
      const label = line.names ? 'Overnight' : line.category === 'Newsgiver' ? 'Village news' : line.category
      const content = <>
        <span className="script-label">{label}{checklist && (done ? <Check /> : <Circle />)}</span>
        <span className="script-text"><ScriptLine line={line} /></span>
      </>
      return checklist ? <button key={i} className="script-line" aria-pressed={done}
        onClick={() => setRead(done ? read.filter(index => index !== i) : [...read, i])}>{content}</button>
        : <div key={i} className="script-line">{content}</div>
    })}
    {checklist && <small>Tap a line to mark it as read.</small>}
  </section>
}
