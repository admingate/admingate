import { PROTOCOL, type AppContext, type AppDefinition, type DefinedApp } from './types'

export * from './types'
export { createSession, HubError, fail, type Session, type SessionOptions } from './session'
export { createContext, can, isSuperOf, navigate } from './context'

const CODE = /^[a-z][a-z0-9-]{1,31}$/
const RESERVED = new Set(['admingate', 'api', 'apps', 'assets', 'login'])

// Every AppContext member this shell knows; the Record type makes a new member a compile error until listed here.
const CTX_MEMBERS: Record<keyof AppContext, 1> = {
  protocol: 1, code: 1, basePath: 1, apiBase: 1, user: 1, can: 1, request: 1, getToken: 1, navigate: 1, on: 1,
}

/** Reading a known member an older portal does not provide throws a clear error instead of `undefined is not a function`. */
function guard(ctx: AppContext): AppContext {
  return new Proxy(ctx, {
    get(target, key, receiver) {
      const v = Reflect.get(target, key, receiver)
      if (v === undefined && typeof key === 'string' && Object.hasOwn(CTX_MEMBERS, key))
        throw new Error(`admingate: ctx.${key} is not provided by this portal (protocol ${target.protocol}); upgrade the portal`)
      return v
    },
  })
}

export function defineApp(def: AppDefinition): DefinedApp {
  if (!CODE.test(def.code) || RESERVED.has(def.code)) throw new Error(`admingate: invalid app code "${def.code}"`)
  return { ...def, protocol: PROTOCOL, mount: (el, ctx) => def.mount(el, guard(ctx)) }
}
