import { can, type Page, type Profile } from '@adminhub/shell'

/** Page whose path is `rest` or a prefix of it ('list' matches 'list' and 'list/12'); the longest wins. */
export function matchPage(pages: Page[], rest: string): Page | undefined {
  let best: Page | undefined
  for (const p of pages)
    if ((rest === p.path || rest.startsWith(`${p.path}/`)) && (!best || p.path.length > best.path.length)) best = p
  return best
}

export const visible = (code: string, p: Page, profile: Profile | null) => !p.perm || can(profile, code, p.perm)
export const menuPages = (app: { code: string; pages: Page[] }, profile: Profile | null) =>
  app.pages.filter((p) => p.menu && visible(app.code, p, profile))

/** What to show for /<code>/<rest>: redirect the app root to its first visible menu page, deny a page the user lacks. */
export function resolveApp(app: { code: string; pages: Page[] }, rest: string, profile: Profile | null): { redirect?: string; denied?: boolean } {
  if (!rest) {
    const first = menuPages(app, profile)[0]
    return first ? { redirect: `/${app.code}/${first.path}` } : {}
  }
  const page = matchPage(app.pages, rest)
  return page && !visible(app.code, page, profile) ? { denied: true } : {}
}

/** AdminHub's own sections with the permission needed to see each. */
export const ADMIN_SECTIONS = [
  { key: 'admins', perm: 'adminhub/admins:read', icon: 'users' },
  { key: 'roles', perm: 'adminhub/roles:read', icon: 'shield' },
  { key: 'apps', perm: 'adminhub/apps:read', icon: 'box' },
  { key: 'permissions', perm: 'adminhub/roles:read', icon: 'key' },
  { key: 'audit', perm: 'adminhub/audit:read', icon: 'clock' },
] as const
export const adminSections = (profile: Profile | null) => ADMIN_SECTIONS.filter((s) => can(profile, 'adminhub', s.perm))

/** Splits '/orders/list/12' into ['orders', 'list/12']. */
export function splitPath(path: string): [string, string] {
  const [, first = '', ...rest] = path.replace(/\/+$/, '').split('/')
  return [first, rest.join('/')]
}
