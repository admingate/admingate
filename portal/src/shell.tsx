import { Box, Button, CloseButton, Dialog, Flex, Grid, HStack, Image, Link, Menu as Dropdown, Portal, Stack, Text } from '@chakra-ui/react'
import { ChevronDown, KeyRound, Languages, LogOut, UsersRound } from 'lucide-react'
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
import { allowed, byGroup, contains, matchPage, parseMenu, safeNext, splitPath, tabs, type Menu, type Page } from './route'
import { useSession, type Session } from './session'
import { Systems } from './systems'
import { Empty, Face, Loading, notify, Search, Siblings, Toasts, useLoad } from './ui'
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
    <Box as="header" borderBottomWidth="1px" flexShrink={0} style={{ background: tint }}>
      <Flex minH={`${BAR}px`} align="center" px={{ base: '2', md: '5' }} gap={{ base: '1', md: '4' }} wrap={{ base: 'wrap', md: 'nowrap' }}>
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
    color: active ? 'fg' : 'fg.muted', fontWeight: active ? 'semibold' : 'normal', borderBottomWidth: '3px', borderColor: 'transparent', _hover: { color: 'fg' },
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
  <Box as="main" flex="1" overflowY="auto" px={{ base: '4', md: '8' }} py={{ base: '6', md: '10' }}>
    <Box maxW="1040px" mx="auto">{children}</Box>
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

function SystemGrid({ systems, here, onPick }: { systems: MySystem[]; here?: string; onPick(s: MySystem): void }) {
  const [query, setQuery] = useState('')
  const shown = systems.filter((s) => contains(query, s.name, s.code, s.group))
  const parts = byGroup(shown)
  return (
    <Stack gap="7">
      {systems.length > 8 && (
        <Box as="form" alignSelf="center" onSubmit={(e) => { e.preventDefault(); if (shown[0]) onPick(shown[0]) }}>
          <Search label={t('nav.search')} value={query} onChange={setQuery} />
        </Box>
      )}
      {!shown.length && <Text color="fg.muted" textAlign="center">{t('noMatch')}</Text>}
      <Grid templateColumns={{ lg: parts.length > 1 ? 'repeat(2, minmax(0, 1fr))' : undefined }} columnGap="10" rowGap="7">
      {parts.map((part) => (
        <Box key={part.name}>
          {parts.length > 1 && <Text color="fg.muted" fontWeight="medium" mb="2" px="2">{part.name || t('nav.other')}</Text>}
          <Flex wrap="wrap" rowGap="1" justify={parts.length > 1 ? undefined : 'center'}>
            {part.items.map((s) => (
              <Link
                key={s.code} href={`/${s.code}`} onClick={follow(() => onPick(s))} aria-current={s.code === here ? 'true' : undefined} display="flex" flexDirection="column" gap="3" py="5" px="2" w={{ base: '33.33%', sm: '120px' }} borderRadius="2xl"
                color="fg" textDecoration="none" bg={s.code === here ? 'bg.muted' : undefined} _hover={{ bg: 'bg.muted' }}
              >
                <Mark {...s} size={56} />
                <Text textAlign="center" lineClamp={2}>{s.name}</Text>
              </Link>
            ))}
          </Flex>
        </Box>
      ))}
      </Grid>
    </Stack>
  )
}

function Switch({ systems, here }: { systems: MySystem[]; here: MySystem }) {
  const [open, setOpen] = useState(false)
  const name = (
    <>
      <Mark {...here} size={30} />
      <Text fontWeight="semibold" textStyle="lg" truncate>{here.name}</Text>
    </>
  )
  if (systems.length < 2) return <HStack px="2" gap="2.5" minW="0">{name}</HStack>
  return (
    <Dialog.Root open={open} onOpenChange={(d) => setOpen(d.open)} placement="top" size="full" scrollBehavior="inside">
      <Dialog.Trigger asChild>
        <Button variant="ghost" colorPalette="gray" px="2" gap="2.5" minW="0" maxW="full" title={t('nav.switch')}>
          {name}
          <ChevronDown size={16} />
        </Button>
      </Dialog.Trigger>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content minH="0" maxH="100dvh" borderRadius="0" borderBottomRadius="2xl">
            <Dialog.Header px={{ base: '5', md: '8' }} pt="6" pb="2"><Box w="full" maxW="1040px" mx="auto"><Dialog.Title textStyle="xl" px="2">{t('nav.switch')}</Dialog.Title></Box></Dialog.Header>
            <Dialog.Body px={{ base: '3', md: '8' }} pb="10">
              <Box maxW="1040px" mx="auto">
                <SystemGrid systems={systems} here={here.code} onPick={(s) => { setOpen(false); if (s.code !== here.code) navigate(`/${s.code}`) }} />
              </Box>
            </Dialog.Body>
            <Dialog.CloseTrigger asChild><CloseButton size="lg" aria-label={t('close')} /></Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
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
  else
    body = (
      <>
        <Text as="h1" textStyle={{ base: '3xl', md: '4xl' }} fontWeight="semibold" textAlign="center" mt={{ md: '4' }} mb="8">{t('nav.where')}</Text>
        <SystemGrid systems={me.systems} onPick={(s) => navigate(`/${s.code}`)} />
      </>
    )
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
  const pages = (menu.data?.pages ?? []).filter((p) => allowed(sys, p))
  const page = matchPage(menu.data?.pages ?? [], rest)
  const first = pages[0]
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
        start={<Switch systems={me.systems} here={sys} />}
        end={
          <>
            {sys.admin && (
              <Button asChild variant={Manage ? 'subtle' : 'ghost'} colorPalette="gray" px="3">
                <a href={`/${sys.code}/_users`} onClick={follow(() => navigate(`/${sys.code}/_users`))} aria-label={t('nav.manage')}><UsersRound size={18} /><Text hideBelow="lg">{t('nav.manage')}</Text></a>
              </Button>
            )}
            <AccountMenu me={me} session={session} />
          </>
        }
      >
        {tabs(pages).map((tab) =>
          tab.pages.length === 1 && tab.title === tab.pages[0]!.title ? (
            <TabLink key={tab.title} href={`/${sys.code}/${tab.pages[0]!.path}`} active={!Manage && tab.pages[0] === page} color={color} go={() => open(tab.pages[0]!)}>{tab.title}</TabLink>
          ) : (
            <TabMenu key={tab.title} title={tab.title} pages={tab.pages} current={Manage ? undefined : page} color={color} open={open} />
          ),
        )}
      </Bar>
      {body}
    </Screen>
  )
}

function TabMenu({ title, pages, current, color, open }: { title: string; pages: Page[]; current?: Page; color: string; open(p: Page): void }) {
  const active = !!current && pages.includes(current)
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <Box as="button" {...tabStyle(active)} style={active ? { borderBottomColor: color } : undefined}>
          {active ? current!.title : title}
          <ChevronDown size={15} />
        </Box>
      </Dropdown.Trigger>
      <Portal>
        <Dropdown.Positioner>
          <Dropdown.Content minW="180px" p="2">
            {pages.map((p) => (
              <Dropdown.Item key={p.path} value={p.path} px="3" py="2.5" fontWeight={p === current ? 'semibold' : undefined} onSelect={() => open(p)}>{p.title}</Dropdown.Item>
            ))}
          </Dropdown.Content>
        </Dropdown.Positioner>
      </Portal>
    </Dropdown.Root>
  )
}
