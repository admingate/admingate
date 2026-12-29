import { Accordion, Box, Button, Dialog, Flex, HStack, Image, Link, Menu as Dropdown, Portal, Skeleton, Stack, Text, useBreakpointValue } from '@chakra-ui/react'
import { ChevronDown, KeyRound, Languages, LayoutGrid, LogOut, Search as SearchIcon, Settings2, UsersRound } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode, type RefObject } from 'react'
import { AccountPassword } from './account'
import { Admins } from './admins'
import { ApiError, type Me, type MySystem } from './api'
import { Audit } from './audit'
import { Frame, type FrameHandle } from './frame'
import { errorText, otherLanguage, switchLanguage, t, type Key } from './i18n'
import { Login } from './login'
import { colorOf, Mark, tintOf } from './mark'
import { follow, navigate, usePath } from './nav'
import { Roles } from './roles'
import { allowed, contains, leaves, matchPage, parseMenu, safeNext, splitPath, trail, visible, type Entry, type Menu, type Page } from './route'
import { useSession, type Session } from './session'
import { Systems } from './systems'
import { Empty, Face, Loading, notify, PageHead, ROUND, Search, Siblings, steady, Toasts } from './ui'
import { Users } from './users'

export function Shell({ title }: { title: string }) {
  const session = useSession()
  const path = usePath()
  const { me } = session
  const atLogin = splitPath(path)[0].replace(/[?#].*/, '') === 'login'
  useEffect(() => {
    if (me === null && !atLogin) navigate(path === '/' ? '/login' : `/login?next=${encodeURIComponent(path)}`, true)
    if (me && atLogin) {
      const next = safeNext(new URLSearchParams(location.search).get('next'))
      const first = splitPath(next)[0]
      // The page may be one the previous person had open.
      navigate(isTop(me, first) || me.systems.some((s) => s.code === first) ? next : '/', true)
    }
  }, [me, atLogin, path])
  useEffect(() => void (!me && (document.title = title)), [me, title])

  let body: ReactNode
  if (me === null) body = <Login title={title} onLogin={session.login} />
  else if (!me) body = session.offline ? <Empty title={t('offline')} text={t('offline.desc')} /> : <Loading />
  else if (atLogin) body = <Loading />
  else body = <Inside me={me} session={session} title={title} path={path} />
  return (
    <>
      {body}
      <Toasts />
    </>
  )
}

// ---- the top bar ----

const BAR = 60

function Bar({ start, children, end, tint }: { start: ReactNode; children?: ReactNode; end: ReactNode; tint?: string }) {
  return (
    // Above the sheet that lies under an open menu: one click goes from one menu to the next.
    <Box as="header" position="relative" zIndex="950" borderBottomWidth="1px" flexShrink={0} bg="bg" style={{ background: tint }}>
      <Flex minH={`${BAR}px`} align="center" px={{ base: '2', md: '6' }} gap={{ base: '1', md: '4' }} wrap={{ base: 'wrap', md: 'nowrap' }}>
        <Flex order={1} align="center" minW="0" flexShrink={{ md: 0 }} h={`${BAR}px`}>{start}</Flex>
        {/* On a phone the pages get a line of their own. */}
        <Flex order={{ base: 3, md: 2 }} as="nav" aria-label={t('nav.pages')} flex={{ base: '1 0 100%', md: '1' }} minW="0" alignSelf="stretch" overflowX="auto" css={{ scrollbarWidth: 'none' }}>{children}</Flex>
        <HStack order={{ base: 2, md: 3 }} gap="1" ms="auto" flexShrink={0} h={`${BAR}px`}>{end}</HStack>
      </Flex>
    </Box>
  )
}

const tabStyle = (active: boolean) =>
  ({
    display: 'flex', alignItems: 'center', gap: '1', px: { base: '3', md: '4' }, minH: { base: '11', md: `${BAR}px` }, whiteSpace: 'nowrap', textDecoration: 'none', outlineOffset: '-3px', cursor: 'pointer',
    color: active ? 'fg' : 'fg.muted', fontWeight: active ? 'semibold' : 'normal', borderBlockWidth: '2px', borderColor: 'transparent', _hover: { color: 'fg' },
  }) as const

function TabLink({ href, active, color, go, children }: { href: string; active: boolean; color?: string; go?: () => void; children: ReactNode }) {
  return (
    <Link href={href} onClick={follow(go ?? (() => navigate(href)))} aria-current={active ? 'page' : undefined} {...tabStyle(active)} style={active ? { borderBottomColor: color ?? 'var(--chakra-colors-brand-500)' } : undefined}>
      {children}
    </Link>
  )
}

function AccountMenu({ me, session }: { me: Me; session: Session }) {
  const [password, setPassword] = useState(false)
  return (
    <>
      <Dropdown.Root positioning={{ placement: 'bottom-end' }}>
        <Dropdown.Trigger asChild>
          <Button variant="ghost" colorPalette="gray" px="1" borderRadius="full" aria-label={t('nav.account')}><Face name={me.name} /></Button>
        </Dropdown.Trigger>
        <Portal>
          <Dropdown.Positioner>
            <Dropdown.Content minW="220px" p="2">
              <Box px="3" py="2">
                <Text fontWeight="semibold">{me.name}</Text>
                <Text textStyle="sm" color="fg.muted" wordBreak="break-all">{me.username}</Text>
              </Box>
              <Dropdown.Separator />
              <Dropdown.Item value="password" px="3" py="3" onSelect={() => setPassword(true)}><KeyRound size={17} />{t('account.password')}</Dropdown.Item>
              <Dropdown.Item value="language" px="3" py="3" onSelect={switchLanguage}><Languages size={17} />{otherLanguage}</Dropdown.Item>
              <Dropdown.Item value="logout" px="3" py="3" onSelect={() => void session.logout().catch((e) => notify(errorText(e), 'error'))}><LogOut size={17} />{t('account.logout')}</Dropdown.Item>
            </Dropdown.Content>
          </Dropdown.Positioner>
        </Portal>
      </Dropdown.Root>
      {password && <AccountPassword onClose={() => setPassword(false)} />}
    </>
  )
}

const Content = ({ children }: { children: ReactNode }) => (
  <Box as="main" flex="1" overflowY="auto" px={{ base: '4', md: '8' }} py={{ base: '5', md: '8' }}>
    <Box maxW="1200px" mx="auto">{children}</Box>
  </Box>
)
const Screen = ({ children }: { children: ReactNode }) => <Flex direction="column" h="100dvh">{children}</Flex>

// ---- for the top level: systems, admins, activity ----

type Section = ComponentType<{ code?: string; me?: Me; refresh?: () => void }>
const TOP: Record<'systems' | 'admins' | 'audit', Section> = { systems: Systems, admins: Admins, audit: Audit }

const isTop = (me: Me, section: string): section is keyof typeof TOP => me.top && Object.hasOwn(TOP, section)

// ---- for everyone: their systems and the pages in them ----

interface Loaded { menu?: Menu; error?: unknown }
/** The folder of the shell's own pages about a system: the panel shows it as one line. */
type ManageFolder = Entry & { manage: true }
const isManage = (e: Entry): e is ManageFolder => 'manage' in e

async function loadMenu(code: string): Promise<Menu> {
  const r = await fetch(`/app/${code}/admin.json`, { cache: 'no-cache' })
  const v = await r.json()
  if (r.status === 502 && v.error === 'unreachable') throw new ApiError(502, 'unreachable', v.message)
  return parseMenu(v)
}

/** The menus of all systems, read once at the start: the panel shows them all. */
function useMenus(systems: MySystem[]) {
  const [menus, setMenus] = useState<Record<string, Loaded>>({})
  // A menu once read stays if it cannot be read again: a page may be open in its frame.
  const load = useCallback((code: string) => {
    steady(loadMenu(code)).then(
      (menu) => setMenus((x) => ({ ...x, [code]: { menu } })),
      (error) => {
        console.warn(`AdminGate: no menu for ${code}:`, error)
        setMenus((x) => (x[code]?.menu ? x : { ...x, [code]: { error } }))
      },
    )
  }, [])
  const codes = systems.map((s) => s.code).join()
  useEffect(() => codes.split(',').filter(Boolean).forEach(load), [codes, load])
  return { menus, reload: load }
}

/** What someone sees of a system: the pages they may open, and for its admins the shell's own pages about it. */
function entriesOf(sys: MySystem, menu?: Menu): Entry[] {
  const own = visible(sys, menu?.pages ?? [])
  if (!sys.admin) return own
  return [...own, { title: t('nav.manage'), manage: true, children: MANAGE_TABS.map(([path, key]) => ({ path, title: t(key) })) } as ManageFolder]
}

/** The entries that fit a search: a folder whose name fits keeps all it holds. */
function sift(entries: Entry[], query: string): Entry[] {
  return entries.flatMap((e) => {
    if (contains(query, e.title)) return [e]
    if (!e.children) return []
    const children = sift(e.children, query)
    return children.length ? [{ ...e, children }] : []
  })
}

/** What a system shows, in blocks: a folder is one, pages in a row outside of folders are one without a title. */
function blocksOf(entries: Entry[]): { title?: string; entries: Entry[] }[] {
  const blocks: { title?: string; entries: Entry[] }[] = []
  for (const e of entries) {
    const last = blocks.at(-1)
    if (e.children && !isManage(e)) blocks.push({ title: e.title, entries: e.children })
    else if (last && last.title === undefined) last.entries.push(e)
    else blocks.push({ entries: [e] })
  }
  return blocks
}

interface ListProps { menus: Record<string, Loaded>; here?: string; current?: Page; found?: Page; onOpen(sys: MySystem, p?: Page): void }

/** The pages of a system side by side in as many columns as fit, a folder a block; on a phone the folders open one at a time. */
function SystemPages({ sys, entries, flat, menus, here, current, found, onOpen }: ListProps & { sys: MySystem; entries: Entry[]; flat: boolean }) {
  const loaded = menus[sys.code]
  if (!loaded) return <Stack gap="3" w="200px" py="2"><Skeleton h="4" /><Skeleton h="4" /><Skeleton h="4" /></Stack>
  const blocks = blocksOf(flat ? entries.filter((e) => !isManage(e)) : entries)
  const rows = (list: Entry[]): ReactNode =>
    list.map((e, i) => {
      if (isManage(e))
        return <PageLink key={i} sys={sys} page={{ path: '_users', title: t('nav.manageUsers') }} on={sys.code === here && !!current?.path.startsWith('_')} found={!!found && leaves(e.children!).includes(found)} onOpen={onOpen} muted />
      if (!e.children) return <PageLink key={i} sys={sys} page={e as Page} on={sys.code === here && e === current} found={e === found} onOpen={onOpen} />
      return (
        <Box key={i} role="group" aria-label={e.title} pt="2">
          <Text px="2" textStyle="xs" color="fg.muted" truncate>{e.title}</Text>
          {rows(e.children)}
        </Box>
      )
    })
  const failed = loaded.error !== undefined && <Text px="2" py="1" color="fg.muted" textStyle="sm">{t(loaded.error instanceof ApiError ? 'err.unreachable' : 'nav.noMenu')}</Text>
  if (flat)
    return (
      <>
        {failed}
        <Box css={{ columnWidth: '190px', columnGap: '16px' }}>{blocks.map((b, i) => (
          <Box key={i} role={b.title ? 'group' : undefined} aria-label={b.title} pb="5" css={{ breakInside: b.title || b.entries.length <= 12 ? 'avoid' : undefined }}>
            {b.title && <Text px="2" lineHeight="32px" fontWeight="semibold" truncate title={b.title}>{b.title}</Text>}
            {rows(b.entries)}
          </Box>
        ))}</Box>
        {/* Not in the columns: alone it would take one. */}
        <Box w="fit-content" pb="2">{rows(entries.filter(isManage))}</Box>
      </>
    )
  const open = sys.code === here ? blocks.findIndex((b) => b.title && leaves(b.entries).includes(current!)) : -1
  return (
    <>
      {failed}
      <Accordion.Root key={sys.code} collapsible defaultValue={open < 0 ? [] : [String(open)]} variant="plain">
        {blocks.map((b, i) => b.title ? (
          <Accordion.Item key={i} value={String(i)}>
            <Accordion.ItemTrigger px="2" minH="11" py="0" fontWeight="semibold" cursor="pointer"><Text flex="1" truncate>{b.title}</Text><Accordion.ItemIndicator /></Accordion.ItemTrigger>
            <Accordion.ItemContent><Accordion.ItemBody pt="0" pb="2" ps="3">{rows(b.entries)}</Accordion.ItemBody></Accordion.ItemContent>
          </Accordion.Item>
        ) : <Box key={i}>{rows(b.entries)}</Box>)}
      </Accordion.Root>
    </>
  )
}

/** The systems on the left, the pages of the picked one next to them; a search shows what fits in all of them. */
function RouteList({ systems, query, pick, setPick, ...list }: ListProps & { systems: MySystem[]; query: string; pick?: string; setPick(code: string): void }) {
  const wide = useBreakpointValue({ base: false, md: true }, { ssr: false }) ?? true
  if (query.trim()) {
    const shown = systems.flatMap((sys) => {
      const all = entriesOf(sys, list.menus[sys.code]?.menu)
      const entries = contains(query, sys.name, sys.code) ? all : sift(all, query)
      return entries.length ? [{ sys, entries }] : []
    })
    if (!shown.length) return <Text color="fg.muted">{t('noMatch')}</Text>
    return shown.map(({ sys, entries }) => (
      <Box key={sys.code} as="section" aria-label={sys.name}>
        {systems.length > 1 && <HStack gap="2" px="2" pb="2" fontWeight="semibold"><Mark {...sys} size={24} /><Text truncate>{sys.name}</Text></HStack>}
        <SystemPages {...list} sys={sys} entries={entries} flat />
      </Box>
    ))
  }
  const sys = systems.find((s) => s.code === pick) ?? systems.find((s) => s.code === list.here) ?? systems[0]!
  const pages = <SystemPages {...list} sys={sys} entries={entriesOf(sys, list.menus[sys.code]?.menu)} flat={wide} />
  if (systems.length === 1) return pages
  return (
    <Flex direction={{ base: 'column', md: 'row' }} gap={{ base: '3', md: '6' }}>
      <Flex direction={{ base: 'row', md: 'column' }} gap="1" flexShrink={0} w={{ md: '200px' }} wrap={{ base: 'wrap', md: 'nowrap' }} role="group" aria-label={t('systems')}>
        {systems.map((s) => (
          <Button
            key={s.code} variant="ghost" colorPalette="gray" justifyContent="flex-start" flexShrink={0} h={{ base: '11', md: '10' }} px="2" gap="2" fontWeight={s === sys ? 'semibold' : 'normal'}
            aria-pressed={s === sys} onClick={() => setPick(s.code)} style={s === sys ? { background: tintOf(s.color), color: colorOf(s.color) } : undefined}
          >
            <Mark {...s} size={24} />
            <Text truncate title={s.name}>{s.name}</Text>
          </Button>
        ))}
      </Flex>
      <Box flex="1" minW="0" borderInlineStartWidth={{ md: '1px' }} ps={{ md: '6' }}>{pages}</Box>
    </Flex>
  )
}

function PageLink({ sys, page, on, found, onOpen, muted }: { sys: MySystem; page: Page; on: boolean; found: boolean; onOpen(sys: MySystem, p?: Page): void; muted?: boolean }) {
  return (
    <Link
      href={`/${sys.code}/${page.path}`} onClick={follow(() => onOpen(sys, page))} aria-current={on ? 'page' : undefined} display="flex" gap="2" h={{ base: '11', md: '8' }} px="2" borderRadius="md"
      color={on ? undefined : muted ? 'fg.muted' : 'fg'} textDecoration="none" textStyle="sm" fontWeight={on ? 'semibold' : 'normal'} bg={found ? 'bg.muted' : undefined} _hover={{ bg: 'bg.muted' }}
      style={on ? { background: tintOf(sys.color), color: colorOf(sys.color) } : undefined}
    >
      {muted && <UsersRound size={14} aria-hidden />}
      <Text truncate title={page.title}>{page.title}</Text>
    </Link>
  )
}

/** The routes with a search over them; Enter opens the first page that fits. */
function useRoutes(systems: MySystem[], menus: Record<string, Loaded>, onOpen: (sys: MySystem, p?: Page) => void, here?: string, current?: Page) {
  const [query, setQuery] = useState('')
  const [pick, setPick] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  let found: { sys: MySystem; page: Page } | undefined
  if (query.trim())
    for (const sys of systems) {
      const all = entriesOf(sys, menus[sys.code]?.menu)
      const page = leaves(contains(query, sys.name, sys.code) ? all : sift(all, query))[0]
      if (page) {
        found = { sys, page }
        break
      }
    }
  return {
    input,
    clear: () => {
      setQuery('')
      setPick(undefined)
    },
    search: (
      <form onSubmit={(e) => { e.preventDefault(); if (found) onOpen(found.sys, found.page) }}>
        <Search label={t('nav.searchPages')} value={query} onChange={setQuery} inputRef={input} />
      </form>
    ),
    list: <RouteList systems={systems} menus={menus} here={here} current={current} query={query} found={found?.page} pick={pick} setPick={setPick} onOpen={onOpen} />,
  }
}

const isMac = typeof navigator !== 'undefined' && /Mac|iP/.test(navigator.platform)

/** The button that opens every system and page, the panel itself, and Ctrl/⌘ K for it. */
function RoutePanel({ systems, menus, here, current, open, setOpen, onOpen, manage }: {
  systems: MySystem[]; menus: Record<string, Loaded>; here?: string; current?: Page; open: boolean; setOpen(v: boolean): void; onOpen(sys: MySystem, p?: Page): void; manage: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  const { input, search, list, clear } = useRoutes(systems, menus, (sys, p) => {
    setOpen(false)
    onOpen(sys, p)
  }, here, current)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(true)
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [setOpen])
  return (
    <Dialog.Root
      open={open} onOpenChange={(d) => setOpen(d.open)} onExitComplete={clear} size="full" scrollBehavior="inside"
      initialFocusEl={() => (matchMedia('(pointer: coarse)').matches ? panel.current : input.current)} // no keyboard over the list on a phone
    >
      <Dialog.Trigger asChild>
        <Button variant="ghost" colorPalette="gray" px="3" gap="2" borderRadius="lg" fontWeight="semibold" _hover={{ bg: 'blackAlpha.100' }} _expanded={{ bg: 'blackAlpha.100' }} aria-label={t('nav.all')}>
          <LayoutGrid size={18} />
          <Text hideBelow="sm">{t('nav.all')}</Text>
          <ChevronDown size={15} style={{ transition: 'transform 250ms ease-in-out', transform: open ? 'rotate(180deg)' : undefined }} />
        </Button>
      </Dialog.Trigger>
      <Portal>
        <Dialog.Backdrop top={`${BAR}px`} bg="blackAlpha.400" />
        <Dialog.Positioner top={`${BAR}px`} h={`calc(100dvh - ${BAR}px)`}>
          <Dialog.Content ref={panel} aria-label={t('nav.all')} minH="0" maxH="full" borderRadius="0" borderBottomRadius="2xl" boxShadow="lg" outline="none" css={ROUND} _open={{ animationName: 'slide-from-top, fade-in' }} _closed={{ animationName: 'fade-out' }}>
            <Dialog.Body px={{ base: '4', md: '6' }} py="4" overscrollBehavior="contain">
              <Flex gap="2" mb="4" justify="space-between">
                <Box flex={{ base: '1', md: '0 1 320px' }} minW="0">{search}</Box>
                {manage && here && <Button variant="outline" colorPalette="gray" h={{ base: '11', md: '10' }} onClick={() => { setOpen(false); navigate('/systems') }}><Settings2 size={16} />{t('nav.manageSystems')}</Button>}
              </Flex>
              {list}
            </Dialog.Body>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}

/** Where one is: the system, the folders, the page. */
function Trail({ sys, steps }: { sys: MySystem; steps: string[] }) {
  return (
    <HStack as="nav" aria-label={t('nav.where')} gap="2" minW="0" h="full" textStyle="sm" color="fg.muted">
      <Link href={`/${sys.code}`} onClick={follow(() => navigate(`/${sys.code}`))} display="flex" alignItems="center" h="full" minH={{ base: '11', md: 'auto' }} gap="2" minW="0" flexShrink={0} color="fg" fontWeight="semibold" textDecoration="none" _hover={{ textDecoration: 'underline' }}>
        <Mark {...sys} size={22} />
        <Text truncate maxW="200px">{sys.name}</Text>
      </Link>
      {steps.map((s, i) => (
        <HStack key={i} gap="2" minW="0" flexShrink={i === steps.length - 1 ? 1 : 2}>
          <Text aria-hidden color="fg.subtle">/</Text>
          <Text truncate color={i === steps.length - 1 ? 'fg' : undefined} fontWeight={i === steps.length - 1 ? 'medium' : undefined} aria-current={i === steps.length - 1 ? 'page' : undefined}>{s}</Text>
        </HStack>
      ))}
    </HStack>
  )
}

function SearchButton({ onClick }: { onClick(): void }) {
  return (
    <Button variant="outline" colorPalette="gray" size="sm" px={{ base: '2', md: '3' }} gap="2" borderRadius="lg" color="fg.muted" bg="whiteAlpha.700" fontWeight="normal" onClick={onClick} aria-label={t('nav.searchPages')}>
      <SearchIcon size={16} />
      <Text hideBelow="md" me="4">{t('nav.searchPages')}</Text>
      <Text as="kbd" hideBelow="md" textStyle="xs" color="fg.subtle" fontFamily="inherit">{isMac ? '⌘K' : 'Ctrl K'}</Text>
    </Button>
  )
}

/** Where someone with several systems starts. */
function Home({ systems, menus, onOpen }: { systems: MySystem[]; menus: Record<string, Loaded>; onOpen(sys: MySystem, p?: Page): void }) {
  const { search, list } = useRoutes(systems, menus, onOpen)
  return (
    <>
      <PageHead title={t('nav.all')} search={search} />
      <Box mt="6">{list}</Box>
    </>
  )
}

function Inside({ me, session, title, path }: { me: Me; session: Session; title: string; path: string }) {
  const code = splitPath(path)[0].replace(/[?#].*/, '')
  const sys = me.systems.find((s) => s.code === code)
  const section = isTop(me, code) ? code : undefined
  const Section = section && TOP[section]
  // Where the logo leads: whoever manages the systems starts there, someone with a single one in it.
  const home = me.top ? '/systems' : me.systems.length === 1 ? `/${me.systems[0]!.code}` : undefined
  const { menus, reload } = useMenus(me.systems)
  const [panel, setPanel] = useState(false)
  // A system may have been updated, or be back, since the menus were read.
  const showPanel = useCallback((v: boolean) => {
    setPanel(v)
    if (v) me.systems.forEach((s) => reload(s.code))
  }, [me.systems, reload])
  const frame = useRef<FrameHandle>(null)
  useEffect(() => {
    if (!code && home) navigate(home, true)
    if (!sys) document.title = section ? `${t(section)} - ${title}` : title
  }, [code, home, section, sys, title])

  // A page of the system one is in moves the frame; anything else is a new address.
  const open = (to: MySystem, p?: Page) => {
    const href = p ? `/${to.code}/${p.path}` : `/${to.code}`
    if (p && to.code === sys?.code && !p.path.startsWith('_') && frame.current) frame.current.open(href, menus[to.code]?.menu?.reload)
    else navigate(href)
  }

  const rest = splitPath(path)[1]
  const loaded = sys && menus[sys.code]
  const entries = sys ? entriesOf(sys, loaded?.menu) : []
  const current = sys ? matchPage(leaves(entries), rest) ?? matchPage(leaves(loaded?.menu?.pages ?? []), rest) : undefined
  const steps = sys && current ? trail(entries, current) : []

  let body: ReactNode
  if (sys) body = <InSystem key={sys.code} sys={sys} me={me} session={session} title={title} rest={rest} loaded={loaded} page={current} label={steps.at(-1)} frame={frame} retry={() => reload(sys.code)} />
  else if (Section) body = <Content key={section}><Section me={me} refresh={session.refresh} /></Content>
  else if (code) body = <Content><Empty title={t('notFound')} text={t('notFound.desc')}><Button onClick={() => navigate('/')}>{t('nav.all')}</Button></Empty></Content>
  else if (home) body = <Loading />
  else if (!me.systems.length) body = <Content><Empty title={t('noSystem')} text={t('noSystem.desc')} /></Content>
  else body = <Content><Home systems={me.systems} menus={menus} onOpen={open} /></Content>

  return (
    <Screen>
      <Bar
        tint={sys && tintOf(sys.color)}
        start={
          <HStack gap="1">
            <Link href="/" onClick={follow(() => navigate('/'))} color="fg" textDecoration="none" px="2" gap="2" minH="11" aria-label={title}>
              <Image src="/logo.svg" alt="" boxSize="7" />
              {section && <Text hideBelow="lg" fontWeight="semibold" textStyle="lg" truncate>{title}</Text>}
            </Link>
            {!!me.systems.length && <RoutePanel systems={me.systems} menus={menus} here={sys?.code} current={current} open={panel} setOpen={showPanel} onOpen={open} manage={me.top} />}
            {(sys || section) && <Box hideBelow="md" ms="2" h="5" borderInlineEndWidth="1px" borderColor="blackAlpha.300" />}
          </HStack>
        }
        end={
          <>
            {sys && <SearchButton onClick={() => showPanel(true)} />}
            <AccountMenu me={me} session={session} />
          </>
        }
      >
        {section && (Object.keys(TOP) as (keyof typeof TOP)[]).map((k) => <TabLink key={k} href={`/${k}`} active={k === section}>{t(k)}</TabLink>)}
        {sys && <Flex align="center" px={{ base: '2', md: '0' }} minW="0" minH={{ base: '11', md: 'auto' }}><Trail sys={sys} steps={steps} /></Flex>}
      </Bar>
      {body}
    </Screen>
  )
}

/** The shell's own pages about a system, for its admins. */
const MANAGE: Record<'_users' | '_roles' | '_audit', Section> = { _users: Users, _roles: Roles, _audit: Audit }
const MANAGE_TABS: [keyof typeof MANAGE, Key][] = [['_users', 'users'], ['_roles', 'roles'], ['_audit', 'audit']]

function InSystem({ sys, me, session, title, rest, loaded, page, label, frame, retry }: {
  sys: MySystem; me: Me; session: Session; title: string; rest: string; loaded?: Loaded; page?: Page; label?: string; frame: RefObject<FrameHandle | null>; retry(): void
}) {
  const manage = sys.admin ? (rest.replace(/[?#].*/, '') as keyof typeof MANAGE) : undefined
  const Manage = manage && Object.hasOwn(MANAGE, manage) ? MANAGE[manage] : undefined
  const menu = loaded?.menu
  const first = leaves(visible(sys, menu?.pages ?? []))[0]
  const bare = !rest
  // A page with the path '' is the root of the frontend: nothing to choose then, if it is open to them.
  const choose = bare && !!first && !(page && allowed(sys, page))

  useEffect(() => {
    if (choose) navigate(`/${sys.code}/${first!.path}`, true)
  }, [choose, first, sys.code])
  useEffect(() => void (document.title = [label, sys.name, title].filter(Boolean).join(' - ')), [label, sys.name, title])

  if (Manage) return <Siblings.Provider value={MANAGE_TABS.map(([k, title]) => ({ title: t(title), href: `/${sys.code}/${k}` }))}><Content key={manage}><Manage code={sys.code} me={me} /></Content></Siblings.Provider>
  if (loaded?.error instanceof ApiError) return <Empty title={t('err.unreachable')} text={t('unreachable.desc')}><Button onClick={retry}>{t('retry')}</Button></Empty>
  if (!loaded || choose) return <Loading />
  if (page && !allowed(sys, page)) return <Empty title={t('denied')} text={t('denied.desc')} />
  if (bare && menu?.pages.length && !first) return <Empty title={t('noPages')} text={t('noPages.desc')} />
  return <Frame ref={frame} code={sys.code} title={sys.name} inert={session.unsure} />
}
