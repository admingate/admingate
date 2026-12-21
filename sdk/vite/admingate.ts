// A Vite plugin that writes admin.json from the routes of your router, so the menu is kept in one place.
//
// Copy this file into your project (it needs nothing but Vite), then in vite.config.ts:
//
//   import { admingate } from './admingate'
//   plugins: [react(), admingate({ routes: './src/routes.tsx' })]
//
// The module exports the routes as data: React Router's RouteObject[] or Vue Router's RouteRecordRaw[].
// A route with a title is a page of the menu: `handle: { title, perm }` in React Router, `meta: { title, perm }` in Vue.
// A titled route with titled routes under it is a folder; routes without a title are left out, and so are
// their titled children brought up a level (layouts). Three levels at most, as admin.json allows.
//
// `bun dev` serves the file at <base>admin.json, read anew on each request; `vite build` puts it in the output.
// The module is loaded outside a browser: keep `window` and `document` inside your components.
import type { Plugin } from 'vite'

export interface Options {
  /** The module with the routes, from the project's root. */
  routes: string
  /** The name of its export. Default: routes. */
  name?: string
  /** For a frontend that is not a single-page app: every page reloads. */
  reload?: boolean
}

export interface Entry { title: string; path?: string; perm?: string; children?: Entry[] }
interface Meta { title?: unknown; perm?: unknown }
interface Route { path?: string; index?: boolean; handle?: Meta; meta?: Meta; children?: Route[] }

const join = (base: string, path = '') => (path.startsWith('/') ? path : `${base}/${path}`).replace(/\/+/g, '/').replace(/^\/|\/$/g, '')

/** The menu of admin.json from a router's routes. */
export function menuOf(routes: Route[], base = '', depth = 1): Entry[] {
  return routes.flatMap((r) => {
    const path = join(base, r.path)
    const { title, perm } = r.handle ?? r.meta ?? {}
    if (title !== undefined && typeof title !== 'string') throw new Error(`admingate: the title of the route "${path}" is not text`)
    if (perm !== undefined && typeof perm !== 'string') throw new Error(`admingate: the perm of "${title ?? path}" is not text`)
    const below = r.children ? menuOf(r.children, path, title ? depth + 1 : depth) : []
    if (!title) return below
    const own = perm ? { title, perm } : { title }
    if (below.length) {
      if (depth >= 3) throw new Error(`admingate: "${title}" is a folder four levels deep; three at most`)
      return [{ ...own, children: below }]
    }
    if (/[:*?]/.test(path)) throw new Error(`admingate: the page "${title}" has a parameter in its path "${path}"`)
    return [{ path, ...own }]
  })
}

export function admingate(o: Options): Plugin {
  let root = ''
  let file = 'admin.json'
  const json = (mod: Record<string, unknown>) => {
    const routes = mod[o.name ?? 'routes']
    if (!Array.isArray(routes)) throw new Error(`admingate: ${o.routes} has no export "${o.name ?? 'routes'}" that is a list of routes`)
    return `${JSON.stringify(o.reload ? { reload: true, pages: menuOf(routes) } : { pages: menuOf(routes) }, null, 2)}\n`
  }
  return {
    name: 'admingate-menu',
    configResolved(c) {
      root = c.root
      file = `${c.base}admin.json`
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== file) return next()
        server.ssrLoadModule(o.routes).then((mod) => {
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-cache')
          res.end(json(mod))
        }, next)
      })
    },
    async generateBundle() {
      const { runnerImport } = await import('vite')
      const { module } = await runnerImport<Record<string, unknown>>(o.routes, { root, configFile: false, logLevel: 'error' })
      this.emitFile({ type: 'asset', fileName: 'admin.json', source: json(module) })
    },
  }
}
