import {
  Alert, Avatar, Badge, Box, Button, Center, Checkbox, CloseButton, createToaster, Dialog, Drawer, Field, Flex, Grid, HStack, IconButton, Input, InputGroup, Link, Portal, Skeleton, Spinner, Stack, Text, Toast, Toaster,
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
/** Runs fn now and whenever deps change. A reload keeps the old data on the screen until the new is there, and
 *  also when it fails: what is open on top of a list, such as a password to hand over, must not vanish with it. */
export function useLoad<D>(fn: () => Promise<D>, deps: unknown[] = []): Load<D> {
  const [state, setState] = useState<{ data?: D; error?: unknown }>({})
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    fn().then((data) => live && setState({ data }), (error) => live && setState((old) => ({ data: old.data, error })))
    return () => void (live = false)
  }, [...deps, n]) // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload: useCallback(() => setN((x) => x + 1), []) }
}

export const Loading = () => <Center flex="1" py="20"><Spinner color="brand.solid" /></Center>

/** A list, what went wrong with it, or the wait for it. */
export function Loaded<D>({ load, children }: { load: Load<D>; children(data: D): ReactNode }) {
  return (
    <>
      {load.error !== undefined && <Box mb="5"><Problem text={errorText(load.error)} retry={load.reload} /></Box>}
      {load.data !== undefined ? children(load.data) : load.error === undefined && <Stack gap="3" aria-busy>{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} h="14" borderRadius="lg" />)}</Stack>}
    </>
  )
}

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
        <HStack as="nav" aria-label={t('nav.manage')} gap="7" flex="1" minW="0" alignSelf="stretch">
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
export function Table({ columns, heads, children }: { columns: string; heads: string[]; children: ReactNode }) {
  return (
    <Box borderWidth="1px" borderRadius="xl" overflow="hidden" css={{ '--columns': columns }}>
      <Flex hideBelow="md" px="5" h="11" align="center" bg="bg.subtle" color="fg.muted" textStyle="sm" aria-hidden>
        <Grid flex="1" templateColumns="var(--columns)" gap="6">{heads.map((h) => <span key={h}>{h}</span>)}</Grid>
        <Box w="22px" />
      </Flex>
      <Box as="ul" m="0" p="0" listStyleType="none" css={{ '& > li': { borderTopWidth: '1px' }, '& > li:first-of-type': { borderTopWidth: { base: '0', md: '1px' } }, '& > li[data-part-name] + li': { borderTopWidth: '0' } }}>{children}</Box>
    </Box>
  )
}

/** The name of the rows below it. */
export const PartName = ({ children }: { children: ReactNode }) => <Box as="li" data-part-name="" px={{ base: '4', md: '5' }} pt="4" pb="1" color="fg.muted" textStyle="sm" fontWeight="medium">{children}</Box>

/** A row of a table: the whole of it opens the details. The title is its first cell. */
export function Row({ mark, title, note, cells = [], badge, onOpen }: { mark?: ReactNode; title: string; note?: ReactNode; cells?: ReactNode[]; badge?: ReactNode; onOpen(): void }) {
  return (
    <li>
      <Flex
        as="button" onClick={onOpen} w="full" textAlign="start" align="center" gap="1" py="3" px={{ base: '4', md: '5' }} cursor="pointer" transition="background 150ms"
        _hover={{ bg: 'bg.subtle' }} _focusVisible={{ outline: '2px solid', outlineColor: 'brand.focusRing', outlineOffset: '-2px' }}
      >
        <Grid flex="1" minW="0" templateColumns={{ base: 'minmax(0, 1fr)', md: 'var(--columns)' }} columnGap="6" rowGap="1.5" alignItems="center" minH="10">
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
    </li>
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
    <HStack role="group" aria-label={label} gap="1" overflowX="auto" p="0.5" m="-0.5" css={{ scrollbarWidth: 'none' }}>
      {choices.map((c) => (
        <Button key={c.value} size="sm" flexShrink={0} colorPalette={c.value === value ? 'brand' : 'gray'} variant={c.value === value ? 'subtle' : 'ghost'} color={c.value === value ? undefined : 'fg.muted'} aria-pressed={c.value === value} onClick={() => onChange(c.value)}>
          {c.label}
        </Button>
      ))}
    </HStack>
  )
}

// ---- the panel at the right: details and forms ----

export function Panel({ title, onClose, onSubmit, submit, children, footer }: {
  title: ReactNode
  onClose(): void
  /** Makes it a form. An error is shown above the button; closing is up to the caller. */
  onSubmit?(): Promise<unknown>
  submit?: string
  children: ReactNode
  footer?: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onSubmit?.()
    } catch (x) {
      setError(x instanceof FormError ? x.message : errorText(x))
    }
    setBusy(false)
  }
  return (
    // A click beside it must not throw away what was typed, or a password that is shown only once.
    <Drawer.Root open onOpenChange={(d) => !d.open && onClose()} size="md" closeOnInteractOutside={!onSubmit && !footer}>
      <Portal>
        <Drawer.Backdrop />
        <Drawer.Positioner>
          <Drawer.Content asChild>
            <form onSubmit={send}>
              <Drawer.Header px={{ base: '5', md: '8' }} pt="7" pb="2"><Drawer.Title textStyle="xl">{title}</Drawer.Title></Drawer.Header>
              <Drawer.Body px={{ base: '5', md: '8' }} py="5"><Stack gap="6">{children}</Stack></Drawer.Body>
              {(onSubmit || footer) && (
                <Drawer.Footer px={{ base: '5', md: '8' }} py="5" borderTopWidth="1px" flexDirection="column" alignItems="stretch" gap="3">
                  {error && <Text color="fg.error" role="alert">{error}</Text>}
                  <HStack gap="2">
                    {onSubmit && <Button type="submit" loading={busy} flex="1">{submit ?? t('save')}</Button>}
                    {footer}
                  </HStack>
                </Drawer.Footer>
              )}
              <Drawer.CloseTrigger asChild><CloseButton size="lg" top="5" insetEnd="4" type="button" aria-label={t('close')} /></Drawer.CloseTrigger>
            </form>
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>
  )
}
/** An error whose text is ready to be shown. */
export class FormError extends Error {}

/** A button that says what will happen, and does it once confirmed. */
export function Confirm({ label, text, run, danger, children }: { label: string; text?: string; run(): Promise<unknown>; danger?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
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
  return (
    <>
      <Button type="button" variant="outline" colorPalette={danger ? 'red' : 'gray'} onClick={() => setOpen(true)}>{label}</Button>
      <Dialog.Root open={open} onOpenChange={(d) => setOpen(d.open)} placement="center" role="alertdialog" size="sm">
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header><Dialog.Title>{label}</Dialog.Title></Dialog.Header>
              <Dialog.Body>
                <Stack gap="4">
                  {text && <Text>{text}</Text>}
                  {children}
                  {error && <Text color="fg.error" role="alert">{error}</Text>}
                </Stack>
              </Dialog.Body>
              <Dialog.Footer>
                <Button variant="outline" colorPalette="gray" onClick={() => setOpen(false)}>{t('cancel')}</Button>
                <Button colorPalette={danger ? 'red' : 'brand'} loading={busy} onClick={go}>{label}</Button>
              </Dialog.Footer>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </>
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
        {!!navigator.clipboard && <Button type="button" mt="4" variant="outline" bg="white" onClick={copy}><Copy />{t('copy')}</Button>}
      </Box>
    </Stack>
  )
}

export function Facts({ items, mono }: { items: [Key, ReactNode][]; mono?: boolean }) {
  return (
    <Box as="dl" display="grid" gridTemplateColumns="auto 1fr" columnGap="6" rowGap="2.5">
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
    <Checkbox.Root checked={checked} disabled={disabled} onCheckedChange={(e) => onChange(!!e.checked)} display="flex" alignItems="flex-start" py="1.5">
      <Checkbox.HiddenInput />
      <Checkbox.Control mt="0.5" />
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
