import type { MySystem } from './api'

/** One entry of a system's admin.json. */
export interface Page {
  path: string
  title: string
  /** The permission it takes; none = whoever may enter the system. */
  perm?: string
  /** Pages of one group share a menu in the top bar. */
  group?: string
}
export interface Menu {
  pages: Page[]
  /** The frontend is not a single-page app: opening a page loads it. */
  reload?: boolean
}

/** Splits '/orders/list/12' into ['orders', 'list/12']. */
export function splitPath(path: string): [string, string] {
  const [, first = '', ...rest] = path.split('/')
  return [first, rest.join('/')]
}

/** Checks an admin.json; throws on what cannot be used. */
export function parseMenu(v: unknown): Menu {
  const m = v as Menu
  if (!m || !Array.isArray(m.pages)) throw new Error('admin.json: "pages" is missing')
  for (const p of m.pages) {
    if (typeof p?.path !== 'string' || typeof p.title !== 'string') throw new Error('admin.json: every page needs a "path" and a "title"')
    if (p.path.startsWith('/') || p.path.startsWith('_')) throw new Error(`admin.json: "${p.path}" must not start with / or _`)
  }
  return m
}

export const allowed = (sys: MySystem, p: Page) => !p.perm || sys.admin || sys.perms.includes(p.perm)

/** The page whose path is `rest` or a parent of it ('list' for 'list/12'); the longest wins. A path may hold a query
 *  or a hash, for frontends that tell their pages apart by it ('#/list', 'index.php?page=list'). */
export function matchPage(pages: Page[], rest: string): Page | undefined {
  const plain = rest.replace(/[?#].*$/, '').replace(/\/+$/, '')
  const covers = (path: string) => {
    const at = /[?#]/.test(path) ? rest : plain
    return path === '' || (at.startsWith(path) && /^([/?&#]|$)/.test(at.slice(path.length)))
  }
  let best: Page | undefined
  for (const p of pages) if (covers(p.path) && (!best || p.path.length > best.path.length)) best = p
  return best
}

export interface Tab {
  title: string
  pages: Page[]
}
/** The tabs of the top bar: a page each, or a group of them, in the order of the file. */
export function tabs(pages: Page[]): Tab[] {
  const out: (Tab & { group?: string })[] = []
  for (const p of pages) {
    const group = p.group && out.find((x) => x.group === p.group)
    if (group) group.pages.push(p)
    else out.push({ title: p.group || p.title, pages: [p], group: p.group })
  }
  return out
}

/** Parts in the order their first item appears, those without a heading last. */
export function byGroup<I extends { group: string }>(items: I[]): { name: string; items: I[] }[] {
  const parts = new Map<string, I[]>()
  for (const i of items) parts.set(i.group, [...(parts.get(i.group) ?? []), i])
  return [...parts].map(([name, items]) => ({ name, items })).sort((a, b) => Number(!a.name) - Number(!b.name))
}

/** The hue of a system, from its number. The golden angle keeps any few systems far apart. */
export const hueOf = (color: number) => Math.round(color * 137.5 + 110) % 360

/** Where to go after signing in: only an address of this shell. */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith('/')) return '/'
  const u = new URL(next, 'http://x')
  return u.origin === 'http://x' && u.pathname !== '/login' ? u.pathname + u.search + u.hash : '/'
}

export const contains = (q: string, ...texts: string[]) => {
  const needle = q.trim().toLowerCase()
  return !needle || texts.some((s) => s.toLowerCase().includes(needle))
}
