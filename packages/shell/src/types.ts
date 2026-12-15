// Sub-app protocol 1. Frozen for 1.x: fields may be added, never changed or removed.

export const PROTOCOL = 1 as const

export interface Page {
  /** Relative to the app's basePath, no leading slash: 'list' → /orders/list (and /orders/list/...). */
  path: string
  title: string
  /** Short permission code ('refund:approve'); omitted = any logged-in user with access to the app. */
  perm?: string
  /** Show in the side menu. Default false. */
  menu?: boolean
  /** Optional icon name; the portal ignores names it does not know. */
  icon?: string
}

export interface AppManifest {
  code: string
  name: string
  pages: Page[]
}

export interface User {
  id: number
  username: string
  name: string
  isSuper: boolean
}

export type ShellEvent = 'logout' | 'token' | 'profile'

export interface AppContext {
  protocol: typeof PROTOCOL
  code: string
  /** '/orders' — use as the router basename. */
  basePath: string
  /** This app's backend base URL, e.g. 'https://orders-api.example.com'. */
  apiBase: string
  user: User
  /** Short codes are prefixed with `code/`; a code containing '/' is used as-is. Super admins always pass. */
  can(perm: string): boolean
  /** fetch(apiBase + path) with a Bearer token; refreshes once and retries on 401. */
  request(path: string, init?: RequestInit): Promise<Response>
  /** A valid access token, refreshed if it expires within 60 s. */
  getToken(): Promise<string>
  /** Navigate anywhere inside the portal, e.g. '/billing/invoices'. */
  navigate(path: string): void
  /** Returns an unsubscribe function. */
  on(event: ShellEvent, fn: () => void): () => void
}

export interface AppDefinition extends AppManifest {
  mount(el: HTMLElement, ctx: AppContext): void | Promise<void>
  unmount(el: HTMLElement): void | Promise<void>
}

export interface DefinedApp extends AppDefinition {
  protocol: typeof PROTOCOL
}

export interface StandaloneOptions {
  /** AdminHub server base, e.g. 'https://admin-staging.example.com/api'. Default: import.meta.env.VITE_ADMINHUB_SERVER */
  server?: string
  /** This app's backend. Default: import.meta.env.VITE_API_BASE */
  apiBase?: string
  /** Element to render into. Default: document.body */
  container?: HTMLElement
}
