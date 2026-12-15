import { PROTOCOL, type AppDefinition, type DefinedApp } from './types'

export * from './types'
export { createSession, HubError, fail, type Session, type SessionOptions } from './session'
export { createContext, can, navigate } from './context'

const CODE = /^[a-z][a-z0-9-]{1,31}$/
const RESERVED = new Set(['adminhub', 'api', 'apps', 'assets'])

export function defineApp(def: AppDefinition): DefinedApp {
  if (!CODE.test(def.code) || RESERVED.has(def.code)) throw new Error(`adminhub: invalid app code "${def.code}"`)
  return { ...def, protocol: PROTOCOL }
}
