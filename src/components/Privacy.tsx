import { createContext, useContext, useRef, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'

const Cover = createContext<() => void>(() => {})

// One native top-layer dialog can cover another dialog without unmounting it.
// Keep the underlying game, scroll position, draft counts and selections intact.
export function Privacy({ children }: { children: ReactNode }) {
  const shield = useRef<HTMLDialogElement>(null)
  return <Cover.Provider value={() => shield.current?.showModal()}>
    {children}
    <dialog ref={shield} className="privacy-shield" aria-label="Screen hidden"
      onCancel={event => event.preventDefault()}>
      <EyeOff aria-hidden="true" />
      <button className="secondary" onClick={() => shield.current?.close()}><Eye /> Reveal screen</button>
    </dialog>
  </Cover.Provider>
}

export function HideScreen() {
  const cover = useContext(Cover)
  return <button type="button" className="icon-button hide-screen" aria-label="Hide screen" title="Hide screen" onClick={cover}>
    <EyeOff aria-hidden="true" />
  </button>
}
