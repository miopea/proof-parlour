import { useLayoutEffect, useRef } from 'react'

type Target = () => HTMLElement | null | undefined

// Actions disable or replace the control that was used, which drops focus to the
// page body. Choose where focus goes once the action has finished. With no target
// it returns to the same control. It never moves focus that someone has moved since.
export function useNextFocus(busy: boolean) {
  const next = useRef<{ find: Target; from: Element | null }>(undefined)
  // A layout effect runs with the update itself, before another key press can
  // set a new target.
  useLayoutEffect(() => {
    if (busy || !next.current) return
    const { find, from } = next.current
    next.current = undefined
    const at = document.activeElement
    if (at && at !== document.body && at !== from) return
    const target = find() ?? from
    if (target instanceof HTMLElement) target.focus()
  })
  return (find: Target = () => null) => {
    next.current = { find, from: document.activeElement }
  }
}
