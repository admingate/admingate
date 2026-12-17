import {
  Alert, Avatar, Badge, Box, Button, Center, Checkbox, CloseButton, createToaster, Dialog, Drawer, Field, Flex, HStack, IconButton, Input, InputGroup, Link, Portal, Spinner, Stack, Text, Toast, Toaster,
} from '@chakra-ui/react'
import { ChevronRight, Copy, Eye, EyeOff, RefreshCw, Search as SearchIcon } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react'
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
      {load.data !== undefined ? children(load.data) : load.error === undefined && <Loading />}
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

// ---- a page: a title, one button, one list ----

/** Pages that belong together: their titles stand in one line, and the others are links. */
export const Siblings = createContext<{ title: string; href: string }[]>([])

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  const siblings = useContext(Siblings)
  return (
    <Flex align="center" justify="space-between" gap="4" wrap="wrap" mb={{ base: '5', md: '7' }} minH="11">
      <HStack gap={{ base: '5', md: '7' }} textStyle={{ base: '2xl', md: '3xl' }} fontWeight="semibold" letterSpacing="-0.01em">
        {(siblings.length ? siblings : [{ title, href: '' }]).map((s) =>
          s.title === title ? <h1 key={s.title}>{title}</h1> : <Link key={s.title} href={s.href} onClick={follow(() => navigate(s.href))} color="gray.500" textDecoration="none" _hover={{ color: 'fg' }}>{s.title}</Link>,
        )}
      </HStack>
      {children}
    </Flex>
  )
}

export function Search({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  return (
    <InputGroup startElement={<SearchIcon size={17} />} w={{ base: 'full', sm: '300px' }}>
      <Input type="search" size="lg" autoComplete="off" placeholder={label} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </InputGroup>
  )
}

/** A row of a list: the whole of it opens the details. */
export function Row({ mark, title, note, side, badge, onOpen }: { mark?: ReactNode; title: string; note?: ReactNode; side?: ReactNode; badge?: ReactNode; onOpen(): void }) {
  return (
    <Box as="li" listStyleType="none" borderTopWidth="1px" _last={{ borderBottomWidth: '1px' }}>
      <Flex
        as="button" onClick={onOpen} w="full" textAlign="start" align="center" gap="4" py="4" px={{ base: '1', md: '3' }} cursor="pointer"
        _hover={{ bg: 'bg.subtle' }} _focusVisible={{ outline: '2px solid', outlineColor: 'brand.focusRing', outlineOffset: '-2px', borderRadius: 'md' }}
      >
        {mark}
        <Box flex="1" minW="0">
          <HStack gap="2" minW="0">
            <Text fontWeight="semibold" truncate>{title}</Text>
            {badge}
          </HStack>
          {note && <Text color="fg.muted" textStyle="sm" truncate>{note}</Text>}
          {side && <Box color="fg.muted" textStyle="sm" mt="1.5" hideFrom="md">{side}</Box>}
        </Box>
        {side && <Box color="fg.muted" w="44%" textStyle="sm" hideBelow="md">{side}</Box>}
        <Box color="fg.subtle" flexShrink={0}><ChevronRight size={18} /></Box>
      </Flex>
    </Box>
  )
}
export const Rows = ({ children }: { children: ReactNode }) => <Box as="ul" m="0" p="0">{children}</Box>

export const Face = ({ name, off }: { name: string; off?: boolean }) => (
  <Avatar.Root size="md" colorPalette={off ? 'gray' : 'brand'} flexShrink={0} aria-hidden><Avatar.Fallback>{[...name][0]?.toUpperCase()}</Avatar.Fallback></Avatar.Root>
)
export const Tag = ({ children, tone = 'gray' }: { children: ReactNode; tone?: string }) => <Badge colorPalette={tone} variant="subtle" flexShrink={0}>{children}</Badge>

export interface Choice<V> { value: V; label: string }
/** A few choices, one of them taken. */
export function Switcher<V extends string>({ label, value, choices, onChange }: { label: string; value: V; choices: Choice<NoInfer<V>>[]; onChange(v: NoInfer<V>): void }) {
  return (
    <HStack role="group" aria-label={label} gap="1" wrap="wrap">
      {choices.map((c) => (
        <Button key={c.value} variant={c.value === value ? 'subtle' : 'ghost'} color={c.value === value ? undefined : 'fg.muted'} aria-pressed={c.value === value} onClick={() => onChange(c.value)}>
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
              <Drawer.Header px={{ base: '5', md: '8' }} pt="7" pb="2"><Drawer.Title textStyle="2xl">{title}</Drawer.Title></Drawer.Header>
              <Drawer.Body px={{ base: '5', md: '8' }} py="5"><Stack gap="6">{children}</Stack></Drawer.Body>
              {(onSubmit || footer) && (
                <Drawer.Footer px={{ base: '5', md: '8' }} py="5" borderTopWidth="1px" flexDirection="column" alignItems="stretch" gap="3">
                  {error && <Text color="fg.error" role="alert">{error}</Text>}
                  <HStack gap="2">
                    {onSubmit && <Button type="submit" size="lg" loading={busy} flex="1">{submit ?? t('save')}</Button>}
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
