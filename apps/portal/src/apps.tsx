import { Alert, Badge, Box, Button, Code, DataList, Field, HStack, Input, Link, NativeSelect, SimpleGrid, Stack, Table, Tabs, Text } from '@chakra-ui/react'
import { isSuperOf, navigate } from 'admingate'
import { useState } from 'react'
import { Permissions } from './admin'
import { Members } from './members'
import { Joins, OwnerField } from './joins'
import { Roles } from './roles'
import { Empty, ErrorBox, errorText, fmtTime, FormDialog, ListView, Loading, notify, PageHeader, TableBox, Toggle, useHub, useLoad, type App } from './hub'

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

export function Apps() {
  const { can } = useHub()
  return can('admingate/apps:read') ? <AllApps /> : <OwnApps />
}

/** The systems the admin is a super admin of, for someone without AdminGate permissions. */
function OwnApps() {
  const { t, profile } = useHub()
  return (
    <>
      <PageHeader title={t('admin.apps')} note={t('apps.ownNote')} />
      <SimpleGrid columns={{ base: 1, sm: 2, lg: 3 }} gap="3">
        {profile.super_apps?.map((a) => (
          <Link
            key={a.code} href={`/_admin/apps/${a.code}`} onClick={(e) => (e.preventDefault(), navigate(`/_admin/apps/${a.code}`))}
            display="block" bg="bg" borderWidth="1px" borderRadius="md" p="4" color="fg" _hover={{ borderColor: 'brand.solid', textDecoration: 'none' }}
          >
            <Text fontWeight="medium">{a.name}</Text>
            <Text textStyle="xs" fontFamily="mono" color="fg.muted">{a.code}</Text>
          </Link>
        ))}
      </SimpleGrid>
    </>
  )
}

function AllApps() {
  const { api, t, can, locale } = useHub()
  const list = useLoad(() => api<{ items: AppAdmin[] }>('/v1/admin/apps'))
  const [creating, setCreating] = useState(false)
  const open = (code: string) => navigate(`/_admin/apps/${code}`)
  return (
    <>
      <PageHeader title={t('admin.apps')}>
        {can('admingate/apps:write') && <Button size="sm" onClick={() => setCreating(true)}>{t('apps.new')}</Button>}
      </PageHeader>
      <Joins onApproved={list.reload} />
      <ListView load={list}>
        {(items) => (
          <TableBox>
            <Table.Root size="sm" interactive>
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>{t('apps.code')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('apps.version')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('status')}</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="end">{t('apps.sort')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('apps.published')}</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((a) => (
                  <Table.Row key={a.code} cursor="pointer" onClick={() => open(a.code)}>
                    <Table.Cell>
                      <Link fontFamily="mono" fontWeight="medium" color="brand.fg" href={`/_admin/apps/${a.code}`} onClick={(e) => e.preventDefault()}>
                        {a.code}
                      </Link>
                    </Table.Cell>
                    <Table.Cell>{a.name}</Table.Cell>
                    <Table.Cell fontFamily="mono" textStyle="xs">{a.version ?? '—'}</Table.Cell>
                    <Table.Cell>
                      <AppStatus app={a} />
                    </Table.Cell>
                    <Table.Cell textAlign="end">{a.sort}</Table.Cell>
                    <Table.Cell color="fg.muted" whiteSpace="nowrap">
                      {a.published_at ? `${fmtTime(locale, a.published_at)} · ${a.published_by ?? ''}` : '—'}
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </TableBox>
        )}
      </ListView>
      {creating && <CreateApp onClose={() => setCreating(false)} onDone={(code) => open(code)} />}
    </>
  )
}

function AppStatus({ app }: { app: AppAdmin }) {
  const { t } = useHub()
  if (!app.enabled) return <Badge colorPalette="gray">{t('disabled')}</Badge>
  if (!app.version) return <Badge colorPalette="orange">{t('apps.unpublished')}</Badge>
  return <Badge colorPalette="green">{t('enabled')}</Badge>
}

function CreateApp({ onClose, onDone }: { onClose(): void; onDone(code: string): void }) {
  const { api, t } = useHub()
  const [f, setF] = useState({ code: '', name: '', sort: '0', api_base: '' })
  const [owner, setOwner] = useState<number>()
  const bad = f.code !== '' && (!CODE.test(f.code) || RESERVED.includes(f.code))
  return (
    <FormDialog
      title={t('apps.new')}
      onClose={onClose}
      onSubmit={async () => {
        if (bad) throw new Error(t('apps.codeInvalid'))
        await api('/v1/admin/apps', 'POST', { code: f.code, name: f.name, sort: Number(f.sort) || 0, api_base: f.api_base, owner_id: owner })
        notify(t('saved'))
        onDone(f.code)
      }}
    >
      <Field.Root required invalid={bad}>
        <Field.Label>{t('apps.code')}</Field.Label>
        <Input fontFamily="mono" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="orders" />
        <Field.HelperText>{t('apps.codeHint')}</Field.HelperText>
        <Field.ErrorText>{t('apps.codeInvalid')}</Field.ErrorText>
      </Field.Root>
      <AppFields f={f} setF={(v) => setF({ ...f, ...v })} />
      <OwnerField value={owner} onChange={setOwner} />
    </FormDialog>
  )
}

type Editable = { name: string; sort: string; api_base: string }
function AppFields({ f, setF, readOnly }: { f: Editable; setF(v: Partial<Editable>): void; readOnly?: boolean }) {
  const { t } = useHub()
  return (
    <>
      <SimpleGrid columns={{ base: 1, sm: 3 }} gap="4">
        <Field.Root required gridColumn={{ sm: 'span 2' }} readOnly={readOnly}>
          <Field.Label>{t('name')}</Field.Label>
          <Input value={f.name} onChange={(e) => setF({ name: e.target.value })} />
        </Field.Root>
        <Field.Root readOnly={readOnly}>
          <Field.Label>{t('apps.sort')}</Field.Label>
          <Input type="number" value={f.sort} onChange={(e) => setF({ sort: e.target.value })} />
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

export function AppDetail({ code }: { code: string }) {
  const { api, t, can, profile } = useHub()
  const read = can('admingate/apps:read') // settings, versions and keys belong to the top level
  const apps = useLoad(() => (read ? api<{ items: AppAdmin[] }>('/v1/admin/apps') : Promise.resolve({ items: [] as AppAdmin[] })), [code, read])
  if (apps.error) return <ErrorBox error={apps.error} retry={apps.reload} />
  if (!apps.data) return <Loading />
  const app = apps.data.items.find((a) => a.code === code)
  const own = isSuperOf(profile, code)
  const name = app?.name ?? (own && !read && profile.super_apps?.find((a) => a.code === code)?.name)
  if (!name) return <Empty title={t('notFound')} />
  return (
    <>
      <Link href="/_admin/apps" onClick={(e) => (e.preventDefault(), navigate('/_admin/apps'))} textStyle="sm" color="fg.muted" mb="2">
        ← {t('admin.apps')}
      </Link>
      <PageHeader title={name}>
        <HStack>
          <Code>{code}</Code>
          {app && <AppStatus app={app} />}
        </HStack>
      </PageHeader>
      <Tabs.Root key={code} defaultValue={own ? 'members' : 'settings'} variant="line" lazyMount unmountOnExit>
        <Tabs.List mb="4" whiteSpace="nowrap" overflowX="auto" overflowY="hidden">
          {own && (
            <>
              <Tabs.Trigger value="members">{t('members')}</Tabs.Trigger>
              <Tabs.Trigger value="roles">{t('admin.roles')}</Tabs.Trigger>
              <Tabs.Trigger value="permissions">{t('admin.permissions')}</Tabs.Trigger>
            </>
          )}
          {app && (
            <>
              <Tabs.Trigger value="settings">{t('apps.settings')}</Tabs.Trigger>
              <Tabs.Trigger value="versions">{t('apps.versions')}</Tabs.Trigger>
              <Tabs.Trigger value="keys">{t('apps.keys')}</Tabs.Trigger>
            </>
          )}
        </Tabs.List>
        {own && (
          <>
            <Tabs.Content value="members"><Members app={code} /></Tabs.Content>
            <Tabs.Content value="roles"><Roles app={code} /></Tabs.Content>
            <Tabs.Content value="permissions"><Permissions scope={code} /></Tabs.Content>
          </>
        )}
        {app && (
          <>
            <Tabs.Content value="settings"><Settings app={app} onDone={apps.reload} /></Tabs.Content>
            <Tabs.Content value="versions"><Versions app={app} onDone={apps.reload} /></Tabs.Content>
            <Tabs.Content value="keys"><Keys app={app} /></Tabs.Content>
          </>
        )}
      </Tabs.Root>
    </>
  )
}

function Settings({ app, onDone }: { app: AppAdmin; onDone(): void }) {
  const { api, t, can, locale, reloadApps } = useHub()
  const write = can('admingate/apps:write')
  const [f, setF] = useState({ name: app.name, sort: String(app.sort), api_base: app.api_base, enabled: app.enabled })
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
        <AppFields f={f} setF={(v) => setF({ ...f, ...v })} readOnly={!write} />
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
