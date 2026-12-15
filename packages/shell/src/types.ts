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
  /** A valid access token, refreshed if it expires within 60 s (or a quarter of its lifetime, if shorter). */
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
  /** AdminGate server base, e.g. 'https://admin-staging.example.com/api'. Default: import.meta.env.VITE_ADMINGATE_SERVER */
  server?: string
  /** This app's backend. Default: import.meta.env.VITE_API_BASE */
  apiBase?: string
  /** Element to render into. Default: document.body */
  container?: HTMLElement
}

/** Body of GET /v1/auth/profile. For super admins `permissions` is empty (they pass every check). */
export interface Profile {
  id: number
  username: string
  name: string
  is_super: boolean
  /** Systems this admin is a super admin of: every permission there, including ones added later. */
  super_apps?: { code: string; name: string }[]
  /** app_code is '' for a top-level role. */
  roles: { id: number; app_code?: string; name: string }[]
  /** Full codes, e.g. 'orders/refund:approve'. */
  permissions: string[]
}

/** Portal runtime config (GET /config.json). Every field is optional. */
export interface PortalConfig {
  title?: string
  logo?: string
  /** Also exposed to sub-apps as `--admingate-primary` on document.documentElement. */
  primaryColor?: string
  locale?: 'en' | 'zh-CN'
  /** AdminGate server base. Default '/api'. */
  server?: string
  /** Message overrides per locale: { 'zh-CN': { key: text } }. */
  messages?: Record<string, Record<string, string>>
  /** Standalone only: backend base of the local app (the registry's api_base otherwise). */
  apiBase?: string
}

/** Argument of `start()` exported by `@admingate/portal`. */
export interface StartOptions {
  /** The portal creates its `#admingate` shadow host inside this element. */
  container: HTMLElement
  config?: PortalConfig
  /** Standalone mode: show only this app, no registry, dev-login when the server is cross-origin. */
  localApp?: DefinedApp
}
