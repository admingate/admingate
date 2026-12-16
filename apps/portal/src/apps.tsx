import { Alert, Badge, Box, Button, Code, DataList, Field, HStack, Input, Link, NativeSelect, SimpleGrid, Stack, Table, Tabs, Text } from '@chakra-ui/react'
import { isSuperOf, navigate } from 'admingate'
import { Fragment, useState, type ReactNode } from 'react'
import { Permissions } from './admin'
import { Members } from './members'
import { Roles } from './roles'
import { contains, Empty, ErrorBox, errorText, fmtTime, FormDialog, ListView, Loading, notify, PageHeader, Search, TableBox, Toggle, Toolbar, useHub, useLoad, type App } from './hub'
import { go } from './nav'
import { ACCESS, byGroup } from './route'
import { Mark, SectionRow, useSystems } from './systems'

interface AppAdmin extends Omit<App, 'entry' | 'version' | 'protocol'> {
  entry: string | null
  version: string | null
  protocol: number | null
  enabled: boolean
  published_by: string | null
  published_at: string | null
  created_at: string
  updated_at: string
}
interface AppVersion {
  version: string
  name: string
  entry: string
  protocol: number
  api_base: string
  published_by: string
  created_at: string
  current: boolean
}
interface Key {
  id: number
  app_code: string
  kind: 'service' | 'publish'
  name: string
  key_prefix: string
  created_by: string
  created_at: string
  last_used_at: string | null
  revoked_at: string | null
  secret?: string
}

const CODE = /^[a-z][a-z0-9-]{1,31}$/
const RESERVED = ['admingate', 'api', 'apps', 'assets', 'login']

/** Every app, under its heading. */
export function Apps() {
  const { api, t, can, locale, profile } = useHub()
  const list = useLoad(() => api<{ items: AppAdmin[] }>('/v1/admin/apps'))
  const { find } = useSystems()
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const open = (code: string) => navigate(`/_admin/apps/${code}`)
  const shown = list.data?.items.filter((a) => contains(q, a.name, a.code, a.group))
  return (
    <>
      <PageHeader title={t('admin.apps')} note={t('apps.note')}>
        {can('admingate/apps:write') && <Button size="sm" onClick={() => setCreating(true)}>{t('apps.new')}</Button>}
      </PageHeader>
      <Toolbar count={shown && t('apps.count', { n: shown.length })}>
        <Search label={t('apps.search')} value={q} onChange={setQ} />
      </Toolbar>
      <ListView load={{ ...list, data: shown && { items: byGroup(shown) } }} empty={list.data?.items.length ? t('apps.noMatch') : undefined}>
        {(parts) => (
          <TableBox>
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader w="34%">{t('system')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('status')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('apps.version')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('apps.published')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {parts.map((part) => (
                  <Fragment key={part.name}>
                    {(parts.length > 1 || part.name) && <SectionRow cols={5} title={part.name || t('nav.other')} count={part.items.length} />}
                    {part.items.map((a) => (
                      <Table.Row key={a.code} _hover={{ bg: 'bg.subtle' }}>
                        <Table.Cell whiteSpace="nowrap">
                          <HStack gap="2">
                            <Mark label={a.name} hue={find(a.code)?.hue} />
                            <Link fontWeight="medium" color="fg" href={`/_admin/apps/${a.code}`} onClick={go(`/_admin/apps/${a.code}`)}>{a.name}</Link>
                            <Text fontFamily="mono" textStyle="xs" color="fg.muted">{a.code}</Text>
                          </HStack>
                        </Table.Cell>
                        <Table.Cell whiteSpace="nowrap"><AppStatus app={a} /></Table.Cell>
                        <Table.Cell whiteSpace="nowrap" fontFamily="mono" textStyle="xs">{a.version ?? '—'}</Table.Cell>
                        <Table.Cell color="fg.muted" whiteSpace="nowrap">{a.published_at ? `${fmtTime(locale, a.published_at)}, ${a.published_by ?? ''}` : '—'}</Table.Cell>
                        <Table.Cell whiteSpace="nowrap" textAlign="end">
                          {isSuperOf(profile, a.code) && <RowLink href={`/${a.code}/${ACCESS}`}>{t('members.manage')}</RowLink>}
                          <RowLink href={`/_admin/apps/${a.code}`}>{t('apps.settings')}</RowLink>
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
      {creating && <CreateApp groups={groupNames(list.data?.items)} onClose={() => setCreating(false)} onDone={(code) => open(code)} />}
    </>
  )
}

const RowLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Button asChild colorPalette="gray" size="xs" variant="ghost"><a href={href} onClick={go(href)}>{children}</a></Button>
)
const groupNames = (apps: AppAdmin[] = []) => [...new Set(apps.map((a) => a.group).filter(Boolean))]

function AppStatus({ app }: { app: AppAdmin }) {
  const { t } = useHub()
  if (!app.enabled) return <Badge colorPalette="gray">{t('disabled')}</Badge>
  if (!app.version) return <Badge colorPalette="orange">{t('apps.unpublished')}</Badge>
  return <Text color="fg.muted">{t('enabled')}</Text>
}

function CreateApp({ groups, onClose, onDone }: { groups: string[]; onClose(): void; onDone(code: string): void }) {
  const { api, t } = useHub()
  const [f, setF] = useState({ code: '', name: '', group: '', sort: '0', api_base: '' })
  const bad = f.code !== '' && (!CODE.test(f.code) || RESERVED.includes(f.code))
  return (
    <FormDialog
      title={t('apps.new')}
      onClose={onClose}
      onSubmit={async () => {
        if (bad) throw new Error(t('apps.codeInvalid'))
        const { super_admin } = await api<{ super_admin: string }>('/v1/admin/apps', 'POST', { code: f.code, name: f.name, group: f.group, sort: Number(f.sort) || 0, api_base: f.api_base })
        notify(t('apps.adminCreated', { user: super_admin }))
        onDone(f.code)
      }}
    >
      <Field.Root required invalid={bad}>
        <Field.Label>{t('apps.code')}</Field.Label>
        <Input fontFamily="mono" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="orders" />
        <Field.HelperText>{t('apps.codeHint')}</Field.HelperText>
        <Field.ErrorText>{t('apps.codeInvalid')}</Field.ErrorText>
      </Field.Root>
      <AppFields f={f} groups={groups} setF={(v) => setF({ ...f, ...v })} />
      <Text textStyle="sm" color="fg.muted">{t('apps.adminHint')}</Text>
    </FormDialog>
  )
}

type Editable = { name: string; group: string; sort: string; api_base: string }
function AppFields({ f, groups, setF, readOnly }: { f: Editable; groups: string[]; setF(v: Partial<Editable>): void; readOnly?: boolean }) {
  const { t } = useHub()
  return (
    <>
      <Field.Root required readOnly={readOnly}>
        <Field.Label>{t('name')}</Field.Label>
        <Input value={f.name} onChange={(e) => setF({ name: e.target.value })} />
      </Field.Root>
      <SimpleGrid columns={{ base: 1, sm: 2 }} gap="4">
        <Field.Root readOnly={readOnly}>
          <Field.Label>{t('apps.group')}</Field.Label>
          <Input value={f.group} list="app-groups" autoComplete="off" onChange={(e) => setF({ group: e.target.value })} />
          <datalist id="app-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
          <Field.HelperText>{t('apps.groupHint')}</Field.HelperText>
        </Field.Root>
        <Field.Root readOnly={readOnly}>
          <Field.Label>{t('apps.sort')}</Field.Label>
          <Input type="number" value={f.sort} onChange={(e) => setF({ sort: e.target.value })} />
          <Field.HelperText>{t('apps.sortHint')}</Field.HelperText>
        </Field.Root>
      </SimpleGrid>
      <Field.Root readOnly={readOnly}>
        <Field.Label>{t('apps.apiBase')}</Field.Label>
        <Input value={f.api_base} onChange={(e) => setF({ api_base: e.target.value })} placeholder="https://orders-api.example.com" />
        <Field.HelperText>{t('apps.apiBaseHint')}</Field.HelperText>
      </Field.Root>
    </>
  )
}

/** One app under Admin > Apps: what belongs to the top level. Its people are managed inside the app (AppAccess). */
export function AppDetail({ code }: { code: string }) {
  const { api, t, profile } = useHub()
  const apps = useLoad(() => api<{ items: AppAdmin[] }>('/v1/admin/apps'), [code])
  const { find } = useSystems()
  if (apps.error) return <ErrorBox error={apps.error} retry={apps.reload} />
  if (!apps.data) return <Loading />
  const app = apps.data.items.find((a) => a.code === code)
  if (!app) return <Empty title={t('notFound')} />
  return (
    <>
      <Link href="/_admin/apps" onClick={go('/_admin/apps')} textStyle="sm" color="fg.muted" mb="2">{t('apps.back')}</Link>
      <HStack gap="3" mb="4" wrap="wrap">
        <Mark label={app.name} hue={find(code)?.hue} size="8" />
        <Text as="h1" textStyle="xl" fontWeight="semibold">{app.name}</Text>
        <Code>{code}</Code>
        <AppStatus app={app} />
        <Box flex="1" />
        {isSuperOf(profile, code) && (
          <Button asChild size="sm" variant="outline" colorPalette="gray"><a href={`/${code}/${ACCESS}`} onClick={go(`/${code}/${ACCESS}`)}>{t('members.manage')}</a></Button>
        )}
      </HStack>
      <Sections
        key={code}
        tabs={[
          [t('apps.settings'), <Settings app={app} groups={groupNames(apps.data.items)} onDone={apps.reload} />],
          [t('apps.versions'), <Versions app={app} onDone={apps.reload} />],
          [t('apps.keys'), <Keys app={app} />],
        ]}
      />
    </>
  )
}

/** /<code>/_access: who may do what in one app, for its super admins. */
export function AppAccess({ code }: { code: string }) {
  const { t } = useHub()
  return (
    <>
      <PageHeader title={t('members.manage')} />
      <Sections
        key={code}
        tabs={[
          [t('members'), <Members app={code} />],
          [t('admin.roles'), <Roles app={code} />],
          [t('admin.permissions'), <Permissions scope={code} />],
        ]}
      />
    </>
  )
}

function Sections({ tabs }: { tabs: [string, ReactNode][] }) {
  return (
    <Tabs.Root defaultValue={tabs[0]![0]} variant="line" lazyMount unmountOnExit>
      <Tabs.List mb="4" whiteSpace="nowrap" overflowX="auto" overflowY="hidden">
        {tabs.map(([name]) => <Tabs.Trigger key={name} value={name}>{name}</Tabs.Trigger>)}
      </Tabs.List>
      {tabs.map(([name, content]) => <Tabs.Content key={name} value={name} pt="0">{content}</Tabs.Content>)}
    </Tabs.Root>
  )
}

function Settings({ app, groups, onDone }: { app: AppAdmin; groups: string[]; onDone(): void }) {
  const { api, t, can, locale, reloadApps } = useHub()
  const write = can('admingate/apps:write')
  const [f, setF] = useState({ name: app.name, group: app.group, sort: String(app.sort), api_base: app.api_base, enabled: app.enabled })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await api(`/v1/admin/apps/${app.code}`, 'PATCH', { ...f, sort: Number(f.sort) || 0 })
      notify(t('saved'))
      onDone()
      reloadApps()
    } catch (e) {
      setError(errorText(t, e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Stack gap="6" maxW="640px">
      <Stack gap="4" bg="bg" borderWidth="1px" borderRadius="md" p="5">
        {error && (
          <Alert.Root status="error" size="sm">
            <Alert.Indicator />
            <Alert.Title>{error}</Alert.Title>
          </Alert.Root>
        )}
        <AppFields f={f} groups={groups} setF={(v) => setF({ ...f, ...v })} readOnly={!write} />
        {write && (
          <>
            <Toggle checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })}>
              {t('enabled')}
            </Toggle>
            <Button alignSelf="flex-start" size="sm" loading={busy} onClick={save}>
              {t('save')}
            </Button>
          </>
        )}
      </Stack>
      <DataList.Root orientation="horizontal" size="sm">
        {[
          [t('apps.version'), app.version ?? '—'],
          [t('apps.entry'), app.entry ?? '—'],
          [t('apps.protocol'), app.protocol ?? '—'],
          [t('apps.pages'), app.pages.map((p) => p.path).join(', ') || '—'],
          [t('apps.published'), app.published_at ? `${fmtTime(locale, app.published_at)} · ${app.published_by ?? ''}` : '—'],
          [t('createdAt'), fmtTime(locale, app.created_at)],
        ].map(([k, v]) => (
          <DataList.Item key={k}>
            <DataList.ItemLabel minW="120px">{k}</DataList.ItemLabel>
            <DataList.ItemValue fontFamily={k === t('apps.entry') ? 'mono' : undefined} wordBreak="break-all">{v}</DataList.ItemValue>
          </DataList.Item>
        ))}
      </DataList.Root>
    </Stack>
  )
}

function Versions({ app, onDone }: { app: AppAdmin; onDone(): void }) {
  const { api, t, can, locale, reloadApps } = useHub()
  const list = useLoad(() => api<{ items: AppVersion[] }>(`/v1/admin/apps/${app.code}/versions`), [app.code])
  const [target, setTarget] = useState<string | null>(null)
  const publish = can('admingate/apps:publish')
  return (
    <>
      <ListView load={list} empty={t('apps.noVersions')}>
        {(items) => (
          <TableBox>
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>{t('apps.version')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('apps.publishedBy')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('createdAt')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((v) => (
                  <Table.Row key={v.version}>
                    <Table.Cell>
                      <HStack>
                        <Text fontFamily="mono" textStyle="xs">{v.version}</Text>
                        {v.current && <Badge colorPalette="green">{t('apps.current')}</Badge>}
                      </HStack>
                    </Table.Cell>
                    <Table.Cell>{v.published_by}</Table.Cell>
                    <Table.Cell color="fg.muted" whiteSpace="nowrap">{fmtTime(locale, v.created_at)}</Table.Cell>
                    <Table.Cell>
                      {publish && !v.current && (
                        <Button colorPalette="gray" size="xs" variant="outline" onClick={() => setTarget(v.version)}>
                          {t('apps.rollback')}
                        </Button>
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
          title={t('apps.rollback')}
          submit={t('apps.rollback')}
          onClose={() => setTarget(null)}
          onSubmit={async () => {
            await api('/v1/apps/rollback', 'POST', { code: app.code, version: target })
            notify(t('apps.rolledBack', { version: target }))
            list.reload()
            onDone()
            reloadApps()
          }}
        >
          <Text>{t('apps.rollbackConfirm', { code: app.code, version: target })}</Text>
        </FormDialog>
      )}
    </>
  )
}

function Keys({ app }: { app: AppAdmin }) {
  const { api, t, can, locale } = useHub()
  const list = useLoad(() => api<{ items: Key[] }>(`/v1/admin/apps/${app.code}/keys`), [app.code])
  const write = can('admingate/keys:write')
  const [dlg, setDlg] = useState<{ kind: 'create' } | { kind: 'secret'; key: Key } | { kind: 'revoke'; key: Key } | null>(null)
  const [form, setForm] = useState({ kind: 'service', name: '' })
  return (
    <>
      {write && (
        <HStack justify="flex-end" mb="3">
          <Button size="sm" onClick={() => (setForm({ kind: 'service', name: '' }), setDlg({ kind: 'create' }))}>
            {t('keys.new')}
          </Button>
        </HStack>
      )}
      <ListView load={list} empty={t('keys.none')}>
        {(items) => (
          <TableBox>
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('keys.kind')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('keys.prefix')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('keys.created')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('keys.lastUsed')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((k) => (
                  <Table.Row key={k.id} opacity={k.revoked_at ? 0.6 : 1}>
                    <Table.Cell fontWeight="medium">{k.name}</Table.Cell>
                    <Table.Cell>
                      <Badge colorPalette={k.kind === 'publish' ? 'purple' : 'blue'}>{t(`keys.${k.kind}`)}</Badge>
                    </Table.Cell>
                    <Table.Cell fontFamily="mono" textStyle="xs">{k.key_prefix}…</Table.Cell>
                    <Table.Cell color="fg.muted" whiteSpace="nowrap">
                      {fmtTime(locale, k.created_at)} · {k.created_by}
                    </Table.Cell>
                    <Table.Cell color="fg.muted" whiteSpace="nowrap">{fmtTime(locale, k.last_used_at)}</Table.Cell>
                    <Table.Cell>
                      {k.revoked_at ? (
                        <Badge colorPalette="gray" title={fmtTime(locale, k.revoked_at)}>{t('keys.revoked')}</Badge>
                      ) : (
                        write && (
                          <Button size="xs" variant="ghost" colorPalette="red" onClick={() => setDlg({ kind: 'revoke', key: k })}>
                            {t('keys.revoke')}
                          </Button>
                        )
                      )}
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </TableBox>
        )}
      </ListView>
      {dlg?.kind === 'create' && (
        <FormDialog
          title={t('keys.new')}
          onClose={() => setDlg(null)}
          submit={t('create')}
          onSubmit={async () => {
            const key = await api<Key>(`/v1/admin/apps/${app.code}/keys`, 'POST', form)
            list.reload()
            setTimeout(() => setDlg({ kind: 'secret', key }))
          }}
        >
          <Field.Root>
            <Field.Label>{t('keys.kind')}</Field.Label>
            <NativeSelect.Root size="sm">
              <NativeSelect.Field value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                <option value="service">{t('keys.service')}</option>
                <option value="publish">{t('keys.publish')}</option>
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
            <Field.HelperText>{t(`keys.${form.kind}Hint`)}</Field.HelperText>
          </Field.Root>
          <Field.Root required>
            <Field.Label>{t('name')}</Field.Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="production" />
          </Field.Root>
        </FormDialog>
      )}
      {dlg?.kind === 'secret' && <SecretDialog secret={dlg.key.secret ?? ''} onClose={() => setDlg(null)} />}
      {dlg?.kind === 'revoke' && (
        <FormDialog
          title={t('keys.revoke')}
          danger
          submit={t('keys.revoke')}
          onClose={() => setDlg(null)}
          onSubmit={async () => {
            await api(`/v1/admin/apps/${app.code}/keys/${dlg.key.id}`, 'DELETE')
            notify(t('keys.revokedOk'))
            list.reload()
          }}
        >
          <Text>{t('keys.revokeConfirm', { name: dlg.key.name })}</Text>
        </FormDialog>
      )}
    </>
  )
}

export function SecretDialog({ secret, onClose }: { secret: string; onClose(): void }) {
  const { t } = useHub()
  const [copied, setCopied] = useState(false)
  return (
    <FormDialog title={t('keys.secretTitle')} onClose={onClose} onSubmit={async () => {}} hideSubmit>
      <Alert.Root status="warning" size="sm">
        <Alert.Indicator />
        <Alert.Title>{t('keys.once')}</Alert.Title>
      </Alert.Root>
      <HStack>
        <Box flex="1" minW="0" fontFamily="mono" textStyle="sm" bg="bg.muted" borderRadius="md" px="3" py="2" wordBreak="break-all" userSelect="all">
          {secret}
        </Box>
        <Button
          size="sm"
          colorPalette="gray"
          variant="outline"
          onClick={() => navigator.clipboard.writeText(secret).then(() => setCopied(true), () => notify(t('copyFailed'), 'error'))}
        >
          {copied ? t('copied') : t('copy')}
        </Button>
      </HStack>
    </FormDialog>
  )
}
