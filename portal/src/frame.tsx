import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { navigate } from './nav'

export interface FrameHandle {
  /** Shows a page of the system; reload for a frontend that is not a single-page app. */
  open(path: string, reload?: boolean): void
}

type AppWindow = Window & typeof globalThis & { admingate?: boolean }

/** The frontend of one system. It is an ordinary page under /app/<code>/; the shell shows the same address without
 *  /app, and follows it when the page moves. Use a `key` per system. */
export const Frame = forwardRef<FrameHandle, { code: string; title: string; inert: boolean }>(function Frame({ code, title, inert }, ref) {
  const el = useRef<HTMLIFrameElement>(null)
  const [src] = useState(() => '/app' + location.pathname + location.search + location.hash)
  const win = () => el.current!.contentWindow as AppWindow

  const mirror = () => {
    let l: Location
    try {
      l = win().location
      void l.pathname
    } catch {
      return // it went to another site
    }
    if (l.pathname.startsWith(`/app/${code}/`)) navigate(l.pathname.slice(4) + l.search + l.hash, true)
    else if (l.pathname.startsWith('/app/')) navigate(l.pathname.slice(4) + l.search + l.hash) // a link to another system
  }

  // Runs for every document the iframe loads. History has no event for pushState, hence the wrapping.
  const loaded = () => {
    try {
      const w = win()
      // On the gateway's own page (the system cannot be reached) no router listens: it is to be left by loading.
      if (!w.admingate && !w.document.querySelector('meta[name=admingate]')) {
        w.admingate = true
        for (const m of ['pushState', 'replaceState'] as const) {
          const orig = w.history[m].bind(w.history)
          w.history[m] = (...args) => {
            orig(...args)
            mirror()
          }
        }
        w.addEventListener('popstate', mirror)
        w.addEventListener('hashchange', mirror)
      }
    } catch {
      return
    }
    mirror()
  }

  // Inert takes the focus out of a form someone is in the middle of; give it back.
  const focused = useRef(false)
  useLayoutEffect(() => {
    if (inert) focused.current = document.activeElement === el.current
    else if (focused.current) win().focus()
  }, [inert])

  useImperativeHandle(ref, () => ({
    open(path, reload) {
      const url = '/app' + path
      try {
        const w = win()
        if (reload || !w.admingate) return w.location.assign(url)
        // What a router sees when the user goes back or forward: it reads the address and shows that page.
        w.history.pushState(null, '', url)
        w.dispatchEvent(new w.PopStateEvent('popstate', { state: null }))
      } catch {
        el.current!.src = url
      }
    },
  }))

  return <iframe ref={el} src={src} title={title} inert={inert} onLoad={loaded} allow="clipboard-read; clipboard-write; fullscreen" style={{ flex: 1, width: '100%', border: 0, display: 'block', background: 'white' }} />
})
