import { PROTOCOL, type AppContext, type Profile } from './types'
import type { Session } from './session'

/** Permission check of §2/§8: short codes are prefixed with `code/`, codes containing '/' are full; super admins pass. */
export function can(profile: Profile | null, code: string, perm: string): boolean {
  if (!profile) return false
  return profile.is_super || profile.permissions.includes(perm.includes('/') ? perm : `${code}/${perm}`)
}

/** history.pushState, then a popstate event so any router re-reads the URL. */
export function navigate(path: string): void {
  history.pushState(null, '', path)
  dispatchEvent(new PopStateEvent('popstate', { state: null }))
}

/** Builds the AppContext handed to a sub-app's mount(). `user` and `can()` follow the session's latest profile. */
export function createContext(session: Session, app: { code: string; apiBase: string }): AppContext {
  const apiBase = app.apiBase.replace(/\/+$/, '')
  return {
    protocol: PROTOCOL,
    code: app.code,
    basePath: `/${app.code}`,
    apiBase,
    get user() {
      const p = session.profile
      return { id: p?.id ?? 0, username: p?.username ?? '', name: p?.name ?? '', isSuper: !!p?.is_super }
    },
    can: (perm) => can(session.profile, app.code, perm),
    request: (path, init) => session.request(apiBase + path, init),
    getToken: session.getToken,
    navigate,
    on: session.on,
  }
}
