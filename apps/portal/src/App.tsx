import { Avatar, Box, Button, Flex, Image, Link, Menu, Portal, Text } from '@chakra-ui/react'
import { can, isSuperOf, navigate, type DefinedApp, type PortalConfig, type Profile, type Session } from 'admingate'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AdminArea } from './admin'
import { Account } from './account'
import { callApi, Empty, ErrorBox, HubContext, Loading, redirect, Toasts, useHub, usePath, type App, type Hub } from './hub'
import type { T } from './i18n'
import { AppAccess } from './apps'
import { Login } from './login'
import { go, NavPanel, NavTabs } from './nav'
import { appTint } from './systems'
import { ACCESS, navGroups, splitPath, type NavGroup } from './route'
import { AppView } from './subapp'

interface Props {
  session: Session
  config: PortalConfig
  t: T
  locale: string
  host: HTMLElement
  localApp?: DefinedApp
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
      return setApps([{ code, name, pages, entry: '', styles: [], version: 'local', protocol: 1, api_base: config.apiBase ?? '', sort: 0, group: '' }])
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

  const hub = useMemo<Hub | null>(
    () =>
      profile && {
        session, config, t, locale, profile, apps: apps ?? [], standalone: !!localApp,
        can: (full) => can(profile, 'admingate', full),
        api: (p, method, body) => callApi(session, p, method, body),
        reloadApps: loadApps,
      },
    [session, config, t, locale, profile, apps, localApp, loadApps],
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

function Frame({ hub, path, host, localApp, appsError, appsLoaded }: { hub: Hub; path: string; host: HTMLElement; localApp?: DefinedApp; appsError: unknown; appsLoaded: boolean }) {
  const { t, apps, profile, standalone } = hub
  const [first, rest] = splitPath(path)
  const app = apps.find((a) => a.code === first)
  const groups = appsLoaded || appsError ? navGroups(apps, profile, path, t, standalone) : []

  let content: ReactNode
  let padded = true
  if (first === '_account') content = <Account />
  else if (first === '_admin' && !standalone) {
    const [section = '', sub = ''] = rest.split(/\/(.*)/s)
    content = <AdminArea section={section} sub={sub} />
  } else if (appsError) content = <ErrorBox error={appsError} retry={hub.reloadApps} />
  else if (!appsLoaded) content = <Loading />
  else if (first === '') content = <Home to={groups[0]?.items[0]?.href} />
  else if (rest === ACCESS && !standalone && isSuperOf(profile, first)) content = <AppAccess code={first} />
  else if (rest === ACCESS && !standalone && app) content = <Empty title={t('noPermission')} description={t('noPermission.desc')} />
  else if (app) {
    content = <AppView app={app} rest={rest} host={host} localApp={localApp} />
    padded = false
  } else content = <Empty title={t('notFound')} description={t('notFound.desc')} />

  return (
    <Flex direction="column" minH="100vh" bg="bg.muted">
      <TopBar groups={groups} path={path} />
      <Box as="main" flex="1" minW="0" p={padded ? { base: '4', md: '6' } : '0'}>
        {padded ? <Box maxW="1200px" mx="auto">{content}</Box> : content}
      </Box>
    </Flex>
  )
}

function Home({ to }: { to?: string }) {
  const { t } = useHub()
  useEffect(() => {
    if (to) redirect(to)
  }, [to])
  return to ? null : <Empty title={t('noApps')} description={t('noApps.desc')} />
}

function TopBar({ groups, path }: { groups: NavGroup[]; path: string }) {
  const { config, t, profile, session } = useHub()
  const title = config.title ?? 'AdminGate'
  const here = groups.find((g) => g.key === splitPath(path)[0])
  const label = here?.label
  useEffect(() => {
    document.title = label ? `${label} - ${title}` : title
    return () => void (document.title = title) // signed out
  }, [label, title])
  return (
    <Flex
      as="header" h="52px" px={{ base: '2', md: '4' }} gap="2" align="center" bg="bg" borderBottomWidth="1px"
      style={here?.hue === undefined ? undefined : { background: appTint(here.hue) }}
      position="sticky" top="0" zIndex="sticky"
    >
      <Link href="/" onClick={go('/')} display="flex" alignItems="center" gap="2" textDecoration="none" color="fg" mr="2">
        {config.logo && <Image src={config.logo} alt="" boxSize="7" />}
        <Text fontWeight="semibold" display={{ base: 'none', sm: 'block' }}>
          {title}
        </Text>
      </Link>
      {groups.length > 0 && <NavPanel groups={groups} here={here} />}
      {here && <NavTabs group={here} />}
      <Box flex={here ? { base: '1', md: 'none' } : '1'} />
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
