import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'

interface Item { id: string }

interface Props<T extends Item> {
  items: T[]
  onChange: (items: T[]) => void
  renderItem: (item: T, index: number) => ReactNode
  ariaLabel: string
}

export default function ReorderableList<T extends Item>({ items, onChange, renderItem, ariaLabel }: Props<T>) {
  const draggedId = useRef<string | undefined>(undefined)
  const [dragging, setDragging] = useState<string>()

  function move(sourceId: string, targetId: string) {
    if (sourceId === targetId) return
    const source = items.findIndex((item) => item.id === sourceId)
    const target = items.findIndex((item) => item.id === targetId)
    if (source < 0 || target < 0) return
    const next = [...items]
    const [moved] = next.splice(source, 1)
    next.splice(target, 0, moved)
    onChange(next)
  }

  function moveBy(index: number, direction: -1 | 1) {
    const destination = index + direction
    if (destination < 0 || destination >= items.length) return
    const next = [...items]
    ;[next[index], next[destination]] = [next[destination], next[index]]
    onChange(next)
  }

  function begin(id: string) {
    draggedId.current = id
    setDragging(id)
  }

  function finish() {
    draggedId.current = undefined
    setDragging(undefined)
  }

  return <div className="reorderable-list" aria-label={ariaLabel}>
    {items.map((item, index) => <div
      className={`reorderable-row player-row ${dragging === item.id ? 'dragging' : ''}`}
      data-reorder-id={item.id}
      key={item.id}
      onDragOver={(event) => { event.preventDefault(); if (draggedId.current) move(draggedId.current, item.id) }}
      onDrop={(event) => { event.preventDefault(); finish() }}
    >
      <button
        type="button"
        className="drag-handle"
        aria-label={`Drag seat ${index + 1}`}
        title="Drag to reorder"
        draggable
        onDragStart={(event) => { begin(item.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.id) }}
        onDragEnd={finish}
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse') return
          begin(item.id)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (!draggedId.current || event.pointerType === 'mouse') return
          const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-reorder-id]')
          if (row?.dataset.reorderId) move(draggedId.current, row.dataset.reorderId)
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
      ><GripVertical /></button>
      <span className="seat-number">{index + 1}</span>
      <div className="reorderable-content">{renderItem(item, index)}</div>
      <div className="reorder-buttons" aria-label={`Move seat ${index + 1}`}>
        <button type="button" aria-label={`Move seat ${index + 1} up`} disabled={index === 0} onClick={() => moveBy(index, -1)}><ChevronUp /></button>
        <button type="button" aria-label={`Move seat ${index + 1} down`} disabled={index === items.length - 1} onClick={() => moveBy(index, 1)}><ChevronDown /></button>
      </div>
    </div>)}
  </div>
}
