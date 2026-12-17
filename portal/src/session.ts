import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, type Me } from './api'

// Who is signed in is decided by a cookie all tabs share. Every tab has to notice when that changes: a form filled
// in by one person must never be sent in the name of the next.

const channel = new BroadcastChannel('admingate')
const announce = () => channel.postMessage('session')

export interface Session {
  /** undefined: not known yet; null: signed out. */
  me: Me | null | undefined
  /** AdminGate did not answer the first time. */
  offline: boolean
  /** Back from the background and not checked yet: do not let anything be clicked. */
  unsure: boolean
  login(username: string, password: string): Promise<void>
  logout(): Promise<void>
}

export function useSession(): Session {
  const [me, setMe] = useState<Me | null | undefined>()
  const [offline, setOffline] = useState(false)
  const [unsure, setUnsure] = useState(false)
  const known = useRef<Me | null | undefined>(undefined)

  const check = useCallback(async () => {
    try {
      const now = await api<Me>('/me')
      if (known.current && known.current.id !== now.id) return location.reload() // someone else: nothing here may stay
      known.current = now
      setMe((old) => (JSON.stringify(old) === JSON.stringify(now) ? old : now))
      setOffline(false)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        known.current = null
        setMe(null)
        setOffline(false)
      } else setOffline(true)
    }
    setUnsure(false)
  }, [])

  useEffect(() => {
    void check()
    const timer = setInterval(check, 20_000)
    const visible = () => {
      if (document.hidden) return setUnsure(true)
      void check()
    }
    const restored = (e: PageTransitionEvent) => void (e.persisted && check())
    channel.onmessage = check
    addEventListener('focus', check)
    addEventListener('pageshow', restored)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(timer)
      removeEventListener('focus', check)
      removeEventListener('pageshow', restored)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [check])

  return {
    me, offline, unsure,
    async login(username, password) {
      await api('/login', 'POST', { username, password })
      announce()
      await check()
    },
    async logout() {
      await api('/logout', 'POST')
      announce()
      known.current = null
      setMe(null)
    },
  }
}
