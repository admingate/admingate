// Dev-only mock of the AdminGate server (§6.1) with in-memory data, plus a demo sub-app and its backend.
// Run: bun dev/mock.ts (port 18180), then `bun run dev`; Vite proxies /api, /apps and /demo-api here.
// Logins: admin / admin-password (super), alice / alice-password (role "Operators").
// MOCK_ACCESS_TTL=<seconds> shortens access tokens to exercise refresh.

const PORT = 18180
const TTL = Number(process.env.MOCK_ACCESS_TTL ?? 900) * 1000
const now = () => new Date().toISOString()
const rand = () => crypto.randomUUID().replaceAll('-', '')

type Admin = { id: number; username: string; name: string; password: string; enabled: boolean; is_super: boolean; role_ids: number[]; locked_until: string | null; fails: number; created_at: string; updated_at: string }
type Sess = { id: string; admin_id: number; refresh: string; created_at: string; last_active_at: string; expires_at: string; ip: string; user_agent: string; revoked: boolean }

let seq = 100
const admins: Admin[] = [
  { id: 1, username: 'admin', name: 'Super Admin', password: 'admin-password', enabled: true, is_super: true, role_ids: [], locked_until: null, fails: 0, created_at: now(), updated_at: now() },
  { id: 2, username: 'alice', name: 'Alice Chen', password: 'alice-password', enabled: true, is_super: false, role_ids: [1], locked_until: null, fails: 0, created_at: now(), updated_at: now() },
  { id: 3, username: 'bob', name: 'Bob', password: 'bob-password!', enabled: false, is_super: false, role_ids: [2], locked_until: null, fails: 0, created_at: now(), updated_at: now() },
]
const roles = [
  { id: 1, app_code: '', name: 'Operators', description: 'Day-to-day order handling', permissions: ['demo/order:view', 'admingate/audit:read', 'admingate/roles:read'], created_at: now(), updated_at: now() },
  { id: 2, app_code: '', name: 'Finance', description: 'Refunds', permissions: ['demo/order:view', 'demo/refund:approve'], created_at: now(), updated_at: now() },
]
const ADMINGATE = ['admins:read', 'admins:write', 'sessions:write', 'roles:read', 'roles:write', 'permissions:write', 'apps:read', 'apps:write', 'apps:publish', 'keys:write', 'audit:read']
const permissions = [
  ...ADMINGATE.map((c, i) => ({ code: `admingate/${c}`, app_code: 'admingate', name: c, type: 'api', sort: i, unused: false })),
  { code: 'demo/order:view', app_code: 'demo', name: 'View orders', type: 'menu', sort: 0, unused: false },
  { code: 'demo/refund:approve', app_code: 'demo', name: 'Approve refunds', type: 'api', sort: 1, unused: false },
  { code: 'demo/secret:view', app_code: 'demo', name: 'Secret page', type: 'api', sort: 2, unused: false },
  { code: 'demo/legacy:export', app_code: 'demo', name: 'Legacy export', type: 'api', sort: 3, unused: true },
]
const demoPages = [
  { path: 'dashboard', title: 'Dashboard', menu: true, icon: 'home' },
  { path: 'orders', title: 'Orders', perm: 'order:view', menu: true, icon: 'list' },
  { path: 'refunds', title: 'Refunds', perm: 'refund:approve', menu: true, icon: 'file' },
  { path: 'secret', title: 'Secret', perm: 'secret:view' },
]
type AppRow = { code: string; name: string; entry: string | null; styles: string[]; version: string | null; protocol: number | null; api_base: string; pages: unknown[]; sort: number; group: string; enabled: boolean; published_by: string | null; published_at: string | null; created_at: string; updated_at: string }
const apps: AppRow[] = [
  { code: 'demo', name: 'Demo', entry: '/apps/demo/1.1.0/index.js', styles: ['/apps/demo/1.1.0/style.css'], version: '1.1.0', protocol: 1, api_base: '/demo-api', pages: demoPages, sort: 0, group: 'Examples', enabled: true, published_by: 'admin', published_at: now(), created_at: now(), updated_at: now() },
  { code: 'broken', name: 'Broken app', entry: '/apps/broken/0.1.0/index.js', styles: [], version: '0.1.0', protocol: 1, api_base: '', pages: [{ path: 'home', title: 'Home', menu: true }], sort: 5, group: 'Examples', enabled: true, published_by: 'admin', published_at: now(), created_at: now(), updated_at: now() },
  { code: 'billing', name: 'Billing', entry: null, styles: [], version: null, protocol: null, api_base: '', pages: [], sort: 9, group: '', enabled: true, published_by: null, published_at: null, created_at: now(), updated_at: now() },
]
const versions: Record<string, { version: string; published_by: string; created_at: string; entry: string; styles: string[] }[]> = {
  demo: ['1.1.0', '1.0.0'].map((v) => ({ version: v, published_by: 'admin', created_at: now(), entry: `/apps/demo/${v}/index.js`, styles: [`/apps/demo/${v}/style.css`] })),
}
const keys = [{ id: 1, app_code: 'demo', kind: 'service', name: 'production', key_prefix: 'ags_Xy12ab34', created_by: 'admin', created_at: now(), last_used_at: now(), revoked_at: null as string | null }]
const sessions: Sess[] = []
const tokens = new Map<string, { sid: string; exp: number }>()
const audit: { id: number; at: string; actor_type: string; actor_id: string; actor_name: string; action: string; target_type: string; target_id: string; before: unknown; after: unknown; ip: string }[] = []
for (let i = 1; i <= 75; i++) audit.push({ id: i, at: new Date(Date.now() - (80 - i) * 3600e3).toISOString(), actor_type: 'admin', actor_id: '1', actor_name: 'admin', action: i % 3 ? 'auth.login' : 'role.updated', target_type: i % 3 ? 'admin' : 'role', target_id: i % 3 ? '1' : '2', before: i % 3 ? null : { name: 'Finance' }, after: i % 3 ? null : { name: 'Finance', permissions: ['demo/order:view'] }, ip: '127.0.0.1' })

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers })
const err = (status: number, error: string, message: string) => json({ error, message }, status)
const log = (a: Admin | null, action: string, target_type = '', target_id = '', before: unknown = null, after: unknown = null) =>
  audit.push({ id: audit.length + 1, at: now(), actor_type: 'admin', actor_id: String(a?.id ?? ''), actor_name: a?.username ?? '', action, target_type, target_id, before, after, ip: '127.0.0.1' })
const info = ({ password: _p, fails: _f, ...a }: Admin) => ({ ...a, super_apps: [], app_roles: [] })
const permsOf = (a: Admin) => [...new Set(roles.filter((r) => a.role_ids.includes(r.id)).flatMap((r) => r.permissions))].sort()
const appInfo = (a: AppRow) => a

function issue(s: Sess) {
  const access = rand()
  tokens.set(access, { sid: s.id, exp: Date.now() + TTL })
  s.refresh = rand()
  s.last_active_at = now()
  const cookie = `admingate_refresh=${s.refresh}; HttpOnly; SameSite=Strict; Path=/api/v1/auth/; Max-Age=604800`
  // The mock always behaves as if the caller's Origin is in ADMINGATE_DEV_LOGIN_ORIGINS: refresh_token is also in the body.
  return json({ access_token: access, expires_at: new Date(Date.now() + TTL).toISOString(), refresh_token: s.refresh }, 200, { 'Set-Cookie': cookie })
}
function whoami(req: Request): Admin | null {
  const t = tokens.get(req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '')
  if (!t || t.exp < Date.now()) return null
  const s = sessions.find((x) => x.id === t.sid && !x.revoked)
  const a = s && admins.find((x) => x.id === s.admin_id)
  return a?.enabled ? a : null
}
const refreshCookie = (req: Request) => /admingate_refresh=([^;]+)/.exec(req.headers.get('Cookie') ?? '')?.[1]

const DEMO_CSS = '.demo-app{padding:24px;font-family:system-ui}.demo-app h2{color:var(--admingate-primary);margin:0 0 8px}.demo-app button{padding:6px 12px}'

const DEV_ORIGIN = 'http://localhost:15173' // dev-login CORS (§3) for dev/standalone.html
Bun.serve({
  port: PORT,
  async fetch(req) {
    const res = req.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await handle(req)
    if (req.headers.get('Origin') === DEV_ORIGIN) {
      res.headers.set('Access-Control-Allow-Origin', DEV_ORIGIN)
      res.headers.set('Access-Control-Allow-Credentials', 'true')
      res.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type')
      res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE')
    }
    return res
  },
})

async function handle(req: Request): Promise<Response> {
  {
    const url = new URL(req.url)
    const p = url.pathname
    const m = req.method
    const body = m === 'GET' || m === 'DELETE' ? {} : await req.json().catch(() => ({}))

    // Demo sub-app files and backend.
    const file = /^\/apps\/demo\/([^/]+)\/(index\.js|style\.css)$/.exec(p)
    if (file) return file[2] === 'index.js' ? new Response(Bun.file(new URL('./demo-app.js', import.meta.url).pathname)) : new Response(DEMO_CSS, { headers: { 'Content-Type': 'text/css' } })
    if (p === '/demo-api/hello') {
      const a = whoami(req)
      return a ? json({ hello: a.name }) : err(401, 'unauthenticated', 'invalid token')
    }

    if (p === '/v1/auth/login' && m === 'POST') {
      const a = admins.find((x) => x.username === body.username)
      if (a?.locked_until && Date.parse(a.locked_until) > Date.now()) return err(423, 'account_locked', 'account locked')
      if (body.username === 'ratelimit') return err(429, 'rate_limited', 'too many attempts')
      if (!a || a.password !== body.password || !a.enabled) {
        if (a && ++a.fails >= 10) a.locked_until = new Date(Date.now() + 900e3).toISOString()
        log(a ?? null, 'auth.login_failed', 'admin', String(a?.id ?? ''))
        return err(401, 'unauthenticated', 'invalid username or password')
      }
      a.fails = 0
      const s: Sess = { id: rand().slice(0, 22), admin_id: a.id, refresh: '', created_at: now(), last_active_at: now(), expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), ip: '127.0.0.1', user_agent: req.headers.get('User-Agent') ?? '', revoked: false }
      sessions.push(s)
      log(a, 'auth.login', 'admin', String(a.id))
      return issue(s)
    }
    if (p === '/v1/auth/refresh' && m === 'POST') {
      const s = sessions.find((x) => x.refresh === (body.refresh_token || refreshCookie(req)) && !x.revoked)
      const a = s && admins.find((x) => x.id === s.admin_id && x.enabled)
      return s && a ? issue(s) : err(401, 'unauthenticated', 'invalid refresh token')
    }
    if (p === '/v1/auth/logout' && m === 'POST') {
      const s = sessions.find((x) => x.refresh === (body.refresh_token || refreshCookie(req)))
      if (s) s.revoked = true
      return new Response(null, { status: 204, headers: { 'Set-Cookie': 'admingate_refresh=; Path=/api/v1/auth/; Max-Age=0' } })
    }

    const me = whoami(req)
    if (!me) return err(401, 'unauthenticated', 'invalid or expired token')
    const can = (c: string) => me.is_super || permsOf(me).includes(`admingate/${c}`)
    const need = (c: string) => (can(c) ? null : err(403, 'forbidden', `missing admingate/${c}`))

    if (p === '/v1/auth/profile') return json({ id: me.id, username: me.username, name: me.name, is_super: me.is_super, roles: roles.filter((r) => me.role_ids.includes(r.id)).map(({ id, name }) => ({ id, name })), permissions: me.is_super ? [] : permsOf(me) })
    if (p === '/v1/auth/password' && m === 'POST') {
      if (body.old_password !== me.password) return err(400, 'bad_request', 'old password is wrong')
      if (String(body.new_password).length < 10) return err(400, 'bad_request', 'password must be at least 10 characters')
      me.password = body.new_password
      log(me, 'auth.password_changed', 'admin', String(me.id))
      return new Response(null, { status: 204 })
    }
    if (p === '/v1/apps') {
      const mine = permsOf(me)
      return json({ items: apps.filter((a) => a.enabled && a.version && (me.is_super || mine.some((c) => c.startsWith(`${a.code}/`)) || a.code === 'broken')).sort((a, b) => a.sort - b.sort) })
    }

    let r: RegExpExecArray | null
    if (p === '/v1/admin/apps' && m === 'GET') return need('apps:read') ?? json({ items: apps.map(appInfo) })
    if (p === '/v1/admin/apps' && m === 'POST') {
      if (!can('apps:write')) return need('apps:write')!
      if (apps.some((a) => a.code === body.code)) return err(409, 'conflict', 'app exists')
      const a: AppRow = { code: body.code, name: body.name, entry: null, styles: [], version: null, protocol: null, api_base: body.api_base ?? '', pages: [], sort: body.sort ?? 0, group: body.group ?? '', enabled: true, published_by: null, published_at: null, created_at: now(), updated_at: now() }
      apps.push(a)
      log(me, 'app.created', 'app', a.code, null, a)
      return json(a, 201)
    }
    if ((r = /^\/v1\/admin\/apps\/([^/]+)$/.exec(p)) && m === 'PATCH') {
      const a = apps.find((x) => x.code === r![1])
      if (!a) return err(404, 'not_found', 'no such app')
      if (!can('apps:write')) return need('apps:write')!
      const before = { ...a }
      for (const k of ['name', 'group', 'sort', 'enabled', 'api_base'] as const) if (k in body) (a as Record<string, unknown>)[k] = body[k]
      a.updated_at = now()
      log(me, 'app.updated', 'app', a.code, before, a)
      return json(a)
    }
    if ((r = /^\/v1\/admin\/apps\/([^/]+)\/versions$/.exec(p))) {
      const a = apps.find((x) => x.code === r![1])
      return need('apps:read') ?? json({ items: (versions[r[1]] ?? []).map((v) => ({ ...v, name: a?.name, protocol: 1, api_base: a?.api_base, pages: a?.pages, current: v.version === a?.version })) })
    }
    if (p === '/v1/apps/rollback' && m === 'POST') {
      if (!can('apps:publish')) return need('apps:publish')!
      const a = apps.find((x) => x.code === body.code)
      const v = versions[body.code]?.find((x) => x.version === body.version)
      if (!a || !v) return err(404, 'not_found', 'no such version')
      Object.assign(a, { version: v.version, entry: v.entry, styles: v.styles, published_by: me.username, published_at: now() })
      log(me, 'app.rolled_back', 'app', a.code, null, { version: v.version })
      return json(a)
    }
    if ((r = /^\/v1\/admin\/apps\/([^/]+)\/keys$/.exec(p))) {
      if (m === 'GET') return need('apps:read') ?? json({ items: keys.filter((k) => k.app_code === r![1]) })
      if (!can('keys:write')) return need('keys:write')!
      const secret = (body.kind === 'publish' ? 'agp_' : 'ags_') + rand() + rand()
      const k = { id: ++seq, app_code: r[1], kind: body.kind, name: body.name, key_prefix: secret.slice(0, 12), created_by: me.username, created_at: now(), last_used_at: null as unknown as string, revoked_at: null as string | null }
      keys.push(k)
      log(me, 'key.created', 'key', String(k.id), null, k)
      return json({ ...k, secret }, 201)
    }
    if ((r = /^\/v1\/admin\/apps\/([^/]+)\/keys\/(\d+)$/.exec(p)) && m === 'DELETE') {
      if (!can('keys:write')) return need('keys:write')!
      const k = keys.find((x) => x.id === Number(r![2]))
      if (k) k.revoked_at = now()
      log(me, 'key.revoked', 'key', r[2])
      return new Response(null, { status: 204 })
    }
    if (p === '/v1/admin/admins' && m === 'GET') return need('admins:read') ?? json({ items: admins.map(info) })
    if (p === '/v1/admin/admins' && m === 'POST') {
      if (!can('admins:write')) return need('admins:write')!
      if (admins.some((a) => a.username === body.username)) return err(409, 'conflict', 'username already exists')
      if (body.is_super && !me.is_super) return err(403, 'forbidden', 'only super admins can grant is_super')
      const a: Admin = { id: ++seq, username: body.username, name: body.name, password: body.password, enabled: true, is_super: !!body.is_super, role_ids: body.role_ids ?? [], locked_until: null, fails: 0, created_at: now(), updated_at: now() }
      admins.push(a)
      log(me, 'admin.created', 'admin', String(a.id), null, info(a))
      return json(info(a), 201)
    }
    if ((r = /^\/v1\/admin\/admins\/(\d+)$/.exec(p)) && m === 'PATCH') {
      if (!can('admins:write')) return need('admins:write')!
      const a = admins.find((x) => x.id === Number(r![1]))
      if (!a) return err(404, 'not_found', 'no such admin')
      if ((a.is_super || body.is_super) && !me.is_super) return err(403, 'forbidden', 'only super admins can modify super admins')
      const before = info(a)
      for (const k of ['name', 'enabled', 'role_ids', 'password', 'is_super'] as const) if (k in body) (a as Record<string, unknown>)[k] = body[k]
      if (body.enabled === false || body.password) sessions.filter((s) => s.admin_id === a.id).forEach((s) => (s.revoked = true))
      a.updated_at = now()
      log(me, 'admin.updated', 'admin', String(a.id), before, info(a))
      return json(info(a))
    }
    if ((r = /^\/v1\/admin\/admins\/(\d+)\/sessions(?:\/([^/]+))?$/.exec(p))) {
      const mine = sessions.filter((s) => s.admin_id === Number(r![1]) && !s.revoked)
      if (m === 'GET') return need('admins:read') ?? json({ items: mine.map(({ refresh: _r, revoked: _v, admin_id: _a, ...s }) => s) })
      if (!can('sessions:write')) return need('sessions:write')!
      mine.filter((s) => !r![2] || s.id === r![2]).forEach((s) => (s.revoked = true))
      log(me, 'session.revoked', 'admin', r[1])
      return new Response(null, { status: 204 })
    }
    if (p === '/v1/admin/roles' && m === 'GET') return need('roles:read') ?? json({ items: roles })
    if (p === '/v1/admin/roles' && m === 'POST') {
      if (!can('roles:write')) return need('roles:write')!
      const role = { id: ++seq, app_code: '', name: body.name, description: body.description ?? '', permissions: body.permissions ?? [], created_at: now(), updated_at: now() }
      roles.push(role)
      log(me, 'role.created', 'role', String(role.id), null, role)
      return json(role, 201)
    }
    if ((r = /^\/v1\/admin\/roles\/(\d+)$/.exec(p))) {
      if (!can('roles:write')) return need('roles:write')!
      const i = roles.findIndex((x) => x.id === Number(r![1]))
      if (i < 0) return err(404, 'not_found', 'no such role')
      if (m === 'DELETE') {
        roles.splice(i, 1)
        admins.forEach((a) => (a.role_ids = a.role_ids.filter((id) => id !== Number(r![1]))))
        log(me, 'role.deleted', 'role', r[1])
        return new Response(null, { status: 204 })
      }
      const before = { ...roles[i] }
      Object.assign(roles[i], body, { updated_at: now() })
      log(me, 'role.updated', 'role', r[1], before, roles[i])
      return json(roles[i])
    }
    if (p === '/v1/admin/permissions' && m === 'GET') {
      const app = url.searchParams.get('app')
      return need('roles:read') ?? json({ items: permissions.filter((x) => !app || x.app_code === app) })
    }
    if (p === '/v1/admin/permissions' && m === 'DELETE') {
      if (!can('permissions:write')) return need('permissions:write')!
      const i = permissions.findIndex((x) => x.code === url.searchParams.get('code'))
      if (i < 0) return err(404, 'not_found', 'no such permission')
      if (!permissions[i].unused) return err(409, 'conflict', 'permission is still declared')
      const [gone] = permissions.splice(i, 1)
      roles.forEach((x) => (x.permissions = x.permissions.filter((c) => c !== gone.code)))
      log(me, 'permission.deleted', 'permission', gone.code)
      return new Response(null, { status: 204 })
    }
    if (p === '/v1/admin/audit') {
      if (!can('audit:read')) return need('audit:read')!
      const q = url.searchParams
      const limit = Math.min(Number(q.get('limit') ?? 50), 200)
      const before = Number(q.get('before_id') ?? Infinity)
      const rows = [...audit]
        .reverse()
        .filter((a) => a.id < before && (!q.get('action') || a.action === q.get('action')) && (!q.get('actor') || a.actor_name === q.get('actor') || a.actor_id === q.get('actor')) && (!q.get('target_type') || a.target_type === q.get('target_type')) && (!q.get('target_id') || a.target_id === q.get('target_id')))
      const items = rows.slice(0, limit)
      return json({ items, next_before_id: rows.length > limit ? items[items.length - 1].id : null })
    }
    return err(404, 'not_found', `${m} ${p}`)
  }
}
console.log(`mock AdminGate on http://localhost:${PORT}`)
