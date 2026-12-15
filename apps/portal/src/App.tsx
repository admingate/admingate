import { Avatar, Badge, Box, Button, Flex, Image, Link, Menu, Portal, Stack, Text } from '@chakra-ui/react'
import { can, isSuperOf, navigate, type DefinedApp, type PortalConfig, type Profile, type Session } from 'admingate'
import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { AdminArea } from './admin'
import { Account } from './account'
import { callApi, Empty, ErrorBox, HubContext, Icon, Loading, redirect, Toasts, useHub, useLoad, usePath, type App, type Hub, type Join } from './hub'
import type { T } from './i18n'
import { Login } from './login'
import { adminSections, matchPage, menuPages, splitPath } from './route'
import { AppView } from './subapp'

interface Props {
  session: Session
  config: PortalConfig
  t: T
  locale: string
  host: HTMLElement
  localApp?: DefinedApp
}

const go = (href: string) => (e: MouseEvent) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  navigate(href)
}

/** Set by the log-out menu: an explicit log-out goes to a plain /login, without ?next. */
let loggedOut = false

export function Root({ session, config, t, locale, host, localApp }: Props) {
  const path = usePath()
  const [status, setStatus] = useState<'boot' | 'in' | 'out'>('boot')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [apps, setApps] = useState<App[] | null>(null)
  const [appsError, setAppsError] = useState<unknown>(null)

  const loadApps = useCallback(() => {
    if (localApp) {
      const { code, name, pages } = localApp
      return setApps([{ code, name, pages, entry: '', styles: [], version: 'local', protocol: 1, api_base: config.apiBase ?? '', sort: 0 }])
    }
    setAppsError(null)
    callApi<{ items: App[] }>(session, '/v1/apps').then((r) => setApps(r.items), setAppsError)
  }, [session, localApp, config.apiBase])

  useEffect(() => {
    const offs = [
      session.on('profile', () => {
        setProfile(session.profile)
        loadApps()
      }),
      session.on('logout', () => {
        setStatus('out')
        setProfile(null)
      }),
    ]
    session.loadProfile().then(
      () => setStatus('in'),
      () => setStatus('out'),
    )
    const tick = () => void (session.profile && session.loadProfile().catch(() => {}))
    const timer = setInterval(tick, 60_000)
    addEventListener('focus', tick)
    return () => {
      offs.forEach((off) => off())
      clearInterval(timer)
      removeEventListener('focus', tick)
    }
  }, [session, loadApps])

  const next = new URLSearchParams(location.search).get('next') || '/'
  const loggedIn = status === 'in' && profile
  useEffect(() => {
    // An explicit log-out starts fresh (the next person may not be allowed on this page); an expired session comes back here.
    if (status === 'out' && path !== '/login') redirect(loggedOut ? '/login' : `/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`)
    if (status === 'in') loggedOut = false
    if (loggedIn && path === '/login') redirect(next.startsWith('/') && !next.startsWith('//') ? next : '/')
  }, [status, loggedIn, path, next])

  // Looked up again on every navigation, so the count next to "Admin" stays current.
  const decides = !!loggedIn && profile.is_super && !localApp
  const joins = useLoad<{ items: Join[] }>(
    () => (decides ? callApi(session, '/v1/admin/registrations') : Promise.resolve({ items: [] })), [decides, path])

  const hub = useMemo<Hub | null>(
    () =>
      profile && {
        session, config, t, locale, profile, apps: apps ?? [], standalone: !!localApp,
        can: (full) => can(profile, 'admingate', full),
        api: (p, method, body) => callApi(session, p, method, body),
        reloadApps: loadApps,
        joins: joins.data?.items ?? [],
        reloadJoins: joins.reload,
      },
    [session, config, t, locale, profile, apps, localApp, loadApps, joins.data],
  )

  let body: ReactNode
  if (status === 'boot') body = <Box minH="100vh" bg="bg.muted"><Loading /></Box>
  else if (status === 'out' || !hub)
    body = (
      <Login
        config={config}
        t={t}
        onLogin={async (u, p) => {
          await session.login(u, p)
          await session.loadProfile()
          setStatus('in')
        }}
      />
    )
  else if (path === '/login') body = <Loading />
  else body = <Frame hub={hub} path={path} host={host} localApp={localApp} appsError={appsError} appsLoaded={!!apps} />

  return (
    <HubContext.Provider value={hub!}>
      {body}
      <Toasts />
    </HubContext.Provider>
  )
}

interface NavItem {
  label: string
  href: string
  icon?: string
  active: boolean
  count?: number
}

function Frame({ hub, path, host, localApp, appsError, appsLoaded }: { hub: Hub; path: string; host: HTMLElement; localApp?: DefinedApp; appsError: unknown; appsLoaded: boolean }) {
  const { t, apps, profile, standalone, joins } = hub
  const [navOpen, setNavOpen] = useState(false)
  useEffect(() => setNavOpen(false), [path])
  const [first, rest] = splitPath(path)
  const sections = standalone ? [] : adminSections(profile)
  const app = apps.find((a) => a.code === first)

  let nav: NavItem[] = []
  let content: ReactNode
  let padded = true
  if (first === '_account') content = <Account />
  else if (first === '_admin' && !standalone) {
    const [section = '', sub = ''] = rest.split(/\/(.*)/s)
    nav = sections.map((s) => ({ label: t(`admin.${s.key}`), href: `/_admin/${s.key}`, icon: s.icon, active: s.key === section, count: s.key === 'apps' ? joins.length : 0 }))
    content = <AdminArea section={section} sub={sub} />
  } else if (appsError) content = <ErrorBox error={appsError} retry={hub.reloadApps} />
  else if (!appsLoaded) content = <Loading />
  else if (first === '') content = <Home />
  else if (app) {
    const current = matchPage(app.pages, rest)
    nav = menuPages(app, profile).map((p) => ({ label: p.title, href: `/${app.code}/${p.path}`, icon: p.icon, active: p === current }))
    // Its super admins manage members and roles right from the system.
    if (!standalone && isSuperOf(profile, app.code)) nav.push({ label: t('members.manage'), href: `/_admin/apps/${app.code}`, icon: 'users', active: false })
    content = <AppView app={app} rest={rest} host={host} localApp={localApp} />
    padded = false
  } else content = <Empty title={t('notFound')} description={t('notFound.desc')} />

  return (
    <Flex direction="column" minH="100vh" bg="bg.muted">
      <TopBar app={app} adminActive={first === '_admin'} hasAdmin={sections.length > 0} hasNav={nav.length > 0} onToggleNav={() => setNavOpen((o) => !o)} />
      <Flex flex="1" align="stretch">
        {nav.length > 0 && <SideNav items={nav} open={navOpen} />}
        <Box as="main" flex="1" minW="0" p={padded ? { base: '4', md: '6' } : '0'}>
          {content}
        </Box>
      </Flex>
    </Flex>
  )
}

function Home() {
  const { apps, profile, t, standalone } = useHub()
  const target = apps[0] ? `/${apps[0].code}` : !standalone && adminSections(profile).length ? '/_admin' : ''
  useEffect(() => {
    if (target) redirect(target)
  }, [target])
  return target ? null : <Empty title={t('noApps')} description={t('noApps.desc')} />
}

function SideNav({ items, open }: { items: NavItem[]; open: boolean }) {
  return (
    <Box
      as="nav"
      w="220px"
      flexShrink={0}
      bg="bg"
      borderRightWidth="1px"
      position={{ base: 'fixed', md: 'sticky' }}
      top="52px"
      h="calc(100vh - 52px)"
      overflowY="auto"
      zIndex="docked"
      display={{ base: open ? 'block' : 'none', md: 'block' }}
      shadow={{ base: 'lg', md: 'none' }}
      p="2"
    >
      <Stack gap="0.5">
        {items.map((i) => (
          <Link
            key={i.href}
            href={i.href}
            onClick={go(i.href)}
            display="flex"
            alignItems="center"
            gap="2.5"
            px="3"
            py="2"
            borderRadius="md"
            textStyle="sm"
            textDecoration="none"
            color={i.active ? 'brand.fg' : 'fg.muted'}
            bg={i.active ? 'brand.subtle' : undefined}
            fontWeight={i.active ? 'medium' : 'normal'}
            _hover={{ bg: i.active ? 'brand.subtle' : 'bg.muted', color: i.active ? 'brand.fg' : 'fg' }}
            aria-current={i.active ? 'page' : undefined}
          >
            <Icon name={i.icon} />
            <Text truncate flex="1">{i.label}</Text>
            <Count n={i.count} />
          </Link>
        ))}
      </Stack>
    </Box>
  )
}

function Count({ n }: { n?: number }) {
  const { t } = useHub()
  return n ? <Badge colorPalette="orange" variant="solid" size="sm" borderRadius="full" title={t('join.title')}>{n}</Badge> : null
}

function TopBar({ app, adminActive, hasAdmin, hasNav, onToggleNav }: { app?: App; adminActive: boolean; hasAdmin: boolean; hasNav: boolean; onToggleNav(): void }) {
  const { config, t, apps, profile, session, standalone, joins } = useHub()
  const adminHref = joins.length ? '/_admin/apps' : '/_admin'
  const title = config.title ?? 'AdminGate'
  return (
    <Flex as="header" h="52px" px={{ base: '2', md: '4' }} gap="2" align="center" bg="bg" borderBottomWidth="1px" position="sticky" top="0" zIndex="sticky">
      {hasNav && (
        <Button colorPalette="gray" variant="ghost" size="sm" px="2" display={{ md: 'none' }} onClick={onToggleNav} aria-label={t('menu')}>
          <Icon name="menu" size={18} />
        </Button>
      )}
      <Link href="/" onClick={go('/')} display="flex" alignItems="center" gap="2" textDecoration="none" color="fg" mr="2">
        {config.logo && <Image src={config.logo} alt="" boxSize="7" />}
        <Text fontWeight="semibold" display={{ base: 'none', sm: 'block' }}>
          {title}
        </Text>
      </Link>
      {standalone ? (
        <Text textStyle="sm" color="fg.muted">
          {app?.name}
        </Text>
      ) : (
        apps.length > 0 && (
          <Menu.Root>
            <Menu.Trigger asChild>
              <Button colorPalette="gray" variant="ghost" size="sm" color={adminActive ? 'fg.muted' : 'fg'}>
                {app?.name ?? t('apps')} <Icon name="down" size={14} />
              </Button>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content minW="200px">
                  {apps.map((a) => (
                    <Menu.Item key={a.code} value={a.code} onSelect={() => navigate(`/${a.code}`)} fontWeight={a.code === app?.code ? 'semibold' : undefined}>
                      {a.name}
                    </Menu.Item>
                  ))}
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        )
      )}
      <Box flex="1" />
      {hasAdmin && (
        <Button asChild colorPalette="gray" variant={adminActive ? 'subtle' : 'ghost'} size="sm">
          <a href={adminHref} onClick={go(adminHref)}>
            <Icon name="settings" />
            <Box as="span" display={{ base: 'none', sm: 'inline' }}>
              {t('admin')}
            </Box>
            <Count n={joins.length} />
          </a>
        </Button>
      )}
      <Menu.Root positioning={{ placement: 'bottom-end' }}>
        <Menu.Trigger asChild>
          <Button colorPalette="gray" variant="ghost" size="sm" px="1.5" aria-label={t('account')}>
            <Avatar.Root size="xs" colorPalette="brand">
              <Avatar.Fallback name={profile.name || profile.username} />
            </Avatar.Root>
            <Text display={{ base: 'none', md: 'block' }} maxW="140px" truncate>
              {profile.name || profile.username}
            </Text>
          </Button>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner>
            <Menu.Content minW="200px">
              <Box px="2" py="1.5">
                <Text textStyle="sm" fontWeight="medium">
                  {profile.name}
                </Text>
                <Text textStyle="xs" color="fg.muted">
                  @{profile.username}
                  {profile.is_super && ` · ${t('super')}`}
                </Text>
              </Box>
              <Menu.Separator />
              <Menu.Item value="account" onSelect={() => navigate('/_account')}>
                {t('account.password')}
              </Menu.Item>
              <Menu.Item value="logout" color="fg.error" onSelect={() => ((loggedOut = true), void session.logout())}>
                {t('logout')}
              </Menu.Item>
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
    </Flex>
  )
}
