import {
  Alert, Avatar, Badge, Box, Button, Center, Checkbox, CloseButton, createToaster, Dialog, Drawer, Field, Flex, Grid, HStack, IconButton, Input, InputGroup, Link, Popover, Portal, Skeleton, Spinner, Stack, Text, Toast, Toaster,
} from '@chakra-ui/react'
import { ChevronRight, Copy, Eye, EyeOff, RefreshCw, Search as SearchIcon } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode, type Ref } from 'react'
import { errorText, t, time, type Key } from './i18n'
import { follow, navigate } from './nav'

// ---- loading ----

export interface Load<D> {
  data?: D
  error?: unknown
  reload(): void
}
/** Waits are shown from 300 ms on (see Late), and then for half a second at least: no flicker. */
export async function steady<D>(wait: Promise<D>): Promise<D> {
  const from = performance.now()
  try {
    return await wait
  } finally {
    const took = performance.now() - from
    if (took > 300 && took < 800) await new Promise((r) => setTimeout(r, 800 - took))
  }
}
/** What shows a wait, once it is one. */
const Late = ({ children }: { children: ReactNode }) => <Box display="contents" css={{ '& > *': { animation: 'fade-in 150ms 300ms backwards' } }}>{children}</Box>

/** Runs fn now and whenever deps change. A reload keeps the old data on the screen until the new is there, and
 *  also when it fails: what is open on top of a list, such as a password to hand over, must not vanish with it. */
export function useLoad<D>(fn: () => Promise<D>, deps: unknown[] = []): Load<D> {
  const [state, setState] = useState<{ data?: D; error?: unknown }>({})
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    ;(n ? fn() : steady(fn())).then((data) => live && setState({ data }), (error) => live && setState((old) => ({ data: old.data, error })))
    return () => void (live = false)
  }, [...deps, n]) // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload: useCallback(() => setN((x) => x + 1), []) }
}

export const Loading = () => <Late><Center flex="1" py="20" aria-busy><Spinner color="brand.solid" /></Center></Late>

/** A list, what went wrong with it, or the wait for it. */
export function Loaded<D>({ load, children }: { load: Load<D>; children(data: D): ReactNode }) {
  return (
    <>
      {load.error !== undefined && <Box mb="5"><Problem text={errorText(load.error)} retry={load.reload} /></Box>}
      {load.data !== undefined ? children(load.data) : load.error === undefined && <Rows />}
    </>
  )
}

/** Where a list is going to be. */
export const Rows = () => <Late><Stack gap="3" aria-busy>{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} h="14" borderRadius="lg" />)}</Stack></Late>

export function Problem({ text, retry }: { text: string; retry?: () => void }) {
  return (
    <Alert.Root status="error" alignItems="center" borderRadius="lg">
      <Alert.Indicator />
      <Alert.Title flex="1">{text}</Alert.Title>
      {retry && <Button size="sm" variant="outline" colorPalette="red" onClick={retry}>{t('retry')}</Button>}
    </Alert.Root>
  )
}

export function Empty({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <Center flex="1" py="20" px="4">
      <Stack align="center" textAlign="center" gap="2" maxW="420px">
        <Text textStyle="xl" fontWeight="semibold">{title}</Text>
        {text && <Text color="fg.muted">{text}</Text>}
        {children && <Box mt="4">{children}</Box>}
      </Stack>
    </Center>
  )
}

// ---- messages ----

export const toaster = createToaster({ placement: 'bottom-start', pauseOnPageIdle: true })
export const notify = (title: string, type: 'success' | 'error' = 'success') => toaster.create({ title, type })

export const Toasts = () => (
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

// ---- a page: a line with its title, a search and one button, then a table ----

/** Pages that belong together: their titles are tabs. */
export const Siblings = createContext<{ title: string; href: string }[]>([])

export function PageHead({ title, search, children }: { title: string; search?: ReactNode; children?: ReactNode }) {
  const siblings = useContext(Siblings)
  return (
    <Flex align="center" gap="3" wrap={{ base: 'wrap', md: 'nowrap' }} mb="5" borderBottomWidth={siblings.length ? { md: '1px' } : undefined}>
      {siblings.length ? (
        <HStack as="nav" aria-label={t('nav.manage')} gap="6" flex="1" minW="0" alignSelf="stretch">
          {siblings.map((s) => {
            const here = s.title === title
            return (
              <Link
                key={s.title} href={s.href} onClick={follow(() => navigate(s.href))} aria-current={here ? 'page' : undefined} h={{ base: '11', md: '14' }} mb="-1px" textStyle="lg" whiteSpace="nowrap" textDecoration="none"
                fontWeight={here ? 'semibold' : 'normal'} color={here ? 'fg' : 'fg.muted'} borderBottomWidth="2px" borderColor={here ? 'brand.solid' : 'transparent'} _hover={{ color: 'fg' }}
              >
                {here ? <h1>{s.title}</h1> : s.title}
              </Link>
            )
          })}
        </HStack>
      ) : <Text as="h1" textStyle="2xl" fontWeight="semibold" flex="1" minW="0">{title}</Text>}
      {search && <Box order={{ base: 1, md: 0 }} w={{ base: 'full', md: '260px' }}>{search}</Box>}
      {children}
    </Flex>
  )
}

export function Search({ label, value, onChange, inputRef }: { label: string; value: string; onChange(v: string): void; inputRef?: Ref<HTMLInputElement> }) {
  return (
    <InputGroup startElement={<SearchIcon size={16} />}>
      <Input ref={inputRef} type="search" autoComplete="off" placeholder={label} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </InputGroup>
  )
}

/** The rows of a list under the names of their columns. On a phone a row stacks its cells, and the names go. */
/** `action`: the width its rows need for theirs. */
export function Table({ columns, heads, action = '0px', children }: { columns: string; heads: string[]; action?: string; children: ReactNode }) {
  return (
    <Box borderWidth="1px" borderRadius="xl" overflow="hidden" css={{ '--columns': columns, '--action': action }}>
      <Flex hideBelow="md" px="5" h="11" align="center" bg="bg.subtle" color="fg.muted" textStyle="sm" aria-hidden>
        <Grid flex="1" me="var(--action)" templateColumns="var(--columns)" gap="6">{heads.map((h) => <span key={h}>{h}</span>)}</Grid>
        <Box w="22px" />
      </Flex>
      <Box as="ul" m="0" p="0" listStyleType="none" css={{ '& > li': { borderTopWidth: '1px' }, '& > li:first-of-type': { borderTopWidth: { base: '0', md: '1px' } }, '& > li[data-part-name] + li': { borderTopWidth: '0' } }}>{children}</Box>
    </Box>
  )
}

/** The name of the rows below it. */
export const PartName = ({ children }: { children: ReactNode }) => <Box as="li" data-part-name="" px={{ base: '4', md: '5' }} pt="4" pb="1" color="fg.muted" textStyle="sm" fontWeight="medium">{children}</Box>

/** A row of a table: the whole of it opens the details, but for an `action` of its own. The title is its first cell. */
export function Row({ mark, title, note, cells = [], badge, action, onOpen }: { mark?: ReactNode; title: string; note?: ReactNode; cells?: ReactNode[]; badge?: ReactNode; action?: ReactNode; onOpen(): void }) {
  return (
    <Box as="li" position="relative">
      <Flex
        as="button" onClick={onOpen} w="full" textAlign="start" align="center" gap="1" py="3" px={{ base: '4', md: '5' }} cursor="pointer" transition="background 150ms"
        _hover={{ bg: 'bg.subtle' }} _focusVisible={{ outline: '2px solid', outlineColor: 'brand.focusRing', outlineOffset: '-2px' }}
      >
        <Grid flex="1" minW="0" me="var(--action)" templateColumns={{ base: 'minmax(0, 1fr)', md: 'var(--columns)' }} columnGap="6" rowGap="1" alignItems="center" minH="10">
          <HStack gap="3" minW="0">
            {mark}
            <Box minW="0">
              <HStack gap="2" minW="0">
                <Text fontWeight="medium" truncate>{title}</Text>
                {badge}
              </HStack>
              {note && <Text color="fg.muted" textStyle="sm" lineHeight="1.4" truncate>{note}</Text>}
            </Box>
          </HStack>
          {/* On a phone they go in a line under the name, beside the mark of 40 px. */}
          <Flex display={{ base: 'flex', md: 'contents' }} wrap="wrap" columnGap="4" rowGap="1" ps={mark ? '52px' : undefined}>
            {cells.map((c, i) => <Box key={i} minW="0" color="fg.muted" textStyle="sm" truncate>{c}</Box>)}
          </Flex>
        </Grid>
        <Box color="fg.subtle" flexShrink={0}><ChevronRight size={18} /></Box>
      </Flex>
      {/* A button cannot be inside of another: over the room left for it, before the arrow. */}
      {action && <Flex position="absolute" insetY="0" insetEnd={{ base: '44px', md: '48px' }} align="center" pointerEvents="none" css={{ '& > *': { pointerEvents: 'auto' } }}>{action}</Flex>}
    </Box>
  )
}

export const Face = ({ name, off }: { name: string; off?: boolean }) => (
  <Avatar.Root size="md" colorPalette={off ? 'gray' : 'brand'} flexShrink={0} aria-hidden><Avatar.Fallback>{[...name][0]?.toUpperCase()}</Avatar.Fallback></Avatar.Root>
)
export const Tag = ({ children, tone = 'gray' }: { children: ReactNode; tone?: string }) => <Badge colorPalette={tone} variant="subtle" flexShrink={0}>{children}</Badge>

export interface Choice<V> { value: V; label: string }
/** A few choices, one of them taken. */
export function Switcher<V extends string>({ label, value, choices, onChange }: { label: string; value: V; choices: Choice<NoInfer<V>>[]; onChange(v: NoInfer<V>): void }) {
  return (
    <HStack role="group" aria-label={label} gap="1" overflowX="auto" p="1" m="-1" css={{ scrollbarWidth: 'none' }}>
      {choices.map((c) => (
        <Button key={c.value} size="sm" flexShrink={0} colorPalette={c.value === value ? 'brand' : 'gray'} variant={c.value === value ? 'subtle' : 'ghost'} color={c.value === value ? undefined : 'fg.muted'} aria-pressed={c.value === value} onClick={() => onChange(c.value)}>
          {c.label}
        </Button>
      ))}
    </HStack>
  )
}

/** The corners of what is rounded by 16 px and more, where the browser knows them. */
export const ROUND = { cornerShape: 'superellipse(1.25)' }

// ---- the panel at the right, on a phone from below: details and forms ----

export function Panel({ title, onClose, onSubmit, submit, draft, children, footer }: {
  title: ReactNode
  onClose(): void
  /** Makes it a form. An error is shown above the button; closing is up to the caller. */
  onSubmit?(): Promise<unknown>
  submit?: string
  /** What was filled in so far. Once it differs from the start, closing asks first. */
  draft?: unknown
  children: ReactNode
  footer?: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const now = JSON.stringify(draft)
  const [saved, setSaved] = useState(now)
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onSubmit?.()
      setSaved(now)
    } catch (x) {
      setError(x instanceof FormError ? x.message : errorText(x))
    }
    setBusy(false)
  }
  return (
    // A click beside it must not throw away what was typed, nor may Escape take a password that is shown only once.
    <Drawer.Root
      open onOpenChange={(d) => !d.open && (now === saved ? onClose() : setLeaving(true))} size="md" placement={{ mdDown: 'bottom', md: 'end' }}
      closeOnInteractOutside={!onSubmit && !footer} closeOnEscape={!!onSubmit || !footer}
    >
      <Portal>
        <Drawer.Backdrop />
        <Drawer.Positioner>
          <Drawer.Content asChild maxH={{ base: '92dvh', md: '100dvh' }} borderTopRadius={{ base: '2xl', md: '0' }} css={ROUND}>
            <form onSubmit={send}>
              <Drawer.Header px={{ base: '5', md: '6' }} pt={{ base: '5', md: '6' }} pb="2" pe="16"><Drawer.Title textStyle="xl">{title}</Drawer.Title></Drawer.Header>
              <Drawer.Body px={{ base: '5', md: '6' }} pt="4" pb={{ base: '5', md: '6' }}><Stack gap="6">{children}</Stack></Drawer.Body>
              {(onSubmit || footer) && (
                <Drawer.Footer p={{ base: '5', md: '6' }} borderTopWidth="1px" flexDirection="column" alignItems="stretch" gap="3">
                  {error && <Text color="fg.error" role="alert">{error}</Text>}
                  <HStack gap="2">
                    {onSubmit && <Button type="submit" loading={busy} flex="1">{submit ?? t('save')}</Button>}
                    {footer}
                  </HStack>
                </Drawer.Footer>
              )}
              <Drawer.CloseTrigger asChild><CloseButton size="lg" top="4" insetEnd="4" type="button" aria-label={t('close')} /></Drawer.CloseTrigger>
            </form>
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
      <Ask open={leaving} setOpen={setLeaving} title={t('discard')} text={t('discard.desc')} label={t('discard.yes')} cancel={t('discard.no')} danger run={onClose} />
    </Drawer.Root>
  )
}
/** An error whose text is ready to be shown. */
export class FormError extends Error {}

/** Runs what was agreed to: busy meanwhile, and open with the error if it fails. */
function useAgree(run: () => unknown, setOpen: (v: boolean) => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true)
    setError('')
    try {
      await run()
      setOpen(false)
    } catch (x) {
      setError(errorText(x))
    }
    setBusy(false)
  }
  return { busy, go, error: error && <Text color="fg.error" role="alert">{error}</Text> }
}

/** A question over everything, for what reaches far. */
function Ask({ open, setOpen, title, text, label, cancel, run, danger, children }: {
  open: boolean; setOpen(v: boolean): void; title: string; text?: string; label: string; cancel?: string; run(): unknown; danger?: boolean; children?: ReactNode
}) {
  const { busy, go, error } = useAgree(run, setOpen)
  return (
    <Dialog.Root open={open} onOpenChange={(d) => setOpen(d.open)} placement="center" role="alertdialog" size={{ mdDown: 'xs', md: 'sm' }}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner px="4">
          <Dialog.Content>
            <Dialog.Header><Dialog.Title>{title}</Dialog.Title></Dialog.Header>
            <Dialog.Body>
              <Stack gap="4">
                {text && <Text>{text}</Text>}
                {children}
                {error}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="outline" colorPalette="gray" onClick={() => setOpen(false)}>{cancel ?? t('cancel')}</Button>
              <Button colorPalette={danger ? 'red' : 'brand'} loading={busy} onClick={go}>{label}</Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}

interface Confirmed { label: string; text?: string; run(): Promise<unknown>; danger?: boolean }

/** A button that says what will happen, and does it once confirmed. */
export function Confirm({ children, ...c }: Confirmed & { children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant="outline" colorPalette={c.danger ? 'red' : 'gray'} onClick={() => setOpen(true)}>{c.label}</Button>
      <Ask {...c} title={c.label} open={open} setOpen={setOpen}>{children}</Ask>
    </>
  )
}

/** The same for what concerns one person: the question comes up beside the button. */
export function ConfirmHere({ label, text, run, danger }: Confirmed) {
  const [open, setOpen] = useState(false)
  const { busy, go, error } = useAgree(run, setOpen)
  return (
    <Popover.Root open={open} onOpenChange={(d) => setOpen(d.open)} positioning={{ placement: 'top-end' }} lazyMount unmountOnExit>
      <Popover.Trigger asChild><Button type="button" variant="outline" colorPalette={danger ? 'red' : 'gray'}>{label}</Button></Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content role="alertdialog" aria-label={label} maxW="calc(100vw - 32px)">
            <Popover.Arrow />
            <Popover.Body p="4">
              <Stack gap="4">
                <Text>{text}</Text>
                {error}
                <HStack justify="flex-end" gap="2">
                  <Button type="button" size="sm" variant="outline" colorPalette="gray" onClick={() => setOpen(false)}>{t('cancel')}</Button>
                  <Button type="button" size="sm" colorPalette={danger ? 'red' : 'brand'} loading={busy} onClick={go}>{label}</Button>
                </HStack>
              </Stack>
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  )
}

// ---- form fields ----

export function Line({ label, hint, required, children }: { label: string; hint?: string; required?: boolean; children: ReactNode }) {
  return (
    <Field.Root required={required}>
      <Field.Label>{label}</Field.Label>
      {children}
      {hint && <Field.HelperText>{hint}</Field.HelperText>}
    </Field.Root>
  )
}

export function TextLine({ label, hint, value, onChange, required, ...rest }: { label: string; hint?: string; value: string; onChange(v: string): void; required?: boolean; placeholder?: string; type?: string; list?: string; autoComplete?: string }) {
  return (
    <Line label={label} hint={hint} required={required}>
      <Input size="lg" autoComplete="off" spellCheck={false} {...rest} value={value} onChange={(e) => onChange(e.target.value)} />
    </Line>
  )
}

/** A password to sign in or change one's own; `fresh` for a new one. */
export function PasswordInput({ value, onChange, fresh, autoFocus }: { value: string; onChange(v: string): void; fresh?: boolean; autoFocus?: boolean }) {
  const [shown, setShown] = useState(false)
  return (
    <InputGroup
      endElementProps={{ px: '1' }}
      endElement={
        <IconButton type="button" size="sm" variant="ghost" colorPalette="gray" color="fg.muted" aria-pressed={shown} aria-label={t('showPassword')} title={t('showPassword')} onClick={() => setShown(!shown)}>
          {shown ? <EyeOff /> : <Eye />}
        </IconButton>
      }
    >
      <Input size="lg" pe="12" name="password" type={shown ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={fresh ? 'new-password' : 'current-password'} autoFocus={autoFocus} />
    </InputGroup>
  )
}

// Without the letters and digits that look alike.
const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const randomPassword = () => {
  let out = ''
  for (const n of crypto.getRandomValues(new Uint8Array(64))) if (n < 256 - (256 % LETTERS.length) && out.length < 14) out += LETTERS[n % LETTERS.length]
  return out
}

/** A password for someone else: proposed, in the open, and free to change. */
export function NewPassword({ label, hint, value, onChange }: { label?: string; hint?: string; value: string; onChange(v: string): void }) {
  return (
    <Line label={label ?? t('password')} hint={hint ?? t('password.min')} required>
      <InputGroup
        endElementProps={{ px: '1' }}
        endElement={
          <Button type="button" size="sm" variant="ghost" colorPalette="gray" color="fg.muted" onClick={() => onChange(randomPassword())}><RefreshCw />{t('generate')}</Button>
        }
      >
        <Input size="lg" pe="28" fontFamily="mono" autoComplete="off" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />
      </InputGroup>
    </Line>
  )
}

/** An account and its password, to hand over. */
export function HandOver({ text, username, password }: { text: string; username: string; password: string }) {
  const copy = async () => {
    await navigator.clipboard.writeText(`${t('username')}: ${username}\n${t('password')}: ${password}`)
    notify(t('copied'))
  }
  return (
    <Stack gap="4">
      <Text color="fg.muted">{text}</Text>
      <Box bg="bg.subtle" borderRadius="lg" p="5">
        <Facts items={[['username', username], ['password', password]]} mono />
        {/* Browsers offer the clipboard over https only. */}
        {!!navigator.clipboard && <Button type="button" mt="4" variant="outline" bg="bg" onClick={copy}><Copy />{t('copy')}</Button>}
      </Box>
    </Stack>
  )
}

export function Facts({ items, mono }: { items: [Key, ReactNode][]; mono?: boolean }) {
  return (
    <Box as="dl" display="grid" gridTemplateColumns="auto 1fr" columnGap="6" rowGap="2">
      {items.map(([k, v]) => (
        <Box key={k} display="contents">
          <Text as="dt" color="fg.muted">{t(k)}</Text>
          <Text as="dd" wordBreak="break-word" fontFamily={mono ? 'mono' : undefined}>{v}</Text>
        </Box>
      ))}
    </Box>
  )
}

export function Tick({ checked, onChange, children, note, disabled }: { checked: boolean; onChange(v: boolean): void; children: ReactNode; note?: ReactNode; disabled?: boolean }) {
  return (
    <Checkbox.Root checked={checked} disabled={disabled} onCheckedChange={(e) => onChange(!!e.checked)} display="flex" alignItems={note ? 'flex-start' : 'center'} minH={{ base: '11', md: '9' }} py="1">
      <Checkbox.HiddenInput />
      <Checkbox.Control mt={note ? '1' : undefined} />
      <Checkbox.Label fontWeight="normal" lineHeight="1.5" textStyle="md">
        {children}
        {note && <Text color="fg.muted" textStyle="xs">{note}</Text>}
      </Checkbox.Label>
    </Checkbox.Root>
  )
}

/** Username and last sign-in, under the name in a panel. */
export const Account = ({ username, at }: { username: string; at: string | null }) => (
  <HStack color="fg.muted" gap="4" wrap="wrap" mt="-3"><span>{username}</span><span>{at ? t('lastLogin', { at: time(at) }) : t('never')}</span></HStack>
)

export const toggled = <V,>(list: V[], v: V, on: boolean) => (on ? [...list, v] : list.filter((x) => x !== v))
