import { useSyncExternalStore } from 'react'

// The address bar. A frontend in the iframe moves it through frame.tsx.

const CHANGED = 'admingate:path'
const read = () => location.pathname + location.search + location.hash
const subscribe = (cb: () => void) => {
  addEventListener('popstate', cb)
  addEventListener(CHANGED, cb)
  return () => {
    removeEventListener('popstate', cb)
    removeEventListener(CHANGED, cb)
  }
}
/** Path, query and hash of the shell. */
export const usePath = () => useSyncExternalStore(subscribe, read)

export function navigate(path: string, replace = false) {
  if (path === read()) return
  history[replace ? 'replaceState' : 'pushState'](null, '', path)
  dispatchEvent(new Event(CHANGED))
}

/** onClick for a link: opens it here, unless the click asks for a new tab. */
export const follow = (go: () => void) => (e: React.MouseEvent) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  go()
}
