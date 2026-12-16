import { Badge, Box, Button, Field, HStack, IconButton, Input, Menu, Portal, SimpleGrid, Stack, Table, Text } from '@chakra-ui/react'
import { isSuperOf } from 'admingate'
import { Fragment, useRef, useState, type ReactNode } from 'react'
import { MIN_PASSWORD } from './account'
import { accessOf, NO_FILTER, sections, statusOf, type Access, type Filter } from './accounts'
import { Check, errorText, fmtTime, FormDialog, Icon, ListView, notify, PageHeader, Search, Select, TableBox, Toggle, Toolbar, useHub, useLoad } from './hub'
import { byGroup } from './route'
import { Mark, SectionRow, SystemRow, SystemSelect, useSystems, type System } from './systems'

export interface AdminInfo {
  id: number
  username: string
  name: string
  enabled: boolean
  is_super: boolean
  /** Top-level roles. */
  role_ids: number[]
  super_apps: string[]
  /** Roles granted by the systems, as '<app>/<role name>'. */
  app_roles: string[]
  locked_until: string | null
  created_at: string
  updated_at: string
}
export interface Role {
  id: number
  /** '' for a top-level role. */
  app_code: string
  name: string
  description: string
  permissions: string[]
  created_at: string
  updated_at: string
}
interface Session {
  id: string
  created_at: string
  last_active_at: string
  expires_at: string
  ip: string
  user_agent: string
}

type Dlg = { kind: 'create' | 'edit' | 'password' | 'sessions'; admin?: AdminInfo } | null

/** Every account, app by app. */
export function Admins() {
  const { api, t, can, profile, locale } = useHub()
  const list = useLoad(() => api<{ items: AdminInfo[] }>('/v1/admin/admins'))
  const roles = useLoad(() => (can('admingate/roles:read') ? api<{ items: Role[] }>('/v1/admin/roles') : Promise.resolve({ items: [] as Role[] })))
  const [dlg, setDlg] = useState<Dlg>(null)
  const [f, setF] = useState<Filter>(NO_FILTER)
  const write = can('admingate/admins:write')
  const editable = (a: AdminInfo) => write && (!a.is_super || profile.is_super)

  const topRoles = roles.data?.items.filter((r) => !r.app_code) ?? []
  const used = (list.data?.items ?? []).flatMap((a) => accessOf(a, topRoles, []).map((x) => x.app))
  const { systems, find, nameOf } = useSystems(used)
  const order = systems.map((s) => s.code)
  const rows = (list.data?.items ?? []).map((admin) => ({ admin, access: accessOf(admin, topRoles, order) }))
  const shown = sections(rows, order, f)
  const n = new Set(shown.flatMap((s) => s.rows.map((r) => r.admin.id))).size
  // The roles people hold in the chosen app, or anywhere.
  const held = new Map<string, Set<string>>()
  for (const x of rows.flatMap((r) => r.access))
    if ((f.app === null || f.app === x.app) && x.roles.length) held.set(x.app, new Set([...(held.get(x.app) ?? []), ...x.roles]))

  const toggle = async (a: AdminInfo) => {
    try {
      await api(`/v1/admin/admins/${a.id}`, 'PATCH', { enabled: !a.enabled })
      notify(t(a.enabled ? 'admins.disabled' : 'admins.enabled'))
      list.reload()
    } catch (e) {
      notify(errorText(t, e), 'error')
    }
  }

  return (
    <>
      <PageHeader title={t('admin.admins')} note={t('admins.note')}>
        {write && <Button size="sm" onClick={() => setDlg({ kind: 'create' })}>{t('admins.new')}</Button>}
      </PageHeader>
      <Toolbar count={list.data && t('admins.count', { n })} onClear={f === NO_FILTER ? undefined : () => setF(NO_FILTER)}>
        <Search label={t('members.search')} value={f.query} onChange={(query) => setF({ ...f, query })} />
        <SystemSelect systems={systems} value={f.app} onChange={(app) => setF({ ...f, app, role: '', kind: f.kind === 'none' ? '' : f.kind })} />
        <Select label={t('admins.kind')} value={f.kind} onChange={(v) => setF({ ...f, kind: v as Filter['kind'] })}>
          <option value="super">{t('super')}</option>
          <option value="member">{t('admins.member')}</option>
          {f.app === null && <option value="none">{t('admins.noAccess')}</option>}
        </Select>
        <Select label={t('admin.roles')} value={f.role} onChange={(role) => setF({ ...f, role })}>
          {['', ...order].filter((app) => held.has(app)).map((app) => (
            <optgroup key={app} label={nameOf(app)}>
              {[...held.get(app)!].sort().map((r) => <option key={r} value={`${app}/${r}`}>{r}</option>)}
            </optgroup>
          ))}
        </Select>
        <Select label={t('status')} value={f.status} onChange={(v) => setF({ ...f, status: v as Filter['status'] })}>
          <option value="active">{t('active')}</option>
          <option value="disabled">{t('disabled')}</option>
          <option value="locked">{t('locked')}</option>
        </Select>
      </Toolbar>
      <ListView load={{ ...list, data: list.data && { items: shown } }} empty={t('members.none')}>
        {(parts) => (
          <TableBox>
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader w="22%">{t('username')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="22%">{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('admin.roles')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('admins.also')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('status')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {parts.map((part) => (
                  <Fragment key={part.app ?? 'none'}>
                    {part.app === null ? (
                      <SectionRow cols={6} title={t('admins.noAccess')} count={part.rows.length} />
                    ) : (
                      <SystemRow cols={6} code={part.app} system={find(part.app)} count={part.rows.length} />
                    )}
                    {part.rows.map(({ admin: a, access }) => {
                      const status = statusOf(a)
                      return (
                        <Table.Row key={a.id} _hover={{ bg: 'bg.subtle' }}>
                          <Table.Cell fontWeight="medium" whiteSpace="nowrap">{a.username}</Table.Cell>
                          <Table.Cell whiteSpace="nowrap">{a.name}</Table.Cell>
                          <Table.Cell>
                            {access.filter((x) => x.app === part.app).map((x) => <Held key={x.app} access={x} />)}
                          </Table.Cell>
                          <Table.Cell>
                            <HStack gap="1">
                              {access.filter((x) => x.app !== part.app).map((x) => (
                                <Box key={x.app} title={nameOf(x.app)} role="img" aria-label={nameOf(x.app)}>
                                  <Mark label={x.app ? nameOf(x.app) : undefined} hue={find(x.app)?.hue} />
                                </Box>
                              ))}
                            </HStack>
                          </Table.Cell>
                          <Table.Cell whiteSpace="nowrap">
                            {status === 'active' ? (
                              <Text color="fg.muted">{t('active')}</Text>
                            ) : (
                              <Badge colorPalette={status === 'locked' ? 'orange' : 'red'} title={status === 'locked' ? fmtTime(locale, a.locked_until) : undefined}>{t(status)}</Badge>
                            )}
                          </Table.Cell>
                          <Table.Cell whiteSpace="nowrap" textAlign="end">
                            {editable(a) && <Button colorPalette="gray" size="xs" variant="ghost" onClick={() => setDlg({ kind: 'edit', admin: a })}>{t('admins.edit')}</Button>}
                            <Menu.Root positioning={{ placement: 'bottom-end' }}>
                              <Menu.Trigger asChild>
                                <IconButton colorPalette="gray" size="xs" variant="ghost" aria-label={`${t('actions')}: ${a.username}`}>
                                  <Icon name="more" />
                                </IconButton>
                              </Menu.Trigger>
                              <Portal>
                                <Menu.Positioner>
                                  <Menu.Content>
                                    <Menu.Item value="sessions" onSelect={() => setDlg({ kind: 'sessions', admin: a })}>{t('admins.sessions')}</Menu.Item>
                                    {/* Own password: user menu → change password (needs the old one). */}
                                    {editable(a) && a.id !== profile.id && (
                                      <>
                                        <Menu.Item value="password" onSelect={() => setDlg({ kind: 'password', admin: a })}>{t('admins.resetPassword')}</Menu.Item>
                                        <Menu.Item value="toggle" color={a.enabled ? 'fg.error' : undefined} onSelect={() => toggle(a)}>
                                          {t(a.enabled ? 'disable' : 'enable')}
                                        </Menu.Item>
                                      </>
                                    )}
                                  </Menu.Content>
                                </Menu.Positioner>
                              </Portal>
                            </Menu.Root>
                          </Table.Cell>
                        </Table.Row>
                      )
                    })}
                  </Fragment>
                ))}
              </Table.Body>
            </Table.Root>
          </TableBox>
        )}
      </ListView>
      {dlg?.kind === 'create' || dlg?.kind === 'edit' ? (
        <AdminDialog admin={dlg.admin} roles={roles.data?.items ?? []} systems={systems} onClose={() => setDlg(null)} onDone={list.reload} />
      ) : dlg?.kind === 'password' ? (
        <PasswordDialog admin={dlg.admin!} onClose={() => setDlg(null)} />
      ) : dlg?.kind === 'sessions' ? (
        <SessionsDialog admin={dlg.admin!} onClose={() => setDlg(null)} />
      ) : null}
    </>
  )
}

/** What someone is in one place: super admin, or the roles held there. */
export function Held({ access }: { access: Pick<Access, 'super' | 'roles' | 'viaTop'> }) {
  const { t } = useHub()
  return (
    <HStack gap="1.5" wrap="wrap">
      {access.super && <Badge colorPalette="purple">{t('super')}</Badge>}
      {access.roles.map((r) => <Badge key={r} colorPalette="gray" variant="outline">{r}</Badge>)}
      {access.viaTop && <Text textStyle="xs" color="fg.muted" title={t('members.viaTopHint')}>{t('members.viaTop')}</Text>}
    </HStack>
  )
}

type Grant = { super: boolean; roles: number[] }

/** An account and everything it may do: top level first, then each app the signed-in account is in charge of. */
function AdminDialog({ admin, roles, systems, onClose, onDone }: { admin?: AdminInfo; roles: Role[]; systems: System[]; onClose(): void; onDone(): void }) {
  const { api, t, profile, can } = useHub()
  const [f, setF] = useState({
    username: '',
    name: admin?.name ?? '',
    password: '',
    role_ids: admin?.role_ids ?? [],
    enabled: admin?.enabled ?? true,
    is_super: admin?.is_super ?? false,
  })
  const own = systems.filter((s) => isSuperOf(profile, s.code))
  const rolesOf = (app: string) => roles.filter((r) => r.app_code === app)
  const [before] = useState<Record<string, Grant>>(() =>
    Object.fromEntries(own.map((s) => [s.code, {
      super: !!admin?.super_apps.includes(s.code),
      roles: rolesOf(s.code).filter((r) => admin?.app_roles.includes(`${s.code}/${r.name}`)).map((r) => r.id),
    }])),
  )
  const [grants, setGrants] = useState(before)
  const id = useRef(admin?.id) // also set once created, so that a retry continues instead of creating twice

  const save = async () => {
    const common = { name: f.name, role_ids: f.role_ids, ...(profile.is_super && { is_super: f.is_super }) }
    try {
      const same = admin && f.name === admin.name && f.enabled === admin.enabled && f.is_super === admin.is_super && f.role_ids.join() === admin.role_ids.join()
      if (id.current) {
        if (!same) await api(`/v1/admin/admins/${id.current}`, 'PATCH', { ...common, enabled: f.enabled })
      }
      else id.current = (await api<AdminInfo>('/v1/admin/admins', 'POST', { ...common, username: f.username, password: f.password })).id
      for (const [code, g] of Object.entries(grants)) {
        const old = before[code]!
        if (g.super !== old.super) await api(`/v1/admin/apps/${code}/super-admins/${id.current}`, g.super ? 'PUT' : 'DELETE')
        if (g.roles.join() !== old.roles.join()) await api(`/v1/admin/apps/${code}/members/${id.current}`, 'PUT', { role_ids: g.roles })
      }
    } finally {
      if (id.current) onDone() // also after a failure: the first calls may have gone through
    }
    notify(t('saved'))
  }
  const flip = (ids: number[], x: number, on: boolean) => (on ? [...ids, x] : ids.filter((y) => y !== x)).sort((a, b) => a - b)
  const assignable = own.filter((s) => profile.is_super || rolesOf(s.code).length > 0)
  const groups = byGroup(assignable)
  return (
    <FormDialog title={admin ? `${t('admins.edit')} · ${admin.username}` : t('admins.new')} onClose={onClose} onSubmit={save} size="lg">
      <SimpleGrid columns={{ base: 1, sm: admin ? 1 : 2 }} gap="4">
        {!admin && (
          <Field.Root required>
            <Field.Label>{t('username')}</Field.Label>
            <Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoComplete="off" />
          </Field.Root>
        )}
        <Field.Root required>
          <Field.Label>{t('name')}</Field.Label>
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field.Root>
      </SimpleGrid>
      {!admin && (
        <Field.Root required>
          <Field.Label>{t('password')}</Field.Label>
          <Input type="password" value={f.password} minLength={MIN_PASSWORD} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
          <Field.HelperText>{t('password.min', { n: MIN_PASSWORD })}</Field.HelperText>
        </Field.Root>
      )}
      {admin && admin.id !== profile.id && (
        <Toggle checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })}>
          {t('enabled')}
        </Toggle>
      )}
      <Stack gap="1.5">
        <Text textStyle="sm" fontWeight="medium">{t('admin.permissions')}</Text>
        <Box borderWidth="1px" borderRadius="md" maxH="380px" overflowY="auto">
          <GrantRow mark={<Mark />} name={t('top')}>
            {profile.is_super && (
              <Check checked={f.is_super} onChange={(v) => setF({ ...f, is_super: v })}>
                {t('super')} <Text as="span" textStyle="xs" color="fg.muted">{t('admins.superHint')}</Text>
              </Check>
            )}
            {rolesOf('').map((r) => (
              <Check key={r.id} checked={f.role_ids.includes(r.id)} onChange={(on) => setF({ ...f, role_ids: flip(f.role_ids, r.id, on) })}>{r.name}</Check>
            ))}
            {!profile.is_super && rolesOf('').length === 0 && <Text textStyle="sm" color="fg.muted">{t('roles.none')}</Text>}
          </GrantRow>
          {groups.map((g) => (
            <Fragment key={g.name}>
              {groups.length > 1 && <Text px="3" pt="3" pb="1" textStyle="xs" color="fg.muted" borderTopWidth="1px">{g.name || t('nav.other')}</Text>}
              {g.items.map((s) => {
                const grant = grants[s.code] ?? { super: false, roles: [] }
                const set = (x: Partial<Grant>) => setGrants({ ...grants, [s.code]: { ...grant, ...x } })
                return (
                  <GrantRow key={s.code} mark={<Mark label={s.name} hue={s.hue} />} name={s.name} divided={groups.length === 1}>
                    {profile.is_super && <Check checked={grant.super} onChange={(v) => set({ super: v })}>{t('super')}</Check>}
                    {rolesOf(s.code).map((r) => (
                      <Check key={r.id} checked={grant.roles.includes(r.id)} onChange={(on) => set({ roles: flip(grant.roles, r.id, on) })}>{r.name}</Check>
                    ))}
                  </GrantRow>
                )
              })}
            </Fragment>
          ))}
        </Box>
        {!can('admingate/roles:read') && <Text textStyle="xs" color="fg.muted">{t('admins.rolesHint')}</Text>}
      </Stack>
    </FormDialog>
  )
}

function GrantRow({ mark, name, divided, children }: { mark: ReactNode; name: string; divided?: boolean; children: ReactNode }) {
  return (
    <HStack role="group" aria-label={name} align="flex-start" gap="3" px="3" py="2" borderTopWidth={divided ? '1px' : undefined}>
      <HStack gap="2" w="140px" flexShrink={0}>
        {mark}
        <Text textStyle="sm" fontWeight="medium" truncate>{name}</Text>
      </HStack>
      <HStack flex="1" wrap="wrap" gapX="4" gapY="1.5">{children}</HStack>
    </HStack>
  )
}

function PasswordDialog({ admin, onClose }: { admin: AdminInfo; onClose(): void }) {
  const { api, t } = useHub()
  const [password, setPassword] = useState('')
  return (
    <FormDialog
      title={`${t('admins.resetPassword')} · ${admin.username}`}
      onClose={onClose}
      onSubmit={async () => {
        await api(`/v1/admin/admins/${admin.id}`, 'PATCH', { password })
        notify(t('saved'))
      }}
    >
      <Field.Root required>
        <Field.Label>{t('account.new')}</Field.Label>
        <Input type="password" value={password} minLength={MIN_PASSWORD} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        <Field.HelperText>{t('password.min', { n: MIN_PASSWORD })} {t('admins.resetHint')}</Field.HelperText>
      </Field.Root>
    </FormDialog>
  )
}

function SessionsDialog({ admin, onClose }: { admin: AdminInfo; onClose(): void }) {
  const { api, t, can, locale } = useHub()
  const list = useLoad(() => api<{ items: Session[] }>(`/v1/admin/admins/${admin.id}/sessions`))
  const kick = can('admingate/sessions:write')
  const revoke = async (sid?: string) => {
    try {
      await api(`/v1/admin/admins/${admin.id}/sessions${sid ? `/${sid}` : ''}`, 'DELETE')
      notify(t('admins.kicked'))
      list.reload()
    } catch (e) {
      notify(errorText(t, e), 'error')
    }
  }
  return (
    <FormDialog title={`${t('admins.sessions')} · ${admin.username}`} onClose={onClose} onSubmit={async () => {}} hideSubmit size="xl">
      <ListView load={list} empty={t('admins.noSessions')}>
        {(items) => (
          <Stack gap="3">
            {kick && (
              <Button size="xs" variant="outline" colorPalette="red" alignSelf="flex-end" onClick={() => revoke()}>
                {t('admins.kickAll')}
              </Button>
            )}
            <TableBox>
              <Table.Root size="sm">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeader>{t('sessions.device')}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t('sessions.lastActive')}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t('sessions.expires')}</Table.ColumnHeader>
                    {kick && <Table.ColumnHeader w="1" />}
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {items.map((s) => (
                    <Table.Row key={s.id}>
                      <Table.Cell maxW="260px">
                        <Text truncate title={s.user_agent}>{s.user_agent || '—'}</Text>
                        <Text textStyle="xs" color="fg.muted">
                          {s.ip} · {t('createdAt')} {fmtTime(locale, s.created_at)}
                        </Text>
                      </Table.Cell>
                      <Table.Cell whiteSpace="nowrap">{fmtTime(locale, s.last_active_at)}</Table.Cell>
                      <Table.Cell whiteSpace="nowrap">{fmtTime(locale, s.expires_at)}</Table.Cell>
                      {kick && (
                        <Table.Cell>
                          <Button size="xs" variant="ghost" colorPalette="red" onClick={() => revoke(s.id)}>
                            {t('admins.kick')}
                          </Button>
                        </Table.Cell>
                      )}
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </TableBox>
          </Stack>
        )}
      </ListView>
    </FormDialog>
  )
}
