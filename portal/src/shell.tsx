import { Box, Button, Dialog, Flex, HStack, Image, Link, Menu as Dropdown, Portal, Text } from '@chakra-ui/react'
import { Check, ChevronDown, KeyRound, Languages, LogOut, UsersRound } from 'lucide-react'
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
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
import { allowed, byProject, contains, leaves, matchPage, parseMenu, safeNext, splitPath, visible, type Entry, type Menu, type Page } from './route'
import { useSession, type Session } from './session'
import { Systems } from './systems'
import { Empty, Face, Loading, notify, PageHead, Search, Siblings, Toasts, useLoad } from './ui'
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
      navigate((me.top ? Object.hasOwn(TOP, first) : me.systems.some((s) => s.code === first)) ? next : '/', true)
    }
  }, [me, atLogin, path])
  useEffect(() => void (!me && (document.title = title)), [me, title])

  let body: ReactNode
  if (me === null) body = <Login title={title} onLogin={session.login} />
  else if (!me) body = session.offline ? <Empty title={t('offline')} text={t('offline.desc')} /> : <Loading />
  else if (atLogin) body = <Loading />
  else if (me.top) body = <Top me={me} session={session} title={title} path={path} />
  else body = <Member me={me} session={session} title={title} path={path} />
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
    <Box as="header" position="relative" zIndex="950" borderBottomWidth="1px" flexShrink={0} bg="white" style={{ background: tint }}>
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
    display: 'flex', alignItems: 'center', gap: '1', px: { base: '3', md: '3.5' }, minH: { base: '11', md: `${BAR}px` }, whiteSpace: 'nowrap', textDecoration: 'none', outlineOffset: '-3px', cursor: 'pointer',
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
              <Dropdown.Item value="password" px="3" py="2.5" onSelect={() => setPassword(true)}><KeyRound size={17} />{t('account.password')}</Dropdown.Item>
              <Dropdown.Item value="language" px="3" py="2.5" onSelect={switchLanguage}><Languages size={17} />{otherLanguage}</Dropdown.Item>
              <Dropdown.Item value="logout" px="3" py="2.5" onSelect={() => void session.logout().catch((e) => notify(errorText(e), 'error'))}><LogOut size={17} />{t('account.logout')}</Dropdown.Item>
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

const Brand = ({ title }: { title: string }) => (
  <Link href="/" onClick={follow(() => navigate('/'))} color="fg" textDecoration="none" px="2" gap="2.5">
    <Image src="/logo.svg" alt="" boxSize="7" />
    <Text fontWeight="semibold" textStyle="lg" truncate>{title}</Text>
  </Link>
)

// ---- for the top level: systems, admins, activity ----

type Section = ComponentType<{ code?: string; me?: Me }>
const TOP: Record<'systems' | 'admins' | 'audit', Section> = { systems: Systems, admins: Admins, audit: Audit }

function Top({ me, session, title, path }: { me: Me; session: Session; title: string; path: string }) {
  const section = splitPath(path)[0].replace(/[?#].*/, '') as keyof typeof TOP
  const Section = Object.hasOwn(TOP, section) ? TOP[section] : undefined
  useEffect(() => {
    if (!Section) navigate('/systems', true)
    else document.title = `${t(section as Key)} - ${title}`
  }, [Section, section, title])
  return (
    <Screen>
      <Bar start={<Brand title={title} />} end={<AccountMenu me={me} session={session} />}>
        {(Object.keys(TOP) as (keyof typeof TOP)[]).map((k) => <TabLink key={k} href={`/${k}`} active={k === section}>{t(k)}</TabLink>)}
      </Bar>
      {Section && <Content key={section}><Section me={me} /></Content>}
    </Screen>
  )
}

// ---- for everyone else: their systems ----

/** Every system, project by project, as tight as it stays easy to read: newspaper columns of 170 px, as many as fit,
 *  filled from the top left. A project of up to 10 keeps to one column; a longer one runs on into the next. */
function SystemList({ systems, here, found, dense, onPick }: { systems: MySystem[]; here?: string; found?: MySystem; dense?: boolean; onPick(s: MySystem): void }) {
  const parts = byProject(systems)
  const item = (s: MySystem) => (
    <Link
      key={s.code} href={`/${s.code}`} onClick={follow(() => onPick(s))} aria-current={s.code === here ? 'true' : undefined} display="flex" gap={dense ? '2.5' : '3'} h={dense ? '9' : '11'} px="2" mx="-2" borderRadius="lg"
      color="fg" textDecoration="none" textStyle={dense ? 'sm' : 'md'} fontWeight={s.code === here ? 'semibold' : 'normal'} css={{ breakInside: 'avoid' }}
      bg={s === found ? 'bg.muted' : undefined} style={s.code === here ? { background: tintOf(s.color) } : undefined} transition="background 150ms" _hover={{ bg: 'bg.muted' }}
    >
      <Mark {...s} size={dense ? 24 : 32} />
      <Text flex="1" minW="0" truncate title={s.name}>{s.name}</Text>
      {s.code === here && <Check size={16} color={colorOf(s.color)} aria-hidden />}
    </Link>
  )
  if (!systems.length) return <Text color="fg.muted">{t('noMatch')}</Text>
  return (
    <Box css={{ columnWidth: { base: 'auto', sm: '170px' }, columnGap: dense ? '28px' : '40px' }}>
      {parts.length === 1 && !parts[0]!.name ? systems.map(item) : parts.map((part) => (
        <Box key={part.name} as="section" pb={dense ? '3' : '5'} css={{ breakInside: part.items.length > 10 ? 'auto' : 'avoid' }}>
          <Text as="h2" color="fg.muted" textStyle="xs" fontWeight="medium" h={dense ? '6' : '7'} display="flex" alignItems="center" css={{ breakAfter: 'avoid' }}>{part.name || t('nav.other')}</Text>
          {part.items.map(item)}
        </Box>
      ))}
    </Box>
  )
}

/** The list and what searches it; Enter opens the first that fits. */
function useSystems(systems: MySystem[], onPick: (s: MySystem) => void, here?: string, dense?: boolean) {
  const [query, setQuery] = useState('')
  const shown = systems.filter((s) => contains(query, s.name, s.code, s.project))
  const found = query.trim() ? byProject(shown)[0]?.items[0] : undefined
  return {
    clear: () => setQuery(''),
    search: systems.length > 8 && <form onSubmit={(e) => { e.preventDefault(); if (found) onPick(found) }}><Search label={t('nav.search')} value={query} onChange={setQuery} /></form>,
    list: <SystemList systems={shown} here={here} found={found} dense={dense} onPick={onPick} />,
  }
}

/** The name of the system one is in. It opens a panel under the bar with all the others. */
function Switch({ systems, here }: { systems: MySystem[]; here: MySystem }) {
  const [open, setOpen] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const { search, list, clear } = useSystems(systems, (s) => {
    setOpen(false)
    if (s.code !== here.code) navigate(`/${s.code}`)
  }, here.code, true)
  const name = (
    <>
      <Mark {...here} size={30} />
      <Text fontWeight="semibold" textStyle="lg" truncate>{here.name}</Text>
    </>
  )
  if (systems.length < 2) return <HStack px="2" gap="2.5" minW="0">{name}</HStack>
  return (
    <Dialog.Root
      open={open} onOpenChange={(d) => setOpen(d.open)} onExitComplete={clear} size="full" scrollBehavior="inside"
      initialFocusEl={() => (matchMedia('(pointer: coarse)').matches ? panel.current : null)} // no keyboard over the list on a phone
    >
      <Dialog.Trigger asChild>
        <Button variant="ghost" colorPalette="gray" px="2" gap="2.5" minW="0" maxW="full" borderRadius="lg" _hover={{ bg: 'blackAlpha.100' }} _expanded={{ bg: 'blackAlpha.100' }} title={t('nav.switch')}>
          {name}
          <ChevronDown size={16} style={{ transition: 'transform 200ms', transform: open ? 'rotate(180deg)' : undefined }} />
        </Button>
      </Dialog.Trigger>
      <Portal>
        <Dialog.Backdrop top={`${BAR}px`} bg="blackAlpha.400" />
        <Dialog.Positioner top={`${BAR}px`} h={`calc(100dvh - ${BAR}px)`}>
          <Dialog.Content ref={panel} aria-label={t('nav.switch')} minH="0" maxH="full" borderRadius="0" borderBottomRadius="2xl" boxShadow="lg" outline="none" _open={{ animationName: 'slide-from-top, fade-in', animationDuration: '200ms' }} _closed={{ animationName: 'fade-out', animationDuration: '120ms' }}>
            <Dialog.Body px={{ base: '4', md: '6' }} pt="4" pb="5" overscrollBehavior="contain">
              {search && <Box w={{ base: 'full', md: '280px' }} mb="3">{search}</Box>}
              {list}
            </Dialog.Body>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}

/** Where someone with several systems starts. */
function Home({ systems }: { systems: MySystem[] }) {
  const { search, list } = useSystems(systems, (s) => navigate(`/${s.code}`))
  return (
    <>
      <PageHead title={t('nav.where')} search={search} />
      <Box mt="6">{list}</Box>
    </>
  )
}

function Member({ me, session, title, path }: { me: Me; session: Session; title: string; path: string }) {
  const code = splitPath(path)[0].replace(/[?#].*/, '')
  const sys = me.systems.find((s) => s.code === code)
  const only = me.systems.length === 1 ? me.systems[0] : undefined
  useEffect(() => {
    if (!code && only) navigate(`/${only.code}`, true)
    if (!sys) document.title = title
  }, [code, only, sys, title])
  if (sys) return <InSystem key={sys.code} sys={sys} me={me} session={session} title={title} path={path} />
  let body: ReactNode
  if (code) body = <Empty title={t('notFound')} text={t('notFound.desc')}><Button onClick={() => navigate('/')}>{t('nav.where')}</Button></Empty>
  else if (!me.systems.length) body = <Empty title={t('noSystem')} text={t('noSystem.desc')} />
  else body = <Home systems={me.systems} />
  return (
    <Screen>
      <Bar start={<Brand title={title} />} end={<AccountMenu me={me} session={session} />} />
      <Content>{body}</Content>
    </Screen>
  )
}

/** The shell's own pages about a system, for its admins. */
const MANAGE: Record<'_users' | '_roles' | '_audit', Section> = { _users: Users, _roles: Roles, _audit: Audit }
const MANAGE_TABS: [keyof typeof MANAGE, Key][] = [['_users', 'users'], ['_roles', 'roles'], ['_audit', 'audit']]

function InSystem({ sys, me, session, title, path }: { sys: MySystem; me: Me; session: Session; title: string; path: string }) {
  const frame = useRef<FrameHandle>(null)
  const menu = useLoad<Menu>(async () => {
    const r = await fetch(`/app/${sys.code}/admin.json`, { cache: 'no-cache' })
    const v = await r.json()
    if (r.status === 502 && v.error === 'unreachable') throw new ApiError(502, 'unreachable', v.message)
    return parseMenu(v)
  }, [sys.code])
  const rest = splitPath(path)[1]
  const manage = sys.admin ? (rest.replace(/[?#].*/, '') as keyof typeof MANAGE) : undefined
  const Manage = manage && Object.hasOwn(MANAGE, manage) ? MANAGE[manage] : undefined
  const entries = visible(sys, menu.data?.pages ?? [])
  const page = matchPage(leaves(menu.data?.pages ?? []), rest)
  const first = leaves(entries)[0]
  const color = colorOf(sys.color)
  const ready = !!menu.data || menu.error !== undefined
  const bare = !rest
  // A page with the path '' is the root of the frontend: nothing to choose then, if it is open to them.
  const choose = bare && !!first && !(page && allowed(sys, page))

  useEffect(() => {
    if (choose) navigate(`/${sys.code}/${first!.path}`, true)
  }, [choose, first, sys.code])
  useEffect(() => void (menu.error !== undefined && console.warn(`AdminGate: no menu for ${sys.code}:`, menu.error)), [menu.error, sys.code])
  const label = Manage ? t(MANAGE_TABS.find(([k]) => k === manage)![1]) : page?.title
  useEffect(() => void (document.title = [label, sys.name, title].filter(Boolean).join(' - ')), [label, sys.name, title])

  const open = (p: Page) => {
    const to = `/${sys.code}/${p.path}`
    if (frame.current) frame.current.open(to, menu.data?.reload)
    else navigate(to)
  }

  let body: ReactNode
  if (Manage) body = <Siblings.Provider value={MANAGE_TABS.map(([k, title]) => ({ title: t(title), href: `/${sys.code}/${k}` }))}><Content key={manage}><Manage code={sys.code} me={me} /></Content></Siblings.Provider>
  else if (menu.error instanceof ApiError) body = <Empty title={t('err.unreachable')} text={t('unreachable.desc')}><Button onClick={menu.reload}>{t('retry')}</Button></Empty>
  else if (!ready || choose) body = <Loading />
  else if (page && !allowed(sys, page)) body = <Empty title={t('denied')} text={t('denied.desc')} />
  else if (bare && menu.data?.pages.length && !first) body = <Empty title={t('noPages')} text={t('noPages.desc')} />
  else body = <Frame ref={frame} code={sys.code} title={sys.name} inert={session.unsure} />

  return (
    <Screen>
      <Bar
        tint={tintOf(sys.color)}
        start={<><Switch systems={me.systems} here={sys} /><Box hideBelow="md" ms="4" h="5" borderInlineEndWidth="1px" borderColor="blackAlpha.300" /></>}
        end={
          <>
            {sys.admin && (
              <Button asChild variant="ghost" colorPalette="gray" px="3" borderRadius="lg" bg={Manage ? 'blackAlpha.100' : undefined} _hover={{ bg: 'blackAlpha.100' }}>
                <a href={`/${sys.code}/_users`} onClick={follow(() => navigate(`/${sys.code}/_users`))} aria-label={t('nav.manage')}><UsersRound size={18} /><Text hideBelow="lg">{t('nav.manage')}</Text></a>
              </Button>
            )}
            <AccountMenu me={me} session={session} />
          </>
        }
      >
        {entries.map((e, i) =>
          e.children ? (
            <TabMenu key={i} folder={e} current={Manage ? undefined : page} color={color} open={open} />
          ) : (
            <TabLink key={i} href={`/${sys.code}/${e.path}`} active={!Manage && e === page} color={color} go={() => open(e as Page)}>{e.title}</TabLink>
          ),
        )}
      </Bar>
      {body}
    </Screen>
  )
}

/** A folder of the menu. Its pages are listed; a folder in it becomes a heading over its own, a column each. */
function TabMenu({ folder, current, color, open }: { folder: Entry; current?: Page; color: string; open(p: Page): void }) {
  const active = !!current && leaves(folder.children!).includes(current)
  const loose = folder.children!.filter((e) => !e.children) as Page[]
  const parts = [...(loose.length ? [{ title: '', pages: loose }] : []), ...folder.children!.filter((e) => e.children).map((e) => ({ title: e.title, pages: leaves(e.children!) }))]
  const item = (p: Page) => (
    <Dropdown.Item key={p.path} value={p.path} px="3" py="2" fontWeight={p === current ? 'semibold' : undefined} onSelect={() => open(p)}>
      <Text flex="1">{p.title}</Text>
      {p === current && <Check size={15} color={color} aria-hidden />}
    </Dropdown.Item>
  )
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <Box as="button" {...tabStyle(active)} style={active ? { borderBottomColor: color } : undefined}>
          {folder.title}
          <ChevronDown size={15} />
        </Box>
      </Dropdown.Trigger>
      <Portal>
        <Dropdown.Positioner>
          <Dropdown.Content minW="180px" maxH="min(70dvh, 560px)" p="2" display="grid" gridAutoFlow={{ base: "row", md: "column" }} columnGap="2" alignItems="start" overflowY="auto">
            {parts.map((part) => (
              <Dropdown.ItemGroup key={part.title} minW="160px">
                {/* Pages with no heading still start on the line of the others' first page. */}
                {(part.title || parts.length > 1) && <Dropdown.ItemGroupLabel px="3" pt="1.5" pb="1" minH="26px" color="fg.muted" textStyle="xs" fontWeight="medium" aria-hidden={!part.title} hideBelow={part.title ? undefined : 'md'}>{part.title}</Dropdown.ItemGroupLabel>}
                {part.pages.map(item)}
              </Dropdown.ItemGroup>
            ))}
          </Dropdown.Content>
        </Dropdown.Positioner>
      </Portal>
    </Dropdown.Root>
  )
}
