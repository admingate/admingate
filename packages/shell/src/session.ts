import type { Profile, ShellEvent } from './types'

/** An HTTP error from the AdminGate server: `code` is the `error` field of the JSON body. */
export class HubError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** Throws the response as a HubError. */
export async function fail(res: Response): Promise<never> {
  const body = await res.json().catch(() => ({}))
  throw new HubError(res.status, body.error ?? `http_${res.status}`, body.message ?? res.statusText)
}

/** How long before expiry to refresh: 60 s, or a quarter of the token's lifetime (exp − iat) when that is shorter,
 *  so a short ADMINGATE_ACCESS_TTL does not refresh on every call. */
function earlyRefresh(jwt: string): number {
  try {
    const c = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    if (typeof c.iat === 'number' && typeof c.exp === 'number') return Math.min(60_000, ((c.exp - c.iat) * 1000) / 4)
  } catch {}
  return 60_000
}

export interface SessionOptions {
  /** AdminGate server base, e.g. '/api' or 'https://admin.example.com/api'. */
  server: string
  /** Dev-login (§3): the refresh token travels in JSON bodies and lives in sessionStorage (per tab, gone when the browser closes). Default: cookie mode. */
  devLogin?: boolean
}

export interface Session {
  readonly server: string
  /** Last profile loaded with loadProfile(); null when logged out. */
  readonly profile: Profile | null
  /** Throws HubError (401 bad credentials, 423 account_locked, 429 rate_limited). */
  login(username: string, password: string): Promise<void>
  /** Single-flight. On 401/403 the session is cleared and `logout` is emitted; then it throws. */
  refresh(): Promise<string>
  logout(): Promise<void>
  /** The access token, refreshed first if it expires within 60 s (or a quarter of its lifetime, if shorter). Concurrent calls share one refresh. */
  getToken(): Promise<string>
  /** GET /v1/auth/profile; emits `profile` when it differs from the previous one. */
  loadProfile(): Promise<Profile>
  /** fetch(url) with a Bearer token; on 401 refreshes once and retries once. */
  request(url: string, init?: RequestInit): Promise<Response>
  on(event: ShellEvent, fn: () => void): () => void
}

export function createSession(opts: SessionOptions): Session {
  const server = opts.server.replace(/\/+$/, '')
  const key = `admingate_refresh:${server}`
  const listeners = new Map<ShellEvent, Set<() => void>>()
  let token = ''
  let exp = 0
  let margin = 60_000
  let inflight: Promise<string> | null = null
  let profile: Profile | null = null

  const emit = (e: ShellEvent) => listeners.get(e)?.forEach((fn) => fn())
  const post = (path: string, body: object = {}) =>
    fetch(server + path, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const devBody = () => (opts.devLogin ? { refresh_token: sessionStorage.getItem(key) ?? '' } : {})
  const clear = () => {
    token = ''
    exp = 0
    profile = null
    if (opts.devLogin) sessionStorage.removeItem(key)
  }
  async function accept(res: Response) {
    if (!res.ok) await fail(res)
    const b = await res.json()
    token = b.access_token
    exp = Date.parse(b.expires_at)
    margin = earlyRefresh(token)
    if (opts.devLogin && b.refresh_token) sessionStorage.setItem(key, b.refresh_token)
    emit('token')
    return token
  }

  function refresh() {
    inflight ??= (async () => {
      try {
        const res = await post('/v1/auth/refresh', devBody())
        if (res.status === 401 || res.status === 403) {
          clear()
          emit('logout')
        }
        return await accept(res)
      } finally {
        inflight = null
      }
    })()
    return inflight
  }

  const getToken = async () => (token && exp - Date.now() > margin ? token : refresh())

  async function request(url: string, init: RequestInit = {}) {
    const send = (t: string) => {
      const headers = new Headers(init.headers)
      headers.set('Authorization', `Bearer ${t}`)
      return fetch(url, { ...init, headers })
    }
    const res = await send(await getToken())
    if (res.status !== 401) return res
    let fresh: string
    try {
      fresh = await refresh()
    } catch {
      return res
    }
    return send(fresh)
  }

  return {
    server,
    get profile() {
      return profile
    },
    async login(username, password) {
      await accept(await post('/v1/auth/login', { username, password }))
    },
    refresh,
    async logout() {
      await post('/v1/auth/logout', devBody()).catch(() => {})
      clear()
      emit('logout')
    },
    getToken,
    async loadProfile() {
      const res = await request(`${server}/v1/auth/profile`)
      if (!res.ok) await fail(res)
      const p: Profile = await res.json()
      const changed = JSON.stringify(p) !== JSON.stringify(profile)
      profile = p
      if (changed) emit('profile')
      return p
    },
    request,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event)!.add(fn)
      return () => void listeners.get(event)!.delete(fn)
    },
  }
}
