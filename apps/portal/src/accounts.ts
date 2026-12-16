import type { AdminInfo, Role } from './admins'

/** What one account may do in one place: an app's code, or '' for the top level. */
export interface Access {
  app: string
  super: boolean
  roles: string[]
  /** Also, or only, through a top-level role that holds permissions of this app. */
  viaTop: boolean
}

/** Everything an account was granted, in the order of `apps` with the top level first. */
export function accessOf(a: AdminInfo, topRoles: Role[], apps: string[]): Access[] {
  const all = new Map<string, Access>()
  const at = (app: string) => {
    if (!all.has(app)) all.set(app, { app, super: false, roles: [], viaTop: false })
    return all.get(app)!
  }
  if (a.is_super) at('').super = true
  for (const id of a.role_ids) {
    const role = topRoles.find((r) => r.id === id)
    at('').roles.push(role?.name ?? `#${id}`)
    for (const p of role?.permissions ?? []) {
      const app = p.split('/')[0]!
      if (app !== 'admingate') at(app).viaTop = true
    }
  }
  for (const app of a.super_apps) at(app).super = true
  for (const r of a.app_roles) {
    const cut = r.indexOf('/') // role names may hold slashes, app codes do not
    at(r.slice(0, cut)).roles.push(r.slice(cut + 1))
  }
  const rank = (app: string) => (app === '' ? -1 : apps.includes(app) ? apps.indexOf(app) : apps.length)
  return [...all.values()].sort((x, y) => rank(x.app) - rank(y.app) || x.app.localeCompare(y.app))
}

export const isLocked = (a: AdminInfo) => !!a.locked_until && Date.parse(a.locked_until) > Date.now()
export const statusOf = (a: AdminInfo) => (!a.enabled ? 'disabled' : isLocked(a) ? 'locked' : 'active')

export interface Filter {
  query: string
  /** An app's code, '' for the top level, null for everywhere. */
  app: string | null
  kind: '' | 'super' | 'member' | 'none'
  /** '<app>/<role name>' */
  role: string
  status: '' | 'active' | 'disabled' | 'locked'
}
export const NO_FILTER: Filter = { query: '', app: null, kind: '', role: '', status: '' }
export interface Row {
  admin: AdminInfo
  access: Access[]
}

/** Rank and role are read within the chosen app: a super admin of orders may be a plain member of billing. */
export function matches({ admin, access }: Row, f: Filter): boolean {
  const here = f.app === null ? access : access.filter((x) => x.app === f.app)
  const q = f.query.trim().toLowerCase()
  return (
    (f.app === null || here.length > 0) &&
    (!q || admin.username.toLowerCase().includes(q) || admin.name.toLowerCase().includes(q)) &&
    (!f.kind || (f.kind === 'none' ? access.length === 0 : here.some((x) => x.super === (f.kind === 'super')))) &&
    (!f.role || here.some((x) => x.roles.some((r) => `${x.app}/${r}` === f.role))) &&
    (!f.status || statusOf(admin) === f.status)
  )
}

/** `app`: '' for the top level, null for accounts without any access. */
export interface Section {
  app: string | null
  rows: Row[]
}

/** The matching accounts app by app, super admins leading: top level first, then `order`, last those without access.
 *  An account with access to several apps is listed under each of them. */
export function sections(rows: Row[], order: string[], f: Filter): Section[] {
  const places = f.app !== null ? [f.app] : ['', ...order]
  const out: Section[] = places.map((app) => {
    const isSuper = (r: Row) => r.access.some((x) => x.app === app && x.super)
    const here = rows.filter((r) => matches(r, { ...f, app }))
    return { app, rows: [...here.filter(isSuper), ...here.filter((r) => !isSuper(r))] }
  })
  if (f.app === null) out.push({ app: null, rows: rows.filter((r) => r.access.length === 0 && matches(r, f)) })
  return out.filter((x) => x.rows.length > 0)
}
