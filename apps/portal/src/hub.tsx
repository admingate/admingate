import {
  Alert, Box, Button, Center, Checkbox, CloseButton, createToaster, Switch, Dialog, EmptyState, HStack, Input, NativeSelect, Portal, Spinner, Stack, Text, Toast, Toaster,
} from '@chakra-ui/react'
import { fail, type Page, type PortalConfig, type Profile, type Session } from 'admingate'
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { errorText, type T } from './i18n'
import { ICONS } from './route'

export { errorText }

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
  group: string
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
  /** JSON call against the AdminGate server; throws HubError. */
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

const LOCATION_EVENT = 'admingate:location'
export function patchHistory() {
  for (const m of ['pushState', 'replaceState'] as const) {
    const orig = history[m]
    if ((orig as { admingate?: boolean }).admingate) continue
    const patched = function (this: History, ...args: Parameters<History['pushState']>) {
      orig.apply(this, args)
      dispatchEvent(new Event(LOCATION_EVENT))
    }
    history[m] = Object.assign(patched, { admingate: true })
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

/** An empty title (inside a tab) leaves the note and the buttons. */
export function PageHeader({ title, note, children }: { title: string; note?: string; children?: ReactNode }) {
  return (
    <Stack direction="row" align="center" justify="space-between" mb="4" gap="3" wrap="wrap">
      <Box flex="1" minW="200px">
        {title && (
          <Text as="h1" textStyle="xl" fontWeight="semibold">
            {title}
          </Text>
        )}
        {note && <Text textStyle="sm" color="fg.muted">{note}</Text>}
      </Box>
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

// ---- icons ----

export function Icon({ name, size = 16 }: { name?: string; size?: number }) {
  const d = name && ICONS[name]
  if (!d) return null
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}

// ---- filters ----

/** The filters above a list, and what is left after them. */
export function Toolbar({ children, count, onClear }: { children: ReactNode; count?: string; onClear?: () => void }) {
  const { t } = useHub()
  return (
    <HStack gap="2" mb="3" wrap="wrap">
      {children}
      {onClear && <Button size="sm" variant="ghost" colorPalette="gray" onClick={onClear}>{t('clear')}</Button>}
      {count && <Text textStyle="sm" color="fg.muted" ms="auto" role="status">{count}</Text>}
    </HStack>
  )
}

export function Search({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  return (
    <Input
      size="sm" w={{ base: 'full', sm: '220px' }} bg="bg" type="search" autoComplete="off" placeholder={label} aria-label={label}
      value={value} onChange={(e) => onChange(e.target.value)}
    />
  )
}

/** A filter; its empty choice carries its name. */
export function Select({ label, value, onChange, children }: { label: string; value: string; onChange(v: string): void; children: ReactNode }) {
  const { t } = useHub()
  return (
    <NativeSelect.Root size="sm" w="auto" minW="124px">
      <NativeSelect.Field bg="bg" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        <option value="">{t('any', { what: label })}</option>
        {children}
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  )
}

export const contains = (q: string, ...texts: string[]) => {
  const needle = q.trim().toLowerCase()
  return !needle || texts.some((s) => s.toLowerCase().includes(needle))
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
