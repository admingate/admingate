// Separate entry (`admingate/standalone`) so production builds of sub-apps never see the dynamic
// import of `admingate/portal` (the prebuilt portal, built from apps/portal).
import type { DefinedApp, StandaloneOptions } from './types'

/** Runs one sub-app inside the real portal frame for local development. */
export async function runStandalone(app: DefinedApp, opts: StandaloneOptions = {}): Promise<void> {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {}
  const portal = await import('admingate/portal')
  await portal.start({
    container: opts.container ?? document.body,
    config: { server: opts.server ?? env.VITE_ADMINGATE_SERVER, apiBase: opts.apiBase ?? env.VITE_API_BASE },
    localApp: app,
  })
}
