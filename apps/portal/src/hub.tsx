import {
  Alert, Box, Button, Center, Checkbox, CloseButton, createToaster, Switch, Dialog, EmptyState, Portal, Spinner, Stack, Text, Toast, Toaster,
} from '@chakra-ui/react'
import { fail, HubError, type Page, type PortalConfig, type Profile, type Session } from '@adminhub/shell'
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import type { T } from './i18n'

/** GET /v1/apps item. */
export interface App {
  code: string
  name: string
  entry: string
  styles: string[]
  version: string
  protocol: number
  api_base: string
  pages: Page[]
  sort: number
}

export interface Hub {
  session: Session
  config: PortalConfig
  t: T
  locale: string
  profile: Profile
  apps: App[]
  /** Standalone frame (runStandalone): only the local app, no admin section. */
  standalone: boolean
  /** Full-code check, super admins pass. */
  can(full: string): boolean
  /** JSON call against the AdminHub server; throws HubError. */
  api<R = unknown>(path: string, method?: string, body?: unknown): Promise<R>
  reloadApps(): void
}

export const HubContext = createContext<Hub>(null!)
export const useHub = () => useContext(HubContext)

export async function callApi<R>(session: Session, path: string, method = 'GET', body?: unknown): Promise<R> {
  const res = await session.request(session.server + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) await fail(res)
  return (res.status === 204 ? undefined : await res.json()) as R
}

// ---- location (the portal patches pushState/replaceState so sub-app navigation is observed) ----

const LOCATION_EVENT = 'adminhub:location'
export function patchHistory() {
  for (const m of ['pushState', 'replaceState'] as const) {
    const orig = history[m]
    if ((orig as { adminhub?: boolean }).adminhub) continue
    const patched = function (this: History, ...args: Parameters<History['pushState']>) {
      orig.apply(this, args)
      dispatchEvent(new Event(LOCATION_EVENT))
    }
    history[m] = Object.assign(patched, { adminhub: true })
  }
}
const subscribe = (cb: () => void) => {
  addEventListener('popstate', cb)
  addEventListener(LOCATION_EVENT, cb)
  return () => {
    removeEventListener('popstate', cb)
    removeEventListener(LOCATION_EVENT, cb)
  }
}
export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname)
export const redirect = (path: string) => {
  history.replaceState(null, '', path)
  dispatchEvent(new PopStateEvent('popstate', { state: null }))
}

// ---- data loading ----

export interface Load<D> {
  data?: D
  error?: unknown
  loading: boolean
  reload(): void
}
export function useLoad<D>(fn: () => Promise<D>, deps: unknown[] = []): Load<D> {
  const [state, setState] = useState<{ data?: D; error?: unknown; loading: boolean }>({ loading: true })
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    setState((s) => ({ ...s, loading: true }))
    fn().then(
      (data) => live && setState({ data, loading: false }),
      (error) => live && setState({ error, loading: false }),
    )
    return () => {
      live = false
    }
  }, [...deps, n]) // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload: () => setN((x) => x + 1) }
}

export function errorText(t: T, e: unknown): string {
  if (e instanceof HubError) return t(`err.${e.code}`, {}, e.message || t('err.unknown'))
  if (e instanceof TypeError) return t('err.network')
  return e instanceof Error ? e.message : String(e)
}

// ---- small UI pieces ----

export const toaster = createToaster({ placement: 'top-end', pauseOnPageIdle: true })
export const notify = (title: string, type: 'success' | 'error' = 'success') => toaster.create({ title, type })

export function Toasts() {
  return (
    <Portal>
      <Toaster toaster={toaster} insetInline={{ mdDown: '4' }}>
        {(toast) => (
          <Toast.Root width={{ md: 'sm' }}>
            <Toast.Indicator />
            <Toast.Title flex="1">{toast.title}</Toast.Title>
            <Toast.CloseTrigger />
          </Toast.Root>
        )}
      </Toaster>
    </Portal>
  )
}

export function Loading() {
  return (
    <Center py="16">
      <Spinner color="brand.solid" />
    </Center>
  )
}

export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  const { t } = useHub()
  return (
    <Alert.Root status="error" alignItems="center">
      <Alert.Indicator />
      <Alert.Title flex="1">{errorText(t, error)}</Alert.Title>
      {retry && (
        <Button colorPalette="gray" size="xs" variant="outline" onClick={retry}>
          {t('retry')}
        </Button>
      )}
    </Alert.Root>
  )
}

export function Empty({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <EmptyState.Root size="sm">
      <EmptyState.Content>
        <EmptyState.Title>{title}</EmptyState.Title>
        {description && <EmptyState.Description>{description}</EmptyState.Description>}
        {children}
      </EmptyState.Content>
    </EmptyState.Root>
  )
}

/** Loading / error / empty / data states of a list load. */
export function ListView<I>({ load, children, empty }: { load: Load<{ items: I[] }>; children: (items: I[]) => ReactNode; empty?: string }) {
  const { t } = useHub()
  if (load.error) return <ErrorBox error={load.error} retry={load.reload} />
  if (!load.data) return <Loading />
  if (!load.data.items.length) return <Empty title={empty ?? t('empty')} />
  return <>{children(load.data.items)}</>
}

/** A dialog whose body is a form; the submit handler's errors are shown inline, success closes it. */
export function FormDialog(props: {
  title: string
  onClose(): void
  onSubmit(): Promise<unknown>
  children: ReactNode
  submit?: string
  danger?: boolean
  size?: 'sm' | 'md' | 'lg' | 'xl'
  hideSubmit?: boolean
}) {
  const { t } = useHub()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      await props.onSubmit()
      props.onClose()
    } catch (x) {
      setErr(errorText(t, x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog.Root open onOpenChange={(d) => !d.open && props.onClose()} size={props.size ?? 'md'} scrollBehavior="inside">
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content asChild>
            <form onSubmit={submit}>
              <Dialog.Header>
                <Dialog.Title>{props.title}</Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                <Stack gap="4">
                  {props.children}
                  {err && (
                    <Alert.Root status="error" size="sm">
                      <Alert.Indicator />
                      <Alert.Title>{err}</Alert.Title>
                    </Alert.Root>
                  )}
                </Stack>
              </Dialog.Body>
              <Dialog.Footer>
                <Button colorPalette="gray" variant="outline" onClick={props.onClose}>
                  {props.hideSubmit ? t('close') : t('cancel')}
                </Button>
                {!props.hideSubmit && (
                  <Button type="submit" loading={busy} colorPalette={props.danger ? 'red' : 'brand'}>
                    {props.submit ?? t('save')}
                  </Button>
                )}
              </Dialog.Footer>
              <Dialog.CloseTrigger asChild>
                <CloseButton size="sm" />
              </Dialog.CloseTrigger>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <Stack direction="row" align="center" justify="space-between" mb="4" gap="3" wrap="wrap">
      <Text as="h1" textStyle="xl" fontWeight="semibold">
        {title}
      </Text>
      <Stack direction="row" gap="2">
        {children}
      </Stack>
    </Stack>
  )
}

export const fmtTime = (locale: string, s?: string | null) => (s ? new Date(s).toLocaleString(locale) : '—')

/** A horizontally scrollable bordered box for tables. */
export const TableBox = ({ children }: { children: ReactNode }) => (
  <Box borderWidth="1px" borderRadius="md" overflowX="auto" bg="bg">
    {children}
  </Box>
)

// ---- icons (page.icon names the portal knows; unknown names render nothing) ----

const PATHS: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  box: 'M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  file: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5',
  key: 'M15 7a4 4 0 1 1-4 4M11 11l-8 8v2h3l1-1v-2h2v-2h2l1.5-1.5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  menu: 'M4 6h16M4 12h16M4 18h16',
  down: 'm6 9 6 6 6-6',
}
export function Icon({ name, size = 16 }: { name?: string; size?: number }) {
  const d = name && PATHS[name]
  if (!d) return null
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}

// ---- form controls ----

export function Check({ checked, onChange, children, disabled }: { checked: boolean | 'indeterminate'; onChange(v: boolean): void; children: ReactNode; disabled?: boolean }) {
  return (
    <Checkbox.Root size="sm" checked={checked} disabled={disabled} onCheckedChange={(e) => onChange(!!e.checked)} alignItems="flex-start">
      <Checkbox.HiddenInput />
      <Checkbox.Control mt="0.5" />
      <Checkbox.Label fontWeight="normal">{children}</Checkbox.Label>
    </Checkbox.Root>
  )
}

export function Toggle({ checked, onChange, children }: { checked: boolean; onChange(v: boolean): void; children: ReactNode }) {
  return (
    <Switch.Root size="sm" checked={checked} onCheckedChange={(e) => onChange(e.checked)}>
      <Switch.HiddenInput />
      <Switch.Control />
      <Switch.Label>{children}</Switch.Label>
    </Switch.Root>
  )
}
