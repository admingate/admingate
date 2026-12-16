import { Badge, Box, Button, Code, HStack, Link, Stack, Table, Text } from '@chakra-ui/react'
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { Admins } from './admins'
import { AppDetail, Apps } from './apps'
import { Check, contains, Empty, ErrorBox, fmtTime, FormDialog, ListView, Loading, notify, PageHeader, redirect, Search, Select, TableBox, Toolbar, useHub, useLoad } from './hub'
import { permLabel, Roles, scopeBase, type Permission } from './roles'
import { ADMIN_SECTIONS, adminSections } from './route'
import { Mark, SectionRow, SystemRow, SystemSelect, useSystems } from './systems'

export function AdminArea({ section, sub }: { section: string; sub: string }) {
  const { profile, t } = useHub()
  const sections = adminSections(profile)
  const first = sections[0]?.key
  useEffect(() => {
    if (!section && first) redirect(`/_admin/${first}`)
  }, [section, first])
  if (!section && first) return null
  if (!sections.some((s) => s.key === section))
    return ADMIN_SECTIONS.some((s) => s.key === section) || !section ? (
      <Empty title={t('noPermission')} description={t('noPermission.desc')} />
    ) : (
      <Empty title={t('notFound')} description={t('notFound.desc')} />
    )
  if (section === 'admins') return <Admins />
  if (section === 'roles') return <Roles />
  if (section === 'apps') return sub ? <AppDetail code={sub} /> : <Apps />
  if (section === 'permissions') return <Permissions />
  return <Audit />
}

/** Every permission, app by app, or with `scope` those of one app (for its super admins). */
export function Permissions({ scope }: { scope?: string }) {
  const { api, t, can } = useHub()
  const base = scopeBase(scope)
  const list = useLoad(() => api<{ items: Permission[] }>(`${base}/permissions`), [base])
  const { systems, find } = useSystems(list.data?.items.map((p) => p.app_code))
  const [q, setQ] = useState('')
  const [place, setPlace] = useState<string | null>(null)
  const [unusedOnly, setUnusedOnly] = useState(false)
  const [target, setTarget] = useState<Permission | null>(null)
  const code = place === '' ? 'admingate' : place
  const shown = list.data?.items.filter((p) => (code === null || p.app_code === code) && (!unusedOnly || p.unused) && contains(q, p.code, permLabel(t, p)))
  const parts = (scope ? [scope] : ['admingate', ...systems.map((s) => s.code)])
    .map((app) => ({ app, rows: shown?.filter((p) => p.app_code === app) ?? [] }))
    .filter((p) => p.rows.length > 0)
  const del = !!scope || can('admingate/permissions:write')
  const filtered = q || place !== null || unusedOnly
  return (
    <>
      <PageHeader title={scope ? '' : t('admin.permissions')} note={t('perm.note')} />
      <Toolbar count={shown && t('perm.count', { n: shown.length })} onClear={filtered ? () => (setQ(''), setPlace(null), setUnusedOnly(false)) : undefined}>
        <Search label={t('perm.search')} value={q} onChange={setQ} />
        {!scope && <SystemSelect systems={systems} value={place} onChange={setPlace} />}
        <Box ms="1"><Check checked={unusedOnly} onChange={setUnusedOnly}>{t('perm.unusedOnly')}</Check></Box>
      </Toolbar>
      <ListView load={{ ...list, data: shown && { items: parts } }} empty={list.data?.items.length ? t('perm.noMatch') : t('perm.none')}>
        {(items) => (
          <TableBox>
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader w="34%">{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('perm.code')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('perm.type')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((part) => (
                  <Fragment key={part.app}>
                    {!scope && <SystemRow cols={4} code={part.app} system={find(part.app)} count={part.rows.length} />}
                    {part.rows.map((p) => (
                      <Table.Row key={p.code} _hover={{ bg: 'bg.subtle' }}>
                        <Table.Cell fontWeight="medium">{permLabel(t, p)}</Table.Cell>
                        <Table.Cell fontFamily="mono" textStyle="xs" color="fg.muted">{p.code}</Table.Cell>
                        <Table.Cell color="fg.muted">{t(`perm.${p.type}`)}</Table.Cell>
                        <Table.Cell whiteSpace="nowrap" textAlign="end">
                          {p.unused && (
                            <HStack gap="2">
                              <Badge colorPalette="orange">{t('perm.unused')}</Badge>
                              {del && (
                                <Button size="xs" variant="ghost" colorPalette="red" onClick={() => setTarget(p)}>
                                  {t('delete')}
                                </Button>
                              )}
                            </HStack>
                          )}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Fragment>
                ))}
              </Table.Body>
            </Table.Root>
          </TableBox>
        )}
      </ListView>
      {target && (
        <FormDialog
          title={t('perm.delete')}
          danger
          submit={t('delete')}
          onClose={() => setTarget(null)}
          onSubmit={async () => {
            await api(`${base}/permissions?code=${encodeURIComponent(target.code)}`, 'DELETE')
            notify(t('deleted'))
            list.reload()
          }}
        >
          <Text>
            {t('perm.deleteConfirm')} <Code>{target.code}</Code>
          </Text>
        </FormDialog>
      )}
    </>
  )
}

interface AuditEntry {
  id: number
  at: string
  actor_type: string
  actor_id: string
  actor_name: string
  action: string
  target_type: string
  target_id: string
  before: unknown
  after: unknown
  ip: string
}

const ACTIONS = [
  'auth.login', 'auth.login_failed', 'auth.logout', 'auth.password_changed', 'session.revoked',
  'admin.created', 'admin.updated', 'role.created', 'role.updated', 'role.deleted', 'permission.deleted',
  'app.created', 'app.updated', 'app.published', 'app.rolled_back', 'app.manifest_pushed', 'app.member_updated', 'app.super_granted', 'app.super_revoked',
  'key.created', 'key.revoked',
]
const TARGETS = ['admin', 'app', 'role', 'permission', 'key', 'session']
const NO_FILTERS = { action: '', actor: '', target_type: '' }

/** Who did what, newest first, day by day. */
function Audit() {
  const { api, t, locale } = useHub()
  const { find, nameOf } = useSystems()
  const [actor, setActor] = useState('')
  const [filters, setFilters] = useState(NO_FILTERS)
  const [items, setItems] = useState<AuditEntry[] | null>(null)
  const [next, setNext] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [open, setOpen] = useState<AuditEntry | null>(null)

  const load = async (before: number | null) => {
    setBusy(true)
    setError(null)
    const q = new URLSearchParams({ limit: '50' })
    for (const [k, v] of Object.entries(filters)) if (v.trim()) q.set(k, v.trim())
    if (before) q.set('before_id', String(before))
    try {
      const r = await api<{ items: AuditEntry[]; next_before_id: number | null }>(`/v1/admin/audit?${q}`)
      setItems((old) => (before && old ? [...old, ...r.items] : r.items))
      setNext(r.next_before_id)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    setItems(null)
    void load(null)
  }, [filters]) // eslint-disable-line react-hooks/exhaustive-deps

  const actionLabel = (a: string) => t(`action.${a}`, {}, a)
  const actorLabel = (a: AuditEntry) => a.actor_name || a.actor_id || t(`actor.${a.actor_type}`, {}, a.actor_type)
  /** The thing acted on, by name where the entry carries one. */
  const target = (a: AuditEntry): ReactNode => {
    const seen = { ...(a.before as object | null), ...(a.after as object | null) } as { username?: string; name?: string }
    if (a.target_type === 'app')
      return (
        <HStack gap="2">
          <Mark label={nameOf(a.target_id)} hue={find(a.target_id)?.hue} />
          {nameOf(a.target_id)}
          {seen.username && <Text as="span" fontWeight="medium">{seen.username}</Text>}
        </HStack>
      )
    const name = a.target_type === 'admin' ? seen.username : a.target_type === 'session' ? undefined : seen.name
    const kind = t(`target.${a.target_type}`, {}, a.target_type)
    if (a.target_type === 'session' || !a.target_type) return <Text color="fg.muted">{kind || '—'}</Text>
    return <>{kind} <Text as="span" fontWeight="medium">{name ?? (a.target_type === 'admin' && a.actor_id === a.target_id ? actorLabel(a) : a.target_id)}</Text></>
  }
  const day = (a: AuditEntry) => new Date(a.at).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })

  return (
    <>
      <PageHeader title={t('admin.audit')} note={t('audit.note')} />
      <Toolbar onClear={filters === NO_FILTERS ? undefined : () => (setActor(''), setFilters(NO_FILTERS))}>
        <Select label={t('audit.action')} value={filters.action} onChange={(action) => setFilters({ ...filters, action })}>
          {ACTIONS.map((a) => <option key={a} value={a}>{actionLabel(a)}</option>)}
        </Select>
        <Select label={t('audit.target')} value={filters.target_type} onChange={(target_type) => setFilters({ ...filters, target_type })}>
          {TARGETS.map((x) => <option key={x} value={x}>{t(`target.${x}`)}</option>)}
        </Select>
        <HStack
          as="form" gap="2"
          onSubmit={(e) => {
            e.preventDefault()
            setFilters({ ...filters, actor })
          }}
        >
          <Search label={t('audit.actorHint')} value={actor} onChange={(v) => (setActor(v), !v && filters.actor && setFilters({ ...filters, actor: '' }))} />
          <Button size="sm" type="submit" variant="outline" colorPalette="gray">{t('audit.find')}</Button>
        </HStack>
      </Toolbar>
      {error && !items ? (
        <ErrorBox error={error} retry={() => load(null)} />
      ) : !items ? (
        <Loading />
      ) : (
        <ListView load={{ data: { items }, loading: false, reload: () => load(null) }} empty={t('audit.none')}>
          {(rows) => (
            <Stack gap="3">
              <TableBox>
                <Table.Root size="sm" interactive>
                  <Table.Header>
                    <Table.Row>
                      <Table.ColumnHeader w="110px">{t('audit.at')}</Table.ColumnHeader>
                      <Table.ColumnHeader w="20%">{t('audit.actor')}</Table.ColumnHeader>
                      <Table.ColumnHeader w="22%">{t('audit.action')}</Table.ColumnHeader>
                      <Table.ColumnHeader>{t('audit.target')}</Table.ColumnHeader>
                      <Table.ColumnHeader w="140px">IP</Table.ColumnHeader>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {rows.map((a, i) => (
                      <Fragment key={a.id}>
                        {(i === 0 || day(rows[i - 1]!) !== day(a)) && <SectionRow cols={5} title={day(a)} />}
                        <Table.Row cursor="pointer" onClick={() => setOpen(a)}>
                          <Table.Cell color="fg.muted" whiteSpace="nowrap" fontVariantNumeric="tabular-nums">{new Date(a.at).toLocaleTimeString(locale)}</Table.Cell>
                          <Table.Cell whiteSpace="nowrap">{actorLabel(a)}</Table.Cell>
                          <Table.Cell whiteSpace="nowrap">
                            <Link as="button" color={a.action === 'auth.login_failed' ? 'fg.error' : 'fg'} title={a.action} onClick={(e) => (e.stopPropagation(), setOpen(a))}>{actionLabel(a.action)}</Link>
                          </Table.Cell>
                          <Table.Cell whiteSpace="nowrap">{target(a)}</Table.Cell>
                          <Table.Cell textStyle="xs" color="fg.muted">{a.ip}</Table.Cell>
                        </Table.Row>
                      </Fragment>
                    ))}
                  </Table.Body>
                </Table.Root>
              </TableBox>
              {error ? <ErrorBox error={error} retry={() => load(next)} /> : null}
              {next && (
                <Button colorPalette="gray" size="sm" variant="outline" alignSelf="center" loading={busy} onClick={() => load(next)}>
                  {t('loadMore')}
                </Button>
              )}
            </Stack>
          )}
        </ListView>
      )}
      {open && (
        <FormDialog title={actionLabel(open.action)} onClose={() => setOpen(null)} onSubmit={async () => {}} hideSubmit size="lg">
          <Text textStyle="sm" color="fg.muted">{`${fmtTime(locale, open.at)}, ${actorLabel(open)}, ${open.action}${open.target_type && `, ${open.target_type}:${open.target_id}`}`}</Text>
          {(['before', 'after'] as const).map((k) => (
            <Box key={k}>
              <Text textStyle="sm" fontWeight="medium" mb="1">{t(`audit.${k}`)}</Text>
              <Box as="pre" fontFamily="mono" textStyle="xs" bg="bg.muted" borderRadius="md" p="3" overflowX="auto" whiteSpace="pre-wrap">
                {open[k] == null ? '—' : JSON.stringify(open[k], null, 2)}
              </Box>
            </Box>
          ))}
        </FormDialog>
      )}
    </>
  )
}
