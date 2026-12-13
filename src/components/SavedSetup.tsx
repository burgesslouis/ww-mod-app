import { useState } from 'react'
import type { GameSetup, PlayerSetup } from '../domain/types'
import { membersOf, templateSetup, useLocal, type Group, type Template } from '../ui/gameNight'

export function SaveTemplate({ setup }: { setup: GameSetup }) {
  const [templates, save] = useLocal<Template[]>('templates', [])
  const [saved, setSaved] = useState('')
  function store() {
    const name = window.prompt('Name this setup. Players and secret assignments are excluded.')?.trim()
    if (!name) return
    const prior = templates.find(item => item.name.toLowerCase() === name.toLowerCase())
    if (prior && !window.confirm(`Replace “${prior.name}”?`)) return
    save([{ id: prior?.id ?? crypto.randomUUID(), name, setup: templateSetup(setup) }, ...templates.filter(item => item !== prior)])
    setSaved(name)
  }
  return <><button className="secondary full" onClick={store}>Save as template</button>
    {saved && <small role="status">Saved “{saved}” on this device.</small>}</>
}

export function GroupPicker({ players, onChange }: { players: PlayerSetup[]; onChange: (players: PlayerSetup[]) => void }) {
  const [groups, save] = useLocal<Group[]>('groups', [])
  const [id, select] = useState('')
  const group = groups.find(g => g.id === id)
  const roster = membersOf(players).map(p => ({ ...p, name: p.name.trim() })).filter(p => p.name)
  function store() {
    const name = window.prompt('Save everyone currently seated as a group', group?.name)?.trim()
    if (!name) return
    const prior = groups.find(g => g.name.toLowerCase() === name.toLowerCase())
    if (prior && !window.confirm('Replace the saved list with the current seats? Absent members will be removed.')) return
    const next = { id: prior?.id ?? crypto.randomUUID(), name, members: roster }
    save([next, ...groups.filter(g => g !== prior)])
    select(next.id)
  }
  return <details className="tool-panel">
    <summary>Saved groups {group && '· ' + group.name}</summary>
    {groups.length > 0 && <label className="field">Load seats from a group
      <select value={id} onChange={event => {
        const next = groups.find(g => g.id === event.target.value)
        if (next && roster.length && !window.confirm('Replace the current seats with this group?')) return
        select(next?.id ?? '')
        if (next) onChange(membersOf(next.members))
      }}><option value="">Choose a group…</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name} ({g.members.length})</option>)}</select>
    </label>}
    {group && <><p>Tap names to change attendance. Add guests below.</p>
      <div className="attendance">{group.members.map(m => {
        const here = players.some(p => p.id === m.id)
        return <button key={m.id} aria-pressed={here} onClick={() => onChange(here ? players.filter(p => p.id !== m.id) : [...players, m])}>{here && '✓ '}{m.name}</button>
      })}</div></>}
    <button className="secondary full" disabled={!roster.length || new Set(roster.map(m => m.name.toLowerCase())).size !== roster.length} onClick={store}>Save current seats as group</button>
    {group && <button className="icon-button danger" onClick={() => {
      if (window.confirm('Delete this saved group? Current seats will stay.')) { save(groups.filter(g => g !== group)); select('') }
    }}>Delete group</button>}
  </details>
}
