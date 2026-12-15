import { Badge, Box, Button, Code, HStack, Input, NativeSelect, SimpleGrid, Stack, Table, Text } from '@chakra-ui/react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Admins } from './admins'
import { AppDetail, Apps } from './apps'
import { Empty, ErrorBox, fmtTime, FormDialog, ListView, Loading, notify, PageHeader, redirect, TableBox, Check, useHub, useLoad } from './hub'
import { RegisterKeys } from './register-keys'
import { Roles, scopeBase, type Permission } from './roles'
import { ADMIN_SECTIONS, adminSections } from './route'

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
  if (section === 'register-keys') return <RegisterKeys />
  if (section === 'permissions') return <Permissions />
  return <Audit />
}

/** Every permission, or with `scope` those of one system (for its super admins). */
export function Permissions({ scope }: { scope?: string }) {
  const { api, t, can } = useHub()
  const base = scopeBase(scope)
  const list = useLoad(() => api<{ items: Permission[] }>(`${base}/permissions`), [base])
  const [app, setApp] = useState('')
  const [unusedOnly, setUnusedOnly] = useState(false)
  const [target, setTarget] = useState<Permission | null>(null)
  const appCodes = useMemo(() => [...new Set(list.data?.items.map((p) => p.app_code))], [list.data])
  const filtered = list.data && { items: list.data.items.filter((p) => (!app || p.app_code === app) && (!unusedOnly || p.unused)) }
  const del = !!scope || can('admingate/permissions:write')
  return (
    <>
      <PageHeader title={scope ? '' : t('admin.permissions')} note={t('perm.note')}>
        {!scope && <NativeSelect.Root size="sm" w="180px">
          <NativeSelect.Field value={app} onChange={(e) => setApp(e.target.value)} aria-label={t('perm.app')}>
            <option value="">{t('perm.allApps')}</option>
            {appCodes.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>}
        <Box alignSelf="center">
          <Check checked={unusedOnly} onChange={setUnusedOnly}>{t('perm.unusedOnly')}</Check>
        </Box>
      </PageHeader>
      <ListView load={{ ...list, data: filtered }}>
        {(items) => (
          <TableBox>
            <Table.Root size="sm" interactive>
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>{t('perm.code')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('perm.type')}</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="end">{t('apps.sort')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((p) => (
                  <Table.Row key={p.code}>
                    <Table.Cell fontFamily="mono" textStyle="xs">{p.code}</Table.Cell>
                    <Table.Cell>{p.name}</Table.Cell>
                    <Table.Cell>
                      <Badge colorPalette="gray" variant="outline">{t(`perm.${p.type}`)}</Badge>
                    </Table.Cell>
                    <Table.Cell textAlign="end">{p.sort}</Table.Cell>
                    <Table.Cell whiteSpace="nowrap">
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

const FILTERS = ['action', 'actor', 'target_type', 'target_id'] as const
type Filters = Record<(typeof FILTERS)[number], string>
const NO_FILTERS: Filters = { action: '', actor: '', target_type: '', target_id: '' }

function Audit() {
  const { api, t, locale } = useHub()
  const [draft, setDraft] = useState(NO_FILTERS)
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
    for (const k of FILTERS) if (filters[k].trim()) q.set(k, filters[k].trim())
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

  const apply = (e: FormEvent) => {
    e.preventDefault()
    setFilters(draft)
  }
  return (
    <>
      <PageHeader title={t('admin.audit')} />
      <Box as="form" onSubmit={apply} mb="4">
        <SimpleGrid columns={{ base: 2, lg: 5 }} gap="2">
          {FILTERS.map((k) => (
            <Input key={k} size="sm" bg="bg" placeholder={t(`audit.${k}`)} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
          ))}
          <HStack gap="2">
            <Button size="sm" type="submit">{t('filter')}</Button>
            <Button colorPalette="gray" size="sm" variant="ghost" onClick={() => (setDraft(NO_FILTERS), setFilters(NO_FILTERS))}>
              {t('reset')}
            </Button>
          </HStack>
        </SimpleGrid>
      </Box>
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
                      <Table.ColumnHeader>{t('audit.at')}</Table.ColumnHeader>
                      <Table.ColumnHeader>{t('audit.actor')}</Table.ColumnHeader>
                      <Table.ColumnHeader>{t('audit.action')}</Table.ColumnHeader>
                      <Table.ColumnHeader>{t('audit.target')}</Table.ColumnHeader>
                      <Table.ColumnHeader>IP</Table.ColumnHeader>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {rows.map((a) => (
                      <Table.Row key={a.id} cursor="pointer" onClick={() => setOpen(a)}>
                        <Table.Cell color="fg.muted" whiteSpace="nowrap">{fmtTime(locale, a.at)}</Table.Cell>
                        <Table.Cell whiteSpace="nowrap">
                          {a.actor_name || a.actor_id}{' '}
                          <Text as="span" textStyle="xs" color="fg.muted">{a.actor_type}</Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Badge colorPalette="gray" variant="surface" fontFamily="mono">{a.action}</Badge>
                        </Table.Cell>
                        <Table.Cell textStyle="xs" fontFamily="mono">
                          {a.target_type ? `${a.target_type}:${a.target_id}` : '—'}
                        </Table.Cell>
                        <Table.Cell textStyle="xs" color="fg.muted">{a.ip}</Table.Cell>
                      </Table.Row>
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
        <FormDialog title={`${open.action} · #${open.id}`} onClose={() => setOpen(null)} onSubmit={async () => {}} hideSubmit size="lg">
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
