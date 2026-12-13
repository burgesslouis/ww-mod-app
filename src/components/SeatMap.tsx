import { RotateCcw, RotateCw } from 'lucide-react'
import type { ReactNode } from 'react'
import type { GameSession, PlayerState } from '../domain/types'
import { currentState } from '../engine/engine'
import { useLocal } from '../ui/gameNight'

type Props = {
  session: GameSession
  children: (player: PlayerState, seat: number) => ReactNode
}

// Always keep every seat in the layout, even when only a few can be selected.
export default function SeatMap({ session, children }: Props) {
  const { players } = currentState(session)
  const [turn, rotate] = useLocal(session.id + ':rotation', 0)
  const [zoom, scale] = useLocal(session.id + ':zoom', 100)
  const n = players.length
  const rows = Math.ceil((n - 2) / 2)
  const offset = ((turn % n) + n) % n
  return <>
    <div className="tool-row seat-controls">
      <button className="icon-button" aria-label="Rotate left" onClick={() => rotate(turn - 1)}><RotateCcw /></button>
      <input type="range" min={80} max={155} value={zoom} aria-label="Table zoom" onChange={e => scale(Number(e.target.value))} />
      <button className="icon-button" aria-label="Rotate right" onClick={() => rotate(turn + 1)}><RotateCw /></button>
    </div>
    <div className="seat-scroll"><div className="seat-map" style={{ width: zoom + '%', fontSize: zoom * .145 }}>
      {players.map((p, index) => {
        const i = (index + offset) % n
        const end = i === 0 || (i === rows + 1 && n % 2 === 0)
        const column = end ? '1 / 3' : i <= rows ? 2 : 1
        const row = i === 0 ? 1 : end ? rows + 2 : i <= rows ? i + 1 : n - i + 1
        return <div key={p.id} className={end ? 'seat-end' : ''} style={{ gridColumn: column, gridRow: row }}>
          {children(p, index + 1)}
        </div>
      })}
    </div></div>
  </>
}
