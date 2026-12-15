import { afterEach, beforeEach, expect, test } from 'bun:test'
import { can, createContext, createSession, defineApp, HubError, type AppContext, type Profile } from '../src/index'

type Call = { url: string; init: RequestInit }
let calls: Call[] = []
let handler: (url: string, init: RequestInit) => Response | Promise<Response>
const realFetch = globalThis.fetch

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const tokenBody = (t: string, ttlMs = 900_000, refresh?: string) =>
  json({ access_token: t, expires_at: new Date(Date.now() + ttlMs).toISOString(), refresh_token: refresh })
const auth = (c: Call) => new Headers(c.init.headers).get('Authorization')

beforeEach(() => {
  calls = []
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init })
    return handler(url, init)
  }) as typeof fetch
  const store = new Map<string, string>()
  globalThis.sessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  } as Storage
})
afterEach(() => {
  globalThis.fetch = realFetch
})

test('refresh is single-flight', async () => {
  let n = 0
  handler = async (url) => {
    expect(url).toBe('/api/v1/auth/refresh')
    await Bun.sleep(5)
    return tokenBody(`t${++n}`)
  }
  const s = createSession({ server: '/api/' })
  const tokens = await Promise.all([s.getToken(), s.getToken(), s.refresh()])
  expect(tokens).toEqual(['t1', 't1', 't1'])
  expect(calls.length).toBe(1)
  expect(await s.getToken()).toBe('t1') // still valid: no call
  expect(calls.length).toBe(1)
})

test('getToken refreshes within 60 s of expiry', async () => {
  let n = 0
  handler = () => tokenBody(`t${++n}`, 30_000)
  const s = createSession({ server: '/api' })
  expect(await s.getToken()).toBe('t1')
  expect(await s.getToken()).toBe('t2')
  expect(calls.length).toBe(2)
})

test('short-lived tokens refresh at a quarter of their lifetime, not on every call', async () => {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  // ADMINGATE_ACCESS_TTL=1m: lifetime 60 s, so the margin is 15 s.
  const jwt = (n: number, iat: number, exp: number) => `${b64({ alg: 'HS256' })}.${b64({ sub: '1', n, iat, exp })}.sig`
  let n = 0
  let left = 60 // seconds the next token still has
  handler = () => {
    const now = Math.floor(Date.now() / 1000)
    const t = jwt(++n, now - (60 - left), now + left)
    return json({ access_token: t, expires_at: new Date((now + left) * 1000).toISOString() })
  }
  const s = createSession({ server: '/api' })
  const first = await s.getToken()
  expect(await Promise.all([s.getToken(), s.getToken()])).toEqual([first, first]) // fresh: no refresh
  expect(calls.length).toBe(1)
  left = 10
  await s.refresh() // now holds a token with 10 s left of 60 s (< 15 s margin)
  await Promise.all([s.getToken(), s.getToken()]) // both share one refresh
  expect(calls.length).toBe(3)
})

test('request retries once after a 401 with a fresh token', async () => {
  let n = 0
  handler = (url, init) => {
    if (url.endsWith('/refresh')) return tokenBody(`t${++n}`)
    return new Headers(init.headers).get('Authorization') === 'Bearer t2' ? json({ ok: true }) : json({ error: 'unauthenticated' }, 401)
  }
  const s = createSession({ server: '/api' })
  const ctx = createContext(s, { code: 'orders', apiBase: 'https://orders.example.com/' })
  const res = await ctx.request('/admin/orders', { headers: { 'X-Test': '1' } })
  expect(res.status).toBe(200)
  const api = calls.filter((c) => c.url === 'https://orders.example.com/admin/orders')
  expect(api.map(auth)).toEqual(['Bearer t1', 'Bearer t2'])
  expect(new Headers(api[1].init.headers).get('X-Test')).toBe('1')
})

test('failed refresh after a 401 returns the 401 and emits logout', async () => {
  let refreshes = 0
  handler = (url) => {
    if (url.endsWith('/refresh')) return ++refreshes === 1 ? tokenBody('t1') : json({ error: 'unauthenticated' }, 401)
    return json({ error: 'unauthenticated' }, 401)
  }
  const s = createSession({ server: '/api' })
  let logouts = 0
  s.on('logout', () => logouts++)
  const res = await s.request('/x')
  expect(res.status).toBe(401)
  expect(logouts).toBe(1)
  expect(calls.filter((c) => c.url === '/x').length).toBe(1) // no retry without a token
  await expect(s.getToken()).rejects.toBeInstanceOf(HubError)
})

test('refresh network errors do not log out', async () => {
  handler = () => {
    throw new TypeError('network down')
  }
  const s = createSession({ server: '/api' })
  let logouts = 0
  s.on('logout', () => logouts++)
  await expect(s.refresh()).rejects.toThrow('network down')
  expect(logouts).toBe(0)
})

test('login errors carry status and code', async () => {
  handler = () => json({ error: 'account_locked', message: 'locked' }, 423)
  const s = createSession({ server: '/api' })
  const err = await s.login('a', 'b').catch((e) => e)
  expect(err).toBeInstanceOf(HubError)
  expect([err.status, err.code]).toEqual([423, 'account_locked'])
})

test('dev-login keeps the refresh token in sessionStorage and sends it in bodies', async () => {
  handler = (url) => (url.endsWith('/logout') ? new Response(null, { status: 204 }) : tokenBody('t', 900_000, url.endsWith('/login') ? 'r1' : 'r2'))
  const s = createSession({ server: 'https://hub.example.com/api', devLogin: true })
  await s.login('admin', 'pw')
  expect(sessionStorage.getItem('admingate_refresh:https://hub.example.com/api')).toBe('r1')
  await s.refresh()
  expect(JSON.parse(calls[1].init.body as string)).toEqual({ refresh_token: 'r1' })
  expect(sessionStorage.getItem('admingate_refresh:https://hub.example.com/api')).toBe('r2')
  await s.logout()
  expect(JSON.parse(calls[2].init.body as string)).toEqual({ refresh_token: 'r2' })
  expect(sessionStorage.getItem('admingate_refresh:https://hub.example.com/api')).toBeNull()
})

test('cookie mode sends no refresh token', async () => {
  handler = () => tokenBody('t', 900_000, 'r1')
  const s = createSession({ server: '/api' })
  await s.login('admin', 'pw')
  await s.refresh()
  expect(JSON.parse(calls[1].init.body as string)).toEqual({})
  expect(calls[1].init.credentials).toBe('include')
})

const profile = (p: Partial<Profile>): Profile => ({ id: 1, username: 'u', name: 'U', is_super: false, roles: [], permissions: [], ...p })

test('can() prefixes short codes and lets super admins through', () => {
  const p = profile({ permissions: ['orders/refund:approve', 'billing/invoice:view'] })
  expect(can(p, 'orders', 'refund:approve')).toBe(true)
  expect(can(p, 'orders', 'invoice:view')).toBe(false)
  expect(can(p, 'orders', 'billing/invoice:view')).toBe(true)
  expect(can(null, 'orders', 'refund:approve')).toBe(false)
  expect(can(profile({ is_super: true }), 'orders', 'anything:at-all')).toBe(true)
})

test('profile events fire only on change and ctx follows the latest profile', async () => {
  let perms = ['orders/order:view']
  handler = (url) => (url.endsWith('/refresh') ? tokenBody('t') : json(profile({ name: 'Ann', permissions: perms })))
  const s = createSession({ server: '/api' })
  const ctx = createContext(s, { code: 'orders', apiBase: '' })
  let events = 0
  const off = ctx.on('profile', () => events++)
  await s.loadProfile()
  await s.loadProfile()
  expect(events).toBe(1)
  expect(ctx.user).toEqual({ id: 1, username: 'u', name: 'Ann', isSuper: false })
  expect(ctx.can('order:view')).toBe(true)
  perms = []
  await s.loadProfile()
  expect(events).toBe(2)
  expect(ctx.can('order:view')).toBe(false)
  off()
  perms = ['x/y:z']
  await s.loadProfile()
  expect(events).toBe(2)
})

test('navigate pushes state and dispatches popstate', () => {
  const pushed: string[] = []
  const events: string[] = []
  const g = globalThis as Record<string, unknown>
  g.history = { pushState: (_s: unknown, _t: string, url: string) => pushed.push(url) }
  g.PopStateEvent ??= class extends Event {}
  addEventListener('popstate', (e) => events.push(e.type))
  createContext(createSession({ server: '' }), { code: 'orders', apiBase: '' }).navigate('/billing/invoices')
  expect(pushed).toEqual(['/billing/invoices'])
  expect(events).toEqual(['popstate'])
})

test('defineApp validates the code and stamps the protocol', () => {
  const def = { code: 'orders', name: 'Orders', pages: [], mount() {}, unmount() {} }
  expect(defineApp(def).protocol).toBe(1)
  expect(() => defineApp({ ...def, code: 'api' })).toThrow()
  expect(() => defineApp({ ...def, code: 'Orders' })).toThrow()
  expect(() => defineApp({ ...def, code: 'login' })).toThrow() // the portal's /login route
})

test('mount gets a ctx that names members an older portal does not provide', async () => {
  let seen: AppContext | undefined
  const app = defineApp({ code: 'orders', name: 'Orders', pages: [], mount: (_el, ctx) => void (seen = ctx), unmount() {} })
  const { getToken: _, ...old } = createContext(createSession({ server: '/api' }), { code: 'orders', apiBase: '' })
  await app.mount({} as HTMLElement, old as AppContext)
  expect(seen!.code).toBe('orders')
  expect(seen!.user.id).toBe(0) // getters still work through the proxy
  expect((seen as unknown as Record<string, unknown>).somethingElse).toBeUndefined() // only known members throw
  expect(() => seen!.getToken).toThrow('admingate: ctx.getToken is not provided by this portal (protocol 1); upgrade the portal')
})

test('the main entry bundles without any dependency and without the portal', async () => {
  const r = await Bun.build({ entrypoints: [new URL('../src/index.ts', import.meta.url).pathname], packages: 'external' })
  expect(await r.outputs[0].text()).not.toMatch(/\bimport\b|\brequire\(/)
})
