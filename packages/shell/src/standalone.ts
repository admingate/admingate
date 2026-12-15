// Separate entry (`@admingate/shell/standalone`) so production builds of sub-apps never see
// the dynamic import of @admingate/portal, which only dev installs provide.
import type { DefinedApp, StandaloneOptions } from './types'

/** Runs one sub-app inside the real portal frame for local development (needs `@admingate/portal` installed). */
export async function runStandalone(app: DefinedApp, opts: StandaloneOptions = {}): Promise<void> {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {}
  let portal: typeof import('@admingate/portal')
  try {
    // A bare specifier on purpose: the consuming app's bundler resolves it (dev dependency of the app).
    portal = await import('@admingate/portal')
  } catch (e) {
    throw new Error('admingate: runStandalone needs @admingate/portal — run `bun add -d @admingate/portal`', { cause: e })
  }
  await portal.start({
    container: opts.container ?? document.body,
    config: { server: opts.server ?? env.VITE_ADMINGATE_SERVER, apiBase: opts.apiBase ?? env.VITE_API_BASE },
    localApp: app,
  })
}
