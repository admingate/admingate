import type { MySystem } from './api'

/** One page of a system's admin.json. */
export interface Page {
  path: string
  title: string
  /** The permission it takes; none = whoever may enter the system. */
  perm?: string
}
/** An entry of the menu: a page, or a folder of entries. Three levels at most: a menu in the top bar, a heading in it, its pages. */
export interface Entry {
  title: string
  path?: string
  perm?: string
  children?: Entry[]
}
export interface Menu {
  pages: Entry[]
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
  const check = (entries: Entry[], depth: number) => {
    for (const e of entries) {
      if (typeof e?.title !== 'string') throw new Error('admin.json: every entry needs a "title"')
      if (e.children !== undefined) {
        if (!Array.isArray(e.children) || depth === 3) throw new Error(`admin.json: "${e.title}": "children" is a list, three levels deep at most`)
        check(e.children, depth + 1)
      } else if (typeof e.path !== 'string') throw new Error(`admin.json: "${e.title}" needs a "path" or "children"`)
      else if (e.path.startsWith('/') || e.path.startsWith('_')) throw new Error(`admin.json: "${e.path}" must not start with / or _`)
    }
  }
  check(m.pages, 1)
  return m
}

export const allowed = (sys: MySystem, p: { perm?: string }) => !p.perm || sys.admin || sys.perms.includes(p.perm)

/** The pages of a menu, without the folders. */
export const leaves = (entries: Entry[]): Page[] => entries.flatMap((e) => (e.children ? leaves(e.children) : [e as Page]))

/** The menu as someone sees it: the pages they may open, and the folders that still hold some. */
export const visible = (sys: MySystem, entries: Entry[]): Entry[] =>
  entries.flatMap((e) => {
    if (!allowed(sys, e)) return []
    if (!e.children) return [e]
    const children = visible(sys, e.children)
    return children.length ? [{ ...e, children }] : []
  })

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

/** Systems project by project, in the order the first of each comes; those in none last. */
export function byProject<I extends { project: string }>(items: I[]): { name: string; items: I[] }[] {
  const parts = new Map<string, I[]>()
  for (const i of items) parts.set(i.project, [...(parts.get(i.project) ?? []), i])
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
