import { PROTOCOL, type AppDefinition, type DefinedApp, type StandaloneOptions, type StartOptions } from './types'

export * from './types'
export { createSession, HubError, fail, type Session, type SessionOptions } from './session'
export { createContext, can, navigate } from './context'

const CODE = /^[a-z][a-z0-9-]{1,31}$/
const RESERVED = new Set(['adminhub', 'api', 'apps', 'assets'])

export function defineApp(def: AppDefinition): DefinedApp {
  if (!CODE.test(def.code) || RESERVED.has(def.code)) throw new Error(`adminhub: invalid app code "${def.code}"`)
  return { ...def, protocol: PROTOCOL }
}

/** Runs one sub-app inside the real portal frame for local development (needs `@adminhub/portal` installed). */
export async function runStandalone(app: DefinedApp, opts: StandaloneOptions = {}): Promise<void> {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {}
  let portal: { start(o: StartOptions): Promise<void> }
  try {
    // @ts-ignore -- a bare specifier on purpose: the consuming app's bundler resolves it (dev dependency of the app)
    portal = await import('@adminhub/portal')
  } catch (e) {
    throw new Error('adminhub: runStandalone needs @adminhub/portal — run `bun add -d @adminhub/portal`', { cause: e })
  }
  await portal.start({
    container: opts.container ?? document.body,
    config: { server: opts.server ?? env.VITE_ADMINHUB_SERVER, apiBase: opts.apiBase ?? env.VITE_API_BASE },
    localApp: app,
  })
}
