import { Box, Button } from '@chakra-ui/react'
import { createContext as createAppContext, PROTOCOL, type DefinedApp } from '@admingate/shell'
import { useEffect, useState } from 'react'
import { Empty, Loading, redirect, useHub, type App } from './hub'
import { resolveApp } from './route'

// <link>/<style> nodes each app added to document.head; disabled while the app is not mounted, never removed.
const headNodes = new Map<string, Set<HTMLLinkElement | HTMLStyleElement>>()

function trackHead(app: App) {
  const nodes = headNodes.get(app.code) ?? new Set()
  headNodes.set(app.code, nodes)
  const add = (list: Iterable<Node>) => {
    for (const n of list) if (n instanceof HTMLLinkElement || n instanceof HTMLStyleElement) nodes.add(n)
  }
  nodes.forEach((n) => (n.disabled = false))
  const observer = new MutationObserver((records) => records.forEach((r) => add(r.addedNodes)))
  observer.observe(document.head, { childList: true })
  for (const href of app.styles) {
    if ([...nodes].some((n) => n.getAttribute('href') === href)) continue
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    document.head.append(link)
  }
  return () => {
    observer.takeRecords().forEach((r) => add(r.addedNodes))
    observer.disconnect()
    nodes.forEach((n) => (n.disabled = true))
  }
}

/** Loads and mounts one sub-app into a light-DOM container projected through <slot name="app">. */
function AppHost({ app, host, localApp }: { app: App; host: HTMLElement; localApp?: DefinedApp }) {
  const { session, t } = useHub()
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let dead = false
    let def: DefinedApp | undefined
    let ok = false
    const el = document.createElement('div')
    const stopHead = trackHead(app)
    setError(null)
    setLoading(true)
    const mounting = (async () => {
      const mod = localApp ? { default: localApp } : await import(/* @vite-ignore */ app.entry)
      def = mod.default as DefinedApp
      if (typeof def?.mount !== 'function') throw new Error(t('app.badEntry'))
      if (def.protocol !== PROTOCOL || app.protocol !== PROTOCOL) throw new Error(t('app.badProtocol', { n: def.protocol ?? app.protocol }))
      if (dead) return
      el.slot = 'app'
      host.append(el)
      await def.mount(el, createAppContext(session, { code: app.code, apiBase: app.api_base }))
      ok = true
    })().then(
      () => !dead && setLoading(false),
      (e) => {
        console.error(`admingate: app ${app.code}`, e)
        if (!dead) setError(e)
      },
    )
    return () => {
      dead = true
      el.removeAttribute('slot')
      // Synchronously: the next app's effect runs right after this cleanup, and its <link>s
      // must not be observed (and later disabled) as this app's.
      stopHead()
      mounting
        .then(() => ok && def!.unmount(el))
        .catch((e) => console.error(`admingate: unmount ${app.code}`, e))
        .finally(() => el.remove())
    }
  }, [app.code, attempt]) // eslint-disable-line react-hooks/exhaustive-deps

  if (error)
    return (
      <Empty title={t('app.failed', { name: app.name })} description={error instanceof Error ? error.message : String(error)}>
        <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
          {t('retry')}
        </Button>
      </Empty>
    )
  return (
    <>
      {loading && <Loading />}
      <Box>
        <slot name="app" />
      </Box>
    </>
  )
}

export function AppView({ app, rest, host, localApp }: { app: App; rest: string; host: HTMLElement; localApp?: DefinedApp }) {
  const { profile, t } = useHub()
  const r = resolveApp(app, rest, profile)
  useEffect(() => {
    if (r.redirect) redirect(r.redirect)
  }, [r.redirect])
  if (r.redirect) return null
  if (r.denied) return <Empty title={t('noPermission')} description={t('noPermission.desc')} />
  return <AppHost key={app.code} app={app} host={host} localApp={localApp} />
}
