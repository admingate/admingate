import { PROTOCOL, type AppDefinition, type DefinedApp, type StandaloneOptions } from './types'

export * from './types'

const CODE = /^[a-z][a-z0-9-]{1,31}$/
const RESERVED = new Set(['adminhub', 'api', 'apps', 'assets'])

export function defineApp(def: AppDefinition): DefinedApp {
  if (!CODE.test(def.code) || RESERVED.has(def.code)) throw new Error(`adminhub: invalid app code "${def.code}"`)
  return { ...def, protocol: PROTOCOL }
}

export async function runStandalone(app: DefinedApp, opts: StandaloneOptions = {}): Promise<void> {
  void app
  void opts
  throw new Error('adminhub: runStandalone not implemented yet') // implemented with the portal (feat/shell-portal)
}
