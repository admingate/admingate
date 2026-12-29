import { useCallback, useEffect, useRef, useState } from 'react'
import { acting, api, ApiError, type Me } from './api'

// Who is signed in is decided by a cookie all tabs share. Every tab has to notice when that changes: a form filled
// in by one person must never be sent in the name of the next.

const channel = new BroadcastChannel('admingate')
const announce = () => channel.postMessage('session')

export interface Session {
  /** undefined: not known yet; null: signed out. */
  me: Me | null | undefined
  /** AdminGate did not answer the first time. */
  offline: boolean
  /** Someone else may have signed in, and it is not checked yet: do not let anything be clicked. */
  unsure: boolean
  login(username: string, password: string): Promise<void>
  logout(): Promise<void>
  /** Asks again who is signed in and what they may enter: a system was added or changed. */
  refresh(): void
}

export function useSession(): Session {
  const [me, setMe] = useState<Me | null | undefined>()
  const [offline, setOffline] = useState(false)
  const [unsure, setUnsure] = useState(false)
  const known = useRef<Me | null | undefined>(undefined)

  const latest = useRef(0)

  const check = useCallback(async () => {
    const n = ++latest.current
    try {
      const now = await api<Me>('/me')
      if (n !== latest.current) return // asked before something changed
      if (known.current && known.current.id !== now.id) return location.reload() // someone else: nothing here may stay
      known.current = now
      acting.id = now.id
      setMe((old) => (JSON.stringify(old) === JSON.stringify(now) ? old : now))
    } catch (e) {
      if (n !== latest.current) return
      if (!(e instanceof ApiError && e.status === 401)) return setOffline(true)
      known.current = null
      acting.id = ''
      setMe(null)
    }
    setOffline(false)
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
    channel.onmessage = () => {
      setUnsure(true)
      void check()
    }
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
    refresh: () => void check(),
    async login(username, password) {
      await api('/login', 'POST', { username, password })
      await api('/me').catch((e) => {
        throw e instanceof ApiError && e.status === 401 ? new ApiError(401, 'no_cookie', 'no cookie') : e
      })
      announce()
      await check()
    },
    async logout() {
      await api('/logout', 'POST')
      announce()
      latest.current++
      known.current = null
      acting.id = ''
      setMe(null)
    },
  }
}
