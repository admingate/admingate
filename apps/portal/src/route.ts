import { can, type Page, type Profile } from '@admingate/shell'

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

/** AdminGate's own sections with the permission needed to see each. */
export const ADMIN_SECTIONS = [
  { key: 'admins', perm: 'admingate/admins:read', icon: 'users' },
  { key: 'roles', perm: 'admingate/roles:read', icon: 'shield' },
  { key: 'apps', perm: 'admingate/apps:read', icon: 'box' },
  { key: 'register-keys', perm: 'admingate/apps:read', icon: 'key' },
  { key: 'permissions', perm: 'admingate/roles:read', icon: 'list' },
  { key: 'audit', perm: 'admingate/audit:read', icon: 'clock' },
] as const
/** The super admin of a system manages it under 'apps', without any AdminGate permission. */
export const adminSections = (profile: Profile | null) =>
  ADMIN_SECTIONS.filter((s) => can(profile, 'admingate', s.perm) || (s.key === 'apps' && !!profile?.super_apps?.length))

/** Splits '/orders/list/12' into ['orders', 'list/12']. */
export function splitPath(path: string): [string, string] {
  const [, first = '', ...rest] = path.replace(/\/+$/, '').split('/')
  return [first, rest.join('/')]
}

// page.icon names the portal knows, listed in docs/spec.md §8; unknown names render nothing)

export const ICONS: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  box: 'M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  file: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5',
  form: 'M9 3h6v3H9zM9 4.5H6a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6.5a2 2 0 0 0-2-2h-3M8 11h8M8 15h8M8 19h4',
  key: 'M15 7a4 4 0 1 1-4 4M11 11l-8 8v2h3l1-1v-2h2v-2h2l1.5-1.5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  menu: 'M4 6h16M4 12h16M4 18h16',
  down: 'm6 9 6 6 6-6',
}
