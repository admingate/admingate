// Separate entry (`@adminhub/shell/standalone`) so production builds of sub-apps never see
// the dynamic import of @adminhub/portal, which only dev installs provide.
import type { DefinedApp, StandaloneOptions, StartOptions } from './types'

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
